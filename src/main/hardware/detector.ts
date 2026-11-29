import { execFile } from 'child_process';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { freemem, totalmem } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import type { GpuInfo, HardwareInfo, MemoryFitEstimate } from '@shared/types/ollama';
import { buildHostSpawnCommand } from '../env/runtime';

const execFileAsync = promisify(execFile);
const CACHE_TTL_MS = 60_000;
const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

let cachedHardware: { info: HardwareInfo; expiresAt: number } | null = null;

export function parseNvidiaSmiCsv(output: string): GpuInfo[] {
  const gpus: GpuInfo[] = [];
  for (const rawLine of output.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 2) continue;

    const name = parts[0] || 'NVIDIA GPU';
    const totalMiB = Number.parseFloat(parts[1]);
    const freeMiB = parts.length >= 3 ? Number.parseFloat(parts[2]) : Number.NaN;

    if (!Number.isFinite(totalMiB) || totalMiB <= 0) continue;

    gpus.push({
      name,
      vendor: 'nvidia',
      vramTotalBytes: Math.round(totalMiB * MIB),
      vramFreeBytes: Number.isFinite(freeMiB) && freeMiB >= 0 ? Math.round(freeMiB * MIB) : null
    });
  }
  return gpus;
}

async function detectNvidiaGpus(): Promise<GpuInfo[]> {
  try {
    const hostCmd = buildHostSpawnCommand('nvidia-smi', [
      '--query-gpu=name,memory.total,memory.free',
      '--format=csv,noheader,nounits'
    ]);
    const { stdout } = await execFileAsync(hostCmd.command, hostCmd.args, {
      timeout: 3000
    });
    return parseNvidiaSmiCsv(stdout);
  } catch {
    return [];
  }
}

function detectLinuxDrmGpus(): GpuInfo[] {
  const drmRoot = '/sys/class/drm';
  if (!existsSync(drmRoot)) return [];

  const gpus: GpuInfo[] = [];
  try {
    const entries = readdirSync(drmRoot).filter((entry) => /^card\d+$/.test(entry));
    for (const card of entries) {
      const deviceDir = join(drmRoot, card, 'device');
      const vramTotalPath = join(deviceDir, 'mem_info_vram_total');
      if (!existsSync(vramTotalPath)) continue;

      const rawTotal = readFileSync(vramTotalPath, 'utf-8').trim();
      const vramTotalBytes = Number.parseInt(rawTotal, 10);
      if (!Number.isFinite(vramTotalBytes) || vramTotalBytes <= 0) continue;

      let vramFreeBytes: number | null = null;
      const vramUsedPath = join(deviceDir, 'mem_info_vram_used');
      if (existsSync(vramUsedPath)) {
        const used = Number.parseInt(readFileSync(vramUsedPath, 'utf-8').trim(), 10);
        if (Number.isFinite(used) && used >= 0) {
          vramFreeBytes = Math.max(0, vramTotalBytes - used);
        }
      }

      let vendor: GpuInfo['vendor'] = 'unknown';
      const vendorPath = join(deviceDir, 'vendor');
      if (existsSync(vendorPath)) {
        const hex = readFileSync(vendorPath, 'utf-8').trim().toLowerCase();
        if (hex === '0x1002') vendor = 'amd';
        else if (hex === '0x10de') vendor = 'nvidia';
        else if (hex === '0x8086') vendor = 'intel';
      }

      const name =
        vendor === 'amd'
          ? `AMD Radeon GPU (${card})`
          : vendor === 'intel'
            ? `Intel GPU (${card})`
            : `Linux GPU (${card})`;

      gpus.push({
        name,
        vendor,
        vramTotalBytes,
        vramFreeBytes
      });
    }
  } catch {
    return [];
  }
  return gpus;
}

export async function detectHardwareInfo(forceRefresh = false): Promise<HardwareInfo> {
  if (!forceRefresh && cachedHardware && Date.now() < cachedHardware.expiresAt) {
    return cachedHardware.info;
  }

  const nvidiaGpus = await detectNvidiaGpus();
  const drmGpus = detectLinuxDrmGpus().filter(
    (gpu) => !(gpu.vendor === 'nvidia' && nvidiaGpus.length > 0)
  );
  const gpus = [...nvidiaGpus, ...drmGpus];
  const totalVramBytes = gpus.reduce((sum, gpu) => sum + gpu.vramTotalBytes, 0);

  const info: HardwareInfo = {
    ramTotalBytes: totalmem(),
    ramFreeBytes: freemem(),
    totalVramBytes,
    gpus,
    detectedAt: new Date().toISOString()
  };

  cachedHardware = {
    info,
    expiresAt: Date.now() + CACHE_TTL_MS
  };

  return info;
}

function formatGiB(bytes: number): string {
  return `${(bytes / GIB).toFixed(1)} GB`;
}

/**
 * Parses a parameter count token such as "7b", "0.5b", "135m", "32B", or "27b" into billions.
 */
export function parseParameterSizeToBillions(raw: string): number | undefined {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*([bm])$/i);
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return match[2].toLowerCase() === 'm' ? value / 1000 : value;
}

/**
 * Estimates Q4_K_M disk footprint from parameter count in billions (~0.65 GiB per billion params)
 * so Discover search cards can display a hardware-fit estimate before expanding variants.
 */
export function estimateQ4BytesFromBillions(paramBillions: number): number {
  return Math.round(paramBillions * 0.65 * GIB);
}

export function estimateMemoryFit(
  sizeBytes: number | undefined,
  hardware: HardwareInfo
): MemoryFitEstimate {
  if (!sizeBytes || sizeBytes <= 0) {
    return {
      level: 'unknown',
      label: 'Size Unknown',
      estimatedRequiredBytes: 0,
      reason: 'Model size metadata is unavailable'
    };
  }

  // Approximate runtime overhead (KV cache + compute buffers ~18%)
  const estimatedRequiredBytes = Math.round(sizeBytes * 1.18);
  const { totalVramBytes, ramTotalBytes } = hardware;

  if (totalVramBytes > 0 && estimatedRequiredBytes <= totalVramBytes * 0.92) {
    return {
      level: 'vram',
      label: 'Fits in VRAM',
      estimatedRequiredBytes,
      reason: `~${formatGiB(estimatedRequiredBytes)} needed vs ${formatGiB(totalVramBytes)} VRAM`
    };
  }

  if (totalVramBytes > 0 && estimatedRequiredBytes <= (totalVramBytes + ramTotalBytes) * 0.85) {
    return {
      level: 'partial',
      label: 'Partial Offload',
      estimatedRequiredBytes,
      reason: `~${formatGiB(estimatedRequiredBytes)} exceeds ${formatGiB(totalVramBytes)} VRAM; splits across GPU + ${formatGiB(ramTotalBytes)} RAM`
    };
  }

  if (totalVramBytes === 0 && estimatedRequiredBytes <= ramTotalBytes * 0.82) {
    return {
      level: 'cpu',
      label: 'CPU Only',
      estimatedRequiredBytes,
      reason: `~${formatGiB(estimatedRequiredBytes)} fits in ${formatGiB(ramTotalBytes)} system RAM`
    };
  }

  return {
    level: 'too-large',
    label: 'Exceeds Memory',
    estimatedRequiredBytes,
    reason: `~${formatGiB(estimatedRequiredBytes)} exceeds available GPU/RAM capacity`
  };
}
