use crate::activity::ActivityLogger;
use crate::config::{normalize_host_url, ConfigStore, DEFAULT_OLLAMA_HOST};
use crate::env::build_host_spawn_command;
use crate::ollama::{list_running_ollama_models, unload_ollama_model};
use crate::settings::SettingsStore;
use crate::types::{
    AutoUnloadEvent, DesktopAutomationSettings, GpuTelemetrySample, TelemetrySnapshot,
    TelemetryState,
};
use chrono::Utc;
use std::collections::VecDeque;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use sysinfo::{ProcessesToUpdate, System};
use tokio::sync::broadcast;

const MIB: f64 = 1024.0 * 1024.0;
const MAX_TELEMETRY_HISTORY: usize = 60;
const MAX_AUTO_UNLOAD_EVENTS: usize = 20;
const AUTO_UNLOAD_COOLDOWN: Duration = Duration::from_secs(90);

fn parse_optional_f64(raw: Option<&&str>) -> Option<f64> {
    raw.and_then(|s| {
        let t = s.trim();
        if t.is_empty() || t.eq_ignore_ascii_case("n/a") || t.eq_ignore_ascii_case("[n/a]") {
            None
        } else {
            t.parse::<f64>().ok().filter(|v| v.is_finite())
        }
    })
}

/// Parses output of:
/// `nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit --format=csv,noheader,nounits`
pub fn parse_nvidia_telemetry_csv(output: &str) -> Vec<GpuTelemetrySample> {
    let mut samples = Vec::new();
    for (fallback_idx, raw_line) in output.lines().enumerate() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
        if parts.len() < 5 {
            continue;
        }
        let gpu_index = parts[0].parse::<usize>().unwrap_or(fallback_idx);
        let name = if parts[1].is_empty() {
            format!("NVIDIA GPU #{gpu_index}")
        } else {
            parts[1].to_string()
        };
        let utilization_percent = parse_optional_f64(parts.get(2)).map(|v| v.clamp(0.0, 100.0));
        let used_mib = parse_optional_f64(parts.get(3)).unwrap_or(0.0).max(0.0);
        let total_mib = match parse_optional_f64(parts.get(4)) {
            Some(v) if v > 0.0 => v,
            _ => continue,
        };
        let temperature_c = parse_optional_f64(parts.get(5));
        let power_draw_watts = parse_optional_f64(parts.get(6));
        let power_limit_watts = parse_optional_f64(parts.get(7));

        samples.push(GpuTelemetrySample {
            gpu_index,
            name,
            vendor: "nvidia".to_string(),
            utilization_percent,
            vram_used_bytes: (used_mib * MIB).round() as u64,
            vram_total_bytes: (total_mib * MIB).round() as u64,
            temperature_c,
            power_draw_watts,
            power_limit_watts,
        });
    }
    samples
}

async fn sample_nvidia_telemetry() -> Vec<GpuTelemetrySample> {
    let args = vec![
        "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit".to_string(),
        "--format=csv,noheader,nounits".to_string(),
    ];
    let spec = build_host_spawn_command("nvidia-smi", &args, None, None);
    let fut = tokio::process::Command::new(&spec.command)
        .args(&spec.args)
        .output();
    match tokio::time::timeout(Duration::from_secs(2), fut).await {
        Ok(Ok(out)) if out.status.success() => {
            parse_nvidia_telemetry_csv(&String::from_utf8_lossy(&out.stdout))
        }
        _ => Vec::new(),
    }
}

fn read_hwmon_metrics(device_dir: &Path) -> (Option<f64>, Option<f64>, Option<f64>) {
    let hwmon_root = device_dir.join("hwmon");
    let Ok(entries) = fs::read_dir(&hwmon_root) else {
        return (None, None, None);
    };
    let mut temp_c = None;
    let mut power_w = None;
    let mut cap_w = None;

    for entry in entries.flatten() {
        let dir = entry.path();
        if temp_c.is_none() {
            for candidate in ["temp1_input", "temp2_input"] {
                if let Ok(raw) = fs::read_to_string(dir.join(candidate)) {
                    if let Ok(millic) = raw.trim().parse::<f64>() {
                        if millic > 0.0 {
                            temp_c = Some((millic / 1000.0 * 10.0).round() / 10.0);
                            break;
                        }
                    }
                }
            }
        }
        if power_w.is_none() {
            for candidate in ["power1_average", "power1_input"] {
                if let Ok(raw) = fs::read_to_string(dir.join(candidate)) {
                    if let Ok(uw) = raw.trim().parse::<f64>() {
                        if uw >= 0.0 {
                            power_w = Some((uw / 1_000_000.0 * 10.0).round() / 10.0);
                            break;
                        }
                    }
                }
            }
        }
        if cap_w.is_none() {
            if let Ok(raw) = fs::read_to_string(dir.join("power1_cap")) {
                if let Ok(uw) = raw.trim().parse::<f64>() {
                    if uw > 0.0 {
                        cap_w = Some((uw / 1_000_000.0 * 10.0).round() / 10.0);
                    }
                }
            }
        }
    }
    (temp_c, power_w, cap_w)
}

fn sample_linux_drm_telemetry(start_index: usize, skip_nvidia: bool) -> Vec<GpuTelemetrySample> {
    let drm_root = Path::new("/sys/class/drm");
    if !drm_root.exists() {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(drm_root) else {
        return Vec::new();
    };
    let mut cards: Vec<String> = entries
        .flatten()
        .filter_map(|e| {
            let s = e.file_name().to_string_lossy().to_string();
            if s.starts_with("card") && s[4..].chars().all(|c| c.is_ascii_digit()) {
                Some(s)
            } else {
                None
            }
        })
        .collect();
    cards.sort();

    let mut out = Vec::new();
    for card in cards {
        let device_dir = drm_root.join(&card).join("device");
        let Ok(raw_total) = fs::read_to_string(device_dir.join("mem_info_vram_total")) else {
            continue;
        };
        let Ok(vram_total_bytes) = raw_total.trim().parse::<u64>() else {
            continue;
        };
        if vram_total_bytes == 0 {
            continue;
        }
        let vendor = fs::read_to_string(device_dir.join("vendor"))
            .ok()
            .map(|s| s.trim().to_ascii_lowercase())
            .map(|hex| match hex.as_str() {
                "0x1002" => "amd",
                "0x10de" => "nvidia",
                "0x8086" => "intel",
                _ => "unknown",
            })
            .unwrap_or("unknown")
            .to_string();
        if skip_nvidia && vendor == "nvidia" {
            continue;
        }
        let vram_used_bytes = fs::read_to_string(device_dir.join("mem_info_vram_used"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let utilization_percent = fs::read_to_string(device_dir.join("gpu_busy_percent"))
            .ok()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .map(|v| v.clamp(0.0, 100.0));
        let (temperature_c, power_draw_watts, power_limit_watts) = read_hwmon_metrics(&device_dir);
        let name = match vendor.as_str() {
            "amd" => format!("AMD Radeon GPU ({card})"),
            "intel" => format!("Intel GPU ({card})"),
            _ => format!("Linux GPU ({card})"),
        };

        out.push(GpuTelemetrySample {
            gpu_index: start_index + out.len(),
            name,
            vendor,
            utilization_percent,
            vram_used_bytes,
            vram_total_bytes,
            temperature_c,
            power_draw_watts,
            power_limit_watts,
        });
    }
    out
}

pub fn parse_gamemoded_status(output: &str) -> bool {
    let lower = output.to_ascii_lowercase();
    lower.contains("gamemode is active") && !lower.contains("not active")
}

pub fn detect_game_process_from_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<String> {
    const GAME_PROCESS_MARKERS: &[&str] = &[
        "gamescope",
        "wine64-preloader",
        "wine-preloader",
        "steamwebhelper-game",
        "mangohud",
        "heroic-game",
        "lutris-wrapper",
    ];
    for name in names {
        let lower = name.to_ascii_lowercase();
        if GAME_PROCESS_MARKERS.iter().any(|m| lower == *m || lower.starts_with(m)) {
            return Some(name.to_string());
        }
    }
    None
}

async fn detect_gamemode_state(sys: &System) -> (bool, Option<String>) {
    let args = vec!["-s".to_string()];
    let spec = build_host_spawn_command("gamemoded", &args, None, None);
    let fut = tokio::process::Command::new(&spec.command)
        .args(&spec.args)
        .output();
    if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(1), fut).await {
        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        if parse_gamemoded_status(&combined) {
            return (true, Some("gamemoded".to_string()));
        }
    }

    let proc_names: Vec<String> = sys
        .processes()
        .values()
        .map(|p| p.name().to_string_lossy().to_string())
        .collect();
    if let Some(found) = detect_game_process_from_names(proc_names.iter().map(String::as_str)) {
        return (true, Some(format!("process:{found}")));
    }
    (false, None)
}

async fn detect_linux_idle_seconds() -> Option<u64> {
    // 1. X11 xprintidle (returns milliseconds)
    let spec = build_host_spawn_command("xprintidle", &[], None, None);
    if let Ok(Ok(out)) = tokio::time::timeout(
        Duration::from_secs(1),
        tokio::process::Command::new(&spec.command)
            .args(&spec.args)
            .output(),
    )
    .await
    {
        if out.status.success() {
            if let Ok(ms) = String::from_utf8_lossy(&out.stdout).trim().parse::<u64>() {
                return Some(ms / 1000);
            }
        }
    }

    // 2. GNOME Mutter IdleMonitor over D-Bus (works on GNOME Wayland & X11)
    let gnome_args = vec![
        "call".to_string(),
        "--session".to_string(),
        "--dest".to_string(),
        "org.gnome.Mutter.IdleMonitor".to_string(),
        "--object-path".to_string(),
        "/org/gnome/Mutter/IdleMonitor/Core".to_string(),
        "--method".to_string(),
        "org.gnome.Mutter.IdleMonitor.GetIdletime".to_string(),
    ];
    let gdbus_spec = build_host_spawn_command("gdbus", &gnome_args, None, None);
    if let Ok(Ok(out)) = tokio::time::timeout(
        Duration::from_secs(1),
        tokio::process::Command::new(&gdbus_spec.command)
            .args(&gdbus_spec.args)
            .output(),
    )
    .await
    {
        if out.status.success() {
            let raw = String::from_utf8_lossy(&out.stdout);
            if let Some(ms) = parse_dbus_uint64(&raw) {
                return Some(ms / 1000);
            }
        }
    }

    // 3. KDE Plasma ScreenSaver GetSessionIdleTime (returns milliseconds)
    let kde_args = vec![
        "org.freedesktop.ScreenSaver".to_string(),
        "/ScreenSaver".to_string(),
        "org.freedesktop.ScreenSaver.GetSessionIdleTime".to_string(),
    ];
    let qdbus_spec = build_host_spawn_command("qdbus", &kde_args, None, None);
    if let Ok(Ok(out)) = tokio::time::timeout(
        Duration::from_secs(1),
        tokio::process::Command::new(&qdbus_spec.command)
            .args(&qdbus_spec.args)
            .output(),
    )
    .await
    {
        if out.status.success() {
            if let Ok(ms) = String::from_utf8_lossy(&out.stdout).trim().parse::<u64>() {
                return Some(ms / 1000);
            }
        }
    }

    None
}

fn parse_dbus_uint64(raw: &str) -> Option<u64> {
    // Handles e.g. "(uint64 45210,)"
    let digits: String = raw
        .split_whitespace()
        .find_map(|tok| {
            let clean: String = tok.chars().filter(|c| c.is_ascii_digit()).collect();
            if !clean.is_empty() && !tok.contains("uint") {
                Some(clean)
            } else {
                None
            }
        })?;
    digits.parse::<u64>().ok()
}

/// Pure policy function evaluating whether Smart Auto-Unload should trigger.
pub fn evaluate_auto_unload_policy(
    desktop: &DesktopAutomationSettings,
    snapshot: &TelemetrySnapshot,
    in_cooldown: bool,
) -> Option<(&'static str, String)> {
    if in_cooldown {
        return None;
    }
    if desktop.game_mode_auto_unload_enabled && snapshot.gamemode_active {
        let src = snapshot
            .gamemode_source
            .as_deref()
            .unwrap_or("gamemode");
        return Some((
            "game-mode",
            format!("Game-Mode detected ({src}) — freeing GPU VRAM"),
        ));
    }
    if desktop.idle_auto_unload_enabled {
        let threshold_sec = (desktop.idle_auto_unload_minutes.max(1) as u64) * 60;
        if let Some(idle_sec) = snapshot.desktop_idle_seconds {
            if idle_sec >= threshold_sec {
                return Some((
                    "idle",
                    format!(
                        "Desktop idle for {}m (threshold {}m) — freeing GPU VRAM",
                        idle_sec / 60,
                        desktop.idle_auto_unload_minutes.max(1)
                    ),
                ));
            }
        }
    }
    None
}

pub async fn sample_system_telemetry() -> TelemetrySnapshot {
    let nvidia = sample_nvidia_telemetry().await;
    let skip_nvidia = !nvidia.is_empty();
    let drm = sample_linux_drm_telemetry(nvidia.len(), skip_nvidia);

    let mut gpus = nvidia;
    gpus.extend(drm);

    let mut sys = System::new();
    sys.refresh_memory();
    sys.refresh_processes(ProcessesToUpdate::All, false);
    let ram_total_bytes = sys.total_memory();
    let ram_used_bytes = ram_total_bytes.saturating_sub(sys.available_memory());

    let (gamemode_active, gamemode_source) = detect_gamemode_state(&sys).await;
    let desktop_idle_seconds = detect_linux_idle_seconds().await;

    TelemetrySnapshot {
        timestamp: Utc::now().to_rfc3339(),
        gpus,
        ram_used_bytes,
        ram_total_bytes,
        gamemode_active,
        gamemode_source,
        desktop_idle_seconds,
    }
}

struct TelemetryInner {
    history: VecDeque<TelemetrySnapshot>,
    auto_unload_events: VecDeque<AutoUnloadEvent>,
    last_auto_unload: Option<Instant>,
}

pub struct HardwareTelemetryMonitor {
    inner: Arc<Mutex<TelemetryInner>>,
    tx: broadcast::Sender<TelemetryState>,
}

impl HardwareTelemetryMonitor {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(64);
        Self {
            inner: Arc::new(Mutex::new(TelemetryInner {
                history: VecDeque::with_capacity(MAX_TELEMETRY_HISTORY),
                auto_unload_events: VecDeque::with_capacity(MAX_AUTO_UNLOAD_EVENTS),
                last_auto_unload: None,
            })),
            tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<TelemetryState> {
        self.tx.subscribe()
    }

    pub fn get_state(&self) -> TelemetryState {
        let guard = self.inner.lock().unwrap();
        TelemetryState {
            latest: guard.history.back().cloned(),
            history: guard.history.iter().cloned().collect(),
            auto_unload_events: guard.auto_unload_events.iter().cloned().collect(),
        }
    }

    pub fn record_snapshot(&self, snapshot: TelemetrySnapshot) -> TelemetryState {
        let state = {
            let mut guard = self.inner.lock().unwrap();
            if guard.history.len() >= MAX_TELEMETRY_HISTORY {
                guard.history.pop_front();
            }
            guard.history.push_back(snapshot);
            TelemetryState {
                latest: guard.history.back().cloned(),
                history: guard.history.iter().cloned().collect(),
                auto_unload_events: guard.auto_unload_events.iter().cloned().collect(),
            }
        };
        let _ = self.tx.send(state.clone());
        state
    }

    pub fn record_auto_unload(&self, event: AutoUnloadEvent) -> TelemetryState {
        let state = {
            let mut guard = self.inner.lock().unwrap();
            guard.last_auto_unload = Some(Instant::now());
            if guard.auto_unload_events.len() >= MAX_AUTO_UNLOAD_EVENTS {
                guard.auto_unload_events.pop_front();
            }
            guard.auto_unload_events.push_back(event);
            TelemetryState {
                latest: guard.history.back().cloned(),
                history: guard.history.iter().cloned().collect(),
                auto_unload_events: guard.auto_unload_events.iter().cloned().collect(),
            }
        };
        let _ = self.tx.send(state.clone());
        state
    }

    pub fn is_in_cooldown(&self) -> bool {
        let guard = self.inner.lock().unwrap();
        guard
            .last_auto_unload
            .is_some_and(|t| t.elapsed() < AUTO_UNLOAD_COOLDOWN)
    }

    pub async fn sample_now(&self) -> TelemetrySnapshot {
        let snap = sample_system_telemetry().await;
        self.record_snapshot(snap.clone());
        snap
    }

    pub async fn unload_all_running(
        &self,
        client: &reqwest::Client,
        config: &ConfigStore,
        activity: &ActivityLogger,
        host_url: Option<&str>,
        trigger: &str,
        reason: &str,
    ) -> Vec<String> {
        let target = normalize_host_url(host_url);
        let headers = config
            .list_hosts()
            .into_iter()
            .find(|h| normalize_host_url(Some(&h.url)) == target)
            .and_then(|h| h.headers);

        let Ok(running) = list_running_ollama_models(client, Some(&target), headers.as_ref()).await
        else {
            return Vec::new();
        };
        if running.is_empty() {
            return Vec::new();
        }

        let mut unloaded = Vec::new();
        for model in running {
            if unload_ollama_model(client, &model.name, Some(&target), headers.as_ref())
                .await
                .is_ok()
            {
                unloaded.push(model.name);
            }
        }

        if !unloaded.is_empty() {
            let event = AutoUnloadEvent {
                timestamp: Utc::now().to_rfc3339(),
                trigger: trigger.to_string(),
                reason: reason.to_string(),
                unloaded_models: unloaded.clone(),
            };
            activity.log(
                "ollama",
                "info",
                None,
                format!(
                    "Unloaded {} model(s) ({trigger}): {} — {reason}",
                    unloaded.len(),
                    unloaded.join(", ")
                ),
                None,
                None,
                None,
            );
            self.record_auto_unload(event);
        }
        unloaded
    }

    pub fn spawn_background_loop(
        self: &Arc<Self>,
        client: reqwest::Client,
        config: Arc<ConfigStore>,
        settings: Arc<SettingsStore>,
        activity: Arc<ActivityLogger>,
    ) {
        let monitor = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                let desktop = settings.get_settings().desktop;
                let interval = Duration::from_secs(desktop.telemetry_poll_interval_sec.clamp(2, 30) as u64);

                if desktop.telemetry_enabled
                    || desktop.idle_auto_unload_enabled
                    || desktop.game_mode_auto_unload_enabled
                {
                    let snap = sample_system_telemetry().await;
                    monitor.record_snapshot(snap.clone());

                    if let Some((trigger, reason)) =
                        evaluate_auto_unload_policy(&desktop, &snap, monitor.is_in_cooldown())
                    {
                        let local_host = config
                            .list_hosts()
                            .into_iter()
                            .find(|h| h.is_local)
                            .map(|h| h.url)
                            .unwrap_or_else(|| DEFAULT_OLLAMA_HOST.to_string());
                        let _ = monitor
                            .unload_all_running(
                                &client,
                                &config,
                                &activity,
                                Some(&local_host),
                                trigger,
                                &reason,
                            )
                            .await;
                    }
                }

                tokio::time::sleep(interval).await;
            }
        });
    }
}

impl Default for HardwareTelemetryMonitor {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nvidia_telemetry_csv_with_na_fields() {
        let csv = "0, NVIDIA GeForce RTX 4090, 42, 11264, 24564, 61, 185.40, 450.00\n1, NVIDIA Tesla T4, 5, 1024, 15360, 45, [N/A], 70.00\n";
        let gpus = parse_nvidia_telemetry_csv(csv);
        assert_eq!(gpus.len(), 2);
        assert_eq!(gpus[0].gpu_index, 0);
        assert_eq!(gpus[0].name, "NVIDIA GeForce RTX 4090");
        assert_eq!(gpus[0].utilization_percent, Some(42.0));
        assert_eq!(gpus[0].temperature_c, Some(61.0));
        assert_eq!(gpus[0].power_draw_watts, Some(185.4));
        assert_eq!(gpus[0].power_limit_watts, Some(450.0));
        assert!(gpus[0].vram_used_bytes > 11_000_000_000);
        assert_eq!(gpus[1].power_draw_watts, None);
    }

    #[test]
    fn parses_gamemoded_and_game_processes() {
        assert!(parse_gamemoded_status("gamemode is active\n"));
        assert!(!parse_gamemoded_status("gamemode is inactive\n"));
        assert!(!parse_gamemoded_status("gamemode is not active\n"));
        assert_eq!(
            detect_game_process_from_names(["systemd", "gamescope", "bash"]),
            Some("gamescope".to_string())
        );
        assert_eq!(
            detect_game_process_from_names(["systemd", "ollama", "firefox"]),
            None
        );
    }

    #[test]
    fn evaluates_idle_and_gamemode_auto_unload_policy() {
        let mut desktop = DesktopAutomationSettings::default();
        let snap_game = TelemetrySnapshot {
            timestamp: "2026-11-30T00:00:00Z".into(),
            gpus: vec![],
            ram_used_bytes: 0,
            ram_total_bytes: 1,
            gamemode_active: true,
            gamemode_source: Some("gamemoded".into()),
            desktop_idle_seconds: Some(120),
        };
        // Disabled by default
        assert!(evaluate_auto_unload_policy(&desktop, &snap_game, false).is_none());

        // Game-mode enabled
        desktop.game_mode_auto_unload_enabled = true;
        let trig = evaluate_auto_unload_policy(&desktop, &snap_game, false).unwrap();
        assert_eq!(trig.0, "game-mode");
        // Cooldown suppresses re-trigger
        assert!(evaluate_auto_unload_policy(&desktop, &snap_game, true).is_none());

        // Idle enabled
        desktop.game_mode_auto_unload_enabled = false;
        desktop.idle_auto_unload_enabled = true;
        desktop.idle_auto_unload_minutes = 10;
        let snap_idle = TelemetrySnapshot {
            gamemode_active: false,
            gamemode_source: None,
            desktop_idle_seconds: Some(650),
            ..snap_game
        };
        let idle_trig = evaluate_auto_unload_policy(&desktop, &snap_idle, false).unwrap();
        assert_eq!(idle_trig.0, "idle");
    }
}
