import { Activity, Cpu, Flame, Gamepad2, Power, RefreshCw, Settings, Zap } from 'lucide-react';
import type { TelemetryState } from '@shared/types/ollama';
import { formatBytes } from '@renderer/lib/format';
import { cn } from '@renderer/lib/cn';
import { useAppStore } from '@renderer/store/useAppStore';

interface SparklineProps {
  values: number[];
  max?: number;
  stroke: string;
  fill?: string;
}

function MiniSparkline({ values, max = 100, stroke, fill }: SparklineProps) {
  const width = 160;
  const height = 34;
  if (values.length < 2) {
    return (
      <svg width={width} height={height} className="overflow-visible">
        <line
          x1={0}
          y1={height - 2}
          x2={width}
          y2={height - 2}
          stroke={stroke}
          strokeOpacity={0.35}
          strokeWidth={1.5}
        />
      </svg>
    );
  }
  const effectiveMax = Math.max(max, ...values, 1);
  const stepX = width / Math.max(values.length - 1, 1);
  const points = values.map((v, i) => {
    const x = i * stepX;
    const clamped = Math.max(0, Math.min(v, effectiveMax));
    const y = height - 2 - (clamped / effectiveMax) * (height - 5);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const areaPoints = `0,${height} ${points.join(' ')} ${width},${height}`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-[34px] w-full">
      {fill && <polygon points={areaPoints} fill={fill} />}
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points.join(' ')}
      />
    </svg>
  );
}

interface GpuTelemetryPanelProps {
  telemetry: TelemetryState;
  runningCount: number;
  onSampleNow: () => Promise<void>;
  onUnloadAll: () => Promise<void>;
}

export function GpuTelemetryPanel({
  telemetry,
  runningCount,
  onSampleNow,
  onUnloadAll
}: GpuTelemetryPanelProps) {
  const desktopSettings = useAppStore((s) => s.appSettings.desktop);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setSettingsSubTab = useAppStore((s) => s.setSettingsSubTab);

  const latest = telemetry.latest;
  const history = telemetry.history;
  const gpus = latest?.gpus ?? [];

  const ramPercentHistory = history.map((snap) =>
    snap.ramTotalBytes > 0 ? (snap.ramUsedBytes / snap.ramTotalBytes) * 100 : 0
  );

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[var(--accent)]" />
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Live GPU Telemetry &amp; Smart VRAM Guard
          </h3>
          {latest?.gamemodeActive && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
              <Gamepad2 className="h-3 w-3" />
              Game-Mode Active ({latest.gamemodeSource ?? 'gamemoded'})
            </span>
          )}
          {desktopSettings.idleAutoUnloadEnabled && (
            <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
              Idle Auto-Unload: {desktopSettings.idleAutoUnloadMinutes}m
            </span>
          )}
          {desktopSettings.gameModeAutoUnloadEnabled && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-400">
              Game-Mode Guard On
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {runningCount > 0 && (
            <button
              type="button"
              onClick={() => void onUnloadAll()}
              className="inline-flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1 text-[11px] font-medium text-red-400 hover:bg-red-500/20"
            >
              <Power className="h-3 w-3" />
              Unload All ({runningCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => void onSampleNow()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3 w-3" />
            Sample
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              setSettingsSubTab('general');
            }}
            title="Configure telemetry interval, idle auto-unload, and Game-Mode guard"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3 w-3" />
            Rules
          </button>
        </div>
      </div>

      {gpus.length === 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
                System RAM
              </span>
              <span className="font-mono text-[var(--text-secondary)]">
                {latest
                  ? `${formatBytes(latest.ramUsedBytes)} / ${formatBytes(latest.ramTotalBytes)}`
                  : 'Sampling…'}
              </span>
            </div>
            <div className="mt-2">
              <MiniSparkline
                values={ramPercentHistory}
                max={100}
                stroke="var(--accent)"
                fill="rgba(79,140,255,0.12)"
              />
            </div>
          </div>
          <div className="flex items-center rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3 text-xs text-[var(--text-muted)]">
            No NVIDIA (`nvidia-smi`) or AMD/Intel Linux DRM VRAM sensors detected on this host.
            System RAM and idle/game-mode monitoring remain active.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {gpus.map((gpu) => {
            const utilHistory = history.map(
              (s) =>
                s.gpus.find((g) => g.gpuIndex === gpu.gpuIndex)?.utilizationPercent ?? 0
            );
            const vramHistory = history.map((s) => {
              const g = s.gpus.find((item) => item.gpuIndex === gpu.gpuIndex);
              return g && g.vramTotalBytes > 0
                ? (g.vramUsedBytes / g.vramTotalBytes) * 100
                : 0;
            });
            const tempHistory = history.map(
              (s) => s.gpus.find((g) => g.gpuIndex === gpu.gpuIndex)?.temperatureC ?? 0
            );
            const powerHistory = history.map(
              (s) => s.gpus.find((g) => g.gpuIndex === gpu.gpuIndex)?.powerDrawWatts ?? 0
            );
            const vramPct =
              gpu.vramTotalBytes > 0
                ? Math.round((gpu.vramUsedBytes / gpu.vramTotalBytes) * 100)
                : 0;

            return (
              <div
                key={`${gpu.vendor}-${gpu.gpuIndex}`}
                className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{gpu.name}</span>
                    <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] uppercase">
                      {gpu.vendor}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    VRAM: {formatBytes(gpu.vramUsedBytes)} / {formatBytes(gpu.vramTotalBytes)} (
                    {vramPct}%)
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2">
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span>GPU Utilization</span>
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {gpu.utilizationPercent !== undefined
                          ? `${Math.round(gpu.utilizationPercent)}%`
                          : '—'}
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <MiniSparkline
                        values={utilHistory}
                        max={100}
                        stroke="#4f8cff"
                        fill="rgba(79,140,255,0.14)"
                      />
                    </div>
                  </div>

                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2">
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span>VRAM Usage</span>
                      <span className="font-mono font-semibold text-emerald-400">{vramPct}%</span>
                    </div>
                    <div className="mt-1.5">
                      <MiniSparkline
                        values={vramHistory}
                        max={100}
                        stroke="#22c55e"
                        fill="rgba(34,197,94,0.14)"
                      />
                    </div>
                  </div>

                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2">
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-0.5">
                        <Flame className="h-2.5 w-2.5 text-amber-400" />
                        Temp
                      </span>
                      <span
                        className={cn(
                          'font-mono font-semibold',
                          (gpu.temperatureC ?? 0) >= 82
                            ? 'text-red-400'
                            : 'text-[var(--text-primary)]'
                        )}
                      >
                        {gpu.temperatureC !== undefined ? `${Math.round(gpu.temperatureC)}°C` : '—'}
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <MiniSparkline
                        values={tempHistory}
                        max={100}
                        stroke="#f59e0b"
                        fill="rgba(245,158,11,0.14)"
                      />
                    </div>
                  </div>

                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2">
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-0.5">
                        <Zap className="h-2.5 w-2.5 text-violet-400" />
                        Power
                      </span>
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {gpu.powerDrawWatts !== undefined
                          ? `${gpu.powerDrawWatts.toFixed(0)}W${gpu.powerLimitWatts ? ` / ${gpu.powerLimitWatts.toFixed(0)}W` : ''}`
                          : '—'}
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <MiniSparkline
                        values={powerHistory}
                        max={gpu.powerLimitWatts ?? 350}
                        stroke="#a855f7"
                        fill="rgba(168,85,247,0.14)"
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {telemetry.autoUnloadEvents.length > 0 && (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]/70 px-3 py-2 text-[11px] text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">Last Auto-Unload: </span>
          {telemetry.autoUnloadEvents[telemetry.autoUnloadEvents.length - 1].reason} (
          {telemetry.autoUnloadEvents[
            telemetry.autoUnloadEvents.length - 1
          ].unloadedModels.join(', ')}
          )
        </div>
      )}
    </div>
  );
}
