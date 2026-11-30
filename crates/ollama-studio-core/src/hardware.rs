use crate::env::build_host_spawn_command;
use crate::types::{GpuInfo, HardwareInfo, MemoryFitEstimate, MemoryFitLevel};
use chrono::Utc;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use sysinfo::System;

const MIB: f64 = 1024.0 * 1024.0;
const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
const CACHE_TTL: Duration = Duration::from_secs(60);

struct CachedHw {
    info: HardwareInfo,
    expires_at: Instant,
}

static HW_CACHE: Mutex<Option<CachedHw>> = Mutex::new(None);

pub fn parse_nvidia_smi_csv(output: &str) -> Vec<GpuInfo> {
    let mut gpus = Vec::new();
    for raw_line in output.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
        if parts.len() < 2 {
            continue;
        }
        let name = if parts[0].is_empty() {
            "NVIDIA GPU".to_string()
        } else {
            parts[0].to_string()
        };
        let total_mib = match parts[1].parse::<f64>() {
            Ok(v) if v.is_finite() && v > 0.0 => v,
            _ => continue,
        };
        let free_bytes = parts
            .get(2)
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v >= 0.0)
            .map(|v| (v * MIB).round() as u64);

        gpus.push(GpuInfo {
            name,
            vendor: "nvidia".to_string(),
            vram_total_bytes: (total_mib * MIB).round() as u64,
            vram_free_bytes: free_bytes,
        });
    }
    gpus
}

async fn detect_nvidia_gpus() -> Vec<GpuInfo> {
    let args = vec![
        "--query-gpu=name,memory.total,memory.free".to_string(),
        "--format=csv,noheader,nounits".to_string(),
    ];
    let spec = build_host_spawn_command("nvidia-smi", &args, None, None);
    let fut = tokio::process::Command::new(&spec.command)
        .args(&spec.args)
        .output();
    match tokio::time::timeout(Duration::from_secs(3), fut).await {
        Ok(Ok(out)) if out.status.success() => {
            parse_nvidia_smi_csv(&String::from_utf8_lossy(&out.stdout))
        }
        _ => Vec::new(),
    }
}

fn detect_linux_drm_gpus() -> Vec<GpuInfo> {
    let drm_root = Path::new("/sys/class/drm");
    if !drm_root.exists() {
        return Vec::new();
    }
    let mut gpus = Vec::new();
    let Ok(entries) = fs::read_dir(drm_root) else {
        return gpus;
    };
    for entry in entries.flatten() {
        let name_os = entry.file_name();
        let card = name_os.to_string_lossy();
        if !card.starts_with("card") || !card[4..].chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let device_dir = drm_root.join(card.as_ref()).join("device");
        let vram_total_path = device_dir.join("mem_info_vram_total");
        let Ok(raw_total) = fs::read_to_string(&vram_total_path) else {
            continue;
        };
        let Ok(vram_total_bytes) = raw_total.trim().parse::<u64>() else {
            continue;
        };
        if vram_total_bytes == 0 {
            continue;
        }

        let vram_free_bytes = fs::read_to_string(device_dir.join("mem_info_vram_used"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|used| vram_total_bytes.saturating_sub(used));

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

        let gpu_name = match vendor.as_str() {
            "amd" => format!("AMD Radeon GPU ({card})"),
            "intel" => format!("Intel GPU ({card})"),
            _ => format!("Linux GPU ({card})"),
        };

        gpus.push(GpuInfo {
            name: gpu_name,
            vendor,
            vram_total_bytes,
            vram_free_bytes,
        });
    }
    gpus
}

pub async fn detect_hardware_info(force_refresh: bool) -> HardwareInfo {
    if !force_refresh {
        if let Ok(guard) = HW_CACHE.lock() {
            if let Some(ref cached) = *guard {
                if Instant::now() < cached.expires_at {
                    return cached.info.clone();
                }
            }
        }
    }

    let nvidia_gpus = detect_nvidia_gpus().await;
    let has_nvidia = !nvidia_gpus.is_empty();
    let drm_gpus: Vec<GpuInfo> = detect_linux_drm_gpus()
        .into_iter()
        .filter(|g| !(g.vendor == "nvidia" && has_nvidia))
        .collect();

    let mut gpus = nvidia_gpus;
    gpus.extend(drm_gpus);
    let total_vram_bytes: u64 = gpus.iter().map(|g| g.vram_total_bytes).sum();

    let mut sys = System::new();
    sys.refresh_memory();
    let ram_total_bytes = sys.total_memory();
    let ram_free_bytes = sys.available_memory();

    let info = HardwareInfo {
        ram_total_bytes,
        ram_free_bytes,
        total_vram_bytes,
        gpus,
        detected_at: Utc::now().to_rfc3339(),
    };

    if let Ok(mut guard) = HW_CACHE.lock() {
        *guard = Some(CachedHw {
            info: info.clone(),
            expires_at: Instant::now() + CACHE_TTL,
        });
    }

    info
}

fn format_gib(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / GIB)
}

pub fn parse_parameter_size_to_billions(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.len() < 2 {
        return None;
    }
    let last = trimmed.chars().last()?.to_ascii_lowercase();
    if last != 'b' && last != 'm' {
        return None;
    }
    let num_part = trimmed[..trimmed.len() - 1].trim();
    let val = num_part.parse::<f64>().ok()?;
    if !val.is_finite() || val <= 0.0 {
        return None;
    }
    Some(if last == 'm' { val / 1000.0 } else { val })
}

pub fn estimate_q4_bytes_from_billions(param_billions: f64) -> u64 {
    (param_billions * 0.65 * GIB).round() as u64
}

pub fn estimate_memory_fit(size_bytes: Option<u64>, hardware: &HardwareInfo) -> MemoryFitEstimate {
    let Some(size) = size_bytes.filter(|&s| s > 0) else {
        return MemoryFitEstimate {
            level: MemoryFitLevel::Unknown,
            label: "Size Unknown".to_string(),
            estimated_required_bytes: 0,
            reason: "Model size metadata is unavailable".to_string(),
        };
    };

    let estimated = ((size as f64) * 1.18).round() as u64;
    let vram = hardware.total_vram_bytes;
    let ram = hardware.ram_total_bytes;

    if vram > 0 && (estimated as f64) <= (vram as f64) * 0.92 {
        return MemoryFitEstimate {
            level: MemoryFitLevel::Vram,
            label: "Fits in VRAM".to_string(),
            estimated_required_bytes: estimated,
            reason: format!("~{} needed vs {} VRAM", format_gib(estimated), format_gib(vram)),
        };
    }

    if vram > 0 && (estimated as f64) <= ((vram + ram) as f64) * 0.85 {
        return MemoryFitEstimate {
            level: MemoryFitLevel::Partial,
            label: "Partial Offload".to_string(),
            estimated_required_bytes: estimated,
            reason: format!(
                "~{} exceeds {} VRAM; splits across GPU + {} RAM",
                format_gib(estimated),
                format_gib(vram),
                format_gib(ram)
            ),
        };
    }

    if vram == 0 && (estimated as f64) <= (ram as f64) * 0.82 {
        return MemoryFitEstimate {
            level: MemoryFitLevel::Cpu,
            label: "CPU Only".to_string(),
            estimated_required_bytes: estimated,
            reason: format!(
                "~{} fits in {} system RAM",
                format_gib(estimated),
                format_gib(ram)
            ),
        };
    }

    MemoryFitEstimate {
        level: MemoryFitLevel::TooLarge,
        label: "Exceeds Memory".to_string(),
        estimated_required_bytes: estimated,
        reason: format!(
            "~{} exceeds available GPU/RAM capacity",
            format_gib(estimated)
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nvidia_smi_and_estimates_fit() {
        let gpus = parse_nvidia_smi_csv("NVIDIA RTX 4090, 24564, 22000\n");
        assert_eq!(gpus.len(), 1);
        assert_eq!(gpus[0].name, "NVIDIA RTX 4090");
        assert!(gpus[0].vram_total_bytes > 24_000_000_000);

        let hw = HardwareInfo {
            ram_total_bytes: 32 * 1024 * 1024 * 1024,
            ram_free_bytes: 16 * 1024 * 1024 * 1024,
            total_vram_bytes: gpus[0].vram_total_bytes,
            gpus,
            detected_at: Utc::now().to_rfc3339(),
        };

        let small = estimate_memory_fit(Some(8 * 1024 * 1024 * 1024), &hw);
        assert_eq!(small.level, MemoryFitLevel::Vram);

        let partial = estimate_memory_fit(Some(30 * 1024 * 1024 * 1024), &hw);
        assert_eq!(partial.level, MemoryFitLevel::Partial);

        assert_eq!(parse_parameter_size_to_billions("135m"), Some(0.135));
        assert_eq!(parse_parameter_size_to_billions("32B"), Some(32.0));
    }
}
