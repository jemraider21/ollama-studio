import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs';
import { join, resolve } from 'path';
import { promisify } from 'util';
import { pipeline } from 'stream/promises';
import type {
  InstalledOllamaRuntime,
  RemoteOllamaReleaseAsset,
  RuntimeDownloadProgress
} from '@shared/types/settings';
import { buildHostSpawnCommand, resolveXdgPaths } from '../env/runtime';

const execFileAsync = promisify(execFile);

interface GitHubReleaseAssetRaw {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

interface GitHubReleaseRaw {
  tag_name?: string;
  name?: string;
  published_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GitHubReleaseAssetRaw[];
}

type ProgressListener = (progress: RuntimeDownloadProgress) => void;

export function normalizeLinuxArch(nodeArch: string = process.arch): 'amd64' | 'arm64' {
  return nodeArch === 'arm64' ? 'arm64' : 'amd64';
}

function classifyLinuxAsset(
  assetName: string
): {
  arch: 'amd64' | 'arm64';
  flavor: RemoteOllamaReleaseAsset['flavor'];
  flavorLabel: string;
  priority: number;
} | null {
  const lower = assetName.toLowerCase();
  if (!lower.startsWith('ollama-linux-')) return null;
  const isZst = lower.endsWith('.tar.zst');
  const isTgz = lower.endsWith('.tgz') || lower.endsWith('.tar.gz');
  if (!isZst && !isTgz) return null;

  const formatPriority = isZst ? 2 : 1;

  if (lower.startsWith('ollama-linux-amd64-rocm.')) {
    return {
      arch: 'amd64',
      flavor: 'rocm',
      flavorLabel: 'AMD ROCm (x86_64)',
      priority: formatPriority
    };
  }
  if (lower.startsWith('ollama-linux-amd64.')) {
    return {
      arch: 'amd64',
      flavor: 'standard',
      flavorLabel: 'Standard CPU / CUDA / Vulkan (x86_64)',
      priority: formatPriority
    };
  }
  if (lower.startsWith('ollama-linux-arm64-jetpack')) {
    return {
      arch: 'arm64',
      flavor: 'jetpack',
      flavorLabel: 'NVIDIA Jetson JetPack (ARM64)',
      priority: formatPriority
    };
  }
  if (lower.startsWith('ollama-linux-arm64.')) {
    return {
      arch: 'arm64',
      flavor: 'arm64',
      flavorLabel: 'Standard Linux (ARM64)',
      priority: formatPriority
    };
  }

  return null;
}

export function parseGitHubOllamaReleases(
  releases: GitHubReleaseRaw[],
  options: { hostArch?: 'amd64' | 'arm64'; includePrereleases?: boolean } = {}
): RemoteOllamaReleaseAsset[] {
  const hostArch = options.hostArch ?? normalizeLinuxArch();
  const includePre = Boolean(options.includePrereleases);
  const results: RemoteOllamaReleaseAsset[] = [];

  for (const rel of releases) {
    if (rel.draft) continue;
    if (rel.prerelease && !includePre) continue;
    const tag = rel.tag_name?.trim();
    if (!tag) continue;

    // Deduplicate per flavor inside a release (prefer .tar.zst over .tgz when both exist)
    const bestByFlavor = new Map<
      string,
      { priority: number; item: RemoteOllamaReleaseAsset }
    >();

    for (const asset of rel.assets ?? []) {
      const name = asset.name?.trim();
      const url = asset.browser_download_url?.trim();
      if (!name || !url) continue;

      const classified = classifyLinuxAsset(name);
      if (!classified || classified.arch !== hostArch) continue;

      const id = `${tag}-${classified.flavor}`.replace(/[^a-zA-Z0-9._-]+/g, '-');
      const existing = bestByFlavor.get(classified.flavor);
      if (!existing || classified.priority > existing.priority) {
        bestByFlavor.set(classified.flavor, {
          priority: classified.priority,
          item: {
            id,
            version: tag.replace(/^v/i, ''),
            tagName: tag,
            releaseName: rel.name?.trim() || `Ollama ${tag}`,
            publishedAt: rel.published_at ?? '',
            prerelease: Boolean(rel.prerelease),
            flavor: classified.flavor,
            flavorLabel: classified.flavorLabel,
            arch: classified.arch,
            assetName: name,
            downloadUrl: url,
            sizeBytes: asset.size ?? 0
          }
        });
      }
    }

    const base = bestByFlavor.get('standard')?.item;
    const rocm = bestByFlavor.get('rocm')?.item;
    if (rocm && base) {
      rocm.baseArchive = {
        assetName: base.assetName, downloadUrl: base.downloadUrl, sizeBytes: base.sizeBytes
      };
    }
    for (const { item } of bestByFlavor.values()) {
      results.push(item);
    }
  }

  return results;
}

function directorySizeBytes(dirPath: string): number {
  let total = 0;
  try {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      const full = join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += directorySizeBytes(full);
      } else if (entry.isFile()) {
        total += statSync(full).size;
      }
    }
  } catch {
    // Ignore unreadable entries
  }
  return total;
}

export class OllamaRuntimeManager {
  private readonly runtimesDir: string;
  private readonly cacheDir: string;
  private readonly listeners = new Set<ProgressListener>();
  private readonly activeDownloads = new Map<string, AbortController>();

  constructor(options?: { dataDir?: string; cacheDir?: string }) {
    const xdg = resolveXdgPaths();
    this.runtimesDir = join(options?.dataDir ?? xdg.dataDir, 'runtimes');
    this.cacheDir = join(options?.cacheDir ?? xdg.cacheDir, 'runtime-downloads');
  }

  subscribeProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitProgress(progress: RuntimeDownloadProgress): void {
    for (const listener of this.listeners) {
      listener(progress);
    }
  }

  private async detectSystemRuntime(): Promise<InstalledOllamaRuntime> {
    let binaryPath = 'ollama';
    let version = 'Not detected';

    try {
      const whichCmd = buildHostSpawnCommand('which', ['ollama']);
      const { stdout } = await execFileAsync(whichCmd.command, whichCmd.args, {
        timeout: 2500
      });
      const found = stdout.trim().split('\n')[0]?.trim();
      if (found) binaryPath = found;
    } catch {
      // Keep fallback
    }

    try {
      const verCmd = buildHostSpawnCommand(binaryPath, ['--version']);
      const { stdout, stderr } = await execFileAsync(verCmd.command, verCmd.args, {
        timeout: 2500
      });
      const combined = (stdout || stderr).trim();
      const match = combined.match(/(\d+\.\d+\.\d+[^\s]*)/);
      if (match) {
        version = match[1];
      } else if (combined) {
        version = combined.slice(0, 48);
      }
    } catch {
      // Not installed or unavailable
    }

    return {
      id: 'system',
      name: 'System Ollama (Host PATH)',
      version,
      flavor: 'system',
      arch: normalizeLinuxArch(),
      binaryPath,
      libDir: null,
      isSystem: true
    };
  }

  async listInstalledRuntimes(): Promise<InstalledOllamaRuntime[]> {
    const list: InstalledOllamaRuntime[] = [await this.detectSystemRuntime()];

    if (!existsSync(this.runtimesDir)) {
      return list;
    }

    try {
      const entries = readdirSync(this.runtimesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const metaPath = join(this.runtimesDir, entry.name, 'meta.json');
        if (!existsSync(metaPath)) continue;
        try {
          const parsed = JSON.parse(
            readFileSync(metaPath, 'utf-8')
          ) as InstalledOllamaRuntime;
          if (parsed.binaryPath && existsSync(parsed.binaryPath)) {
            list.push({ ...parsed, isSystem: false });
          }
        } catch {
          // Skip corrupt metadata
        }
      }
    } catch {
      // Ignore scan error
    }

    return list;
  }

  async resolveRuntimeBinary(runtimeId: string): Promise<{
    binaryPath: string;
    libDir: string | null;
    isSystem: boolean;
  }> {
    if (!runtimeId || runtimeId === 'system') {
      return { binaryPath: 'ollama', libDir: null, isSystem: true };
    }
    const installed = await this.listInstalledRuntimes();
    const match = installed.find((r) => r.id === runtimeId && !r.isSystem);
    if (match && existsSync(match.binaryPath)) {
      return {
        binaryPath: match.binaryPath,
        libDir: match.libDir ?? null,
        isSystem: false
      };
    }
    return { binaryPath: 'ollama', libDir: null, isSystem: true };
  }

  async listRemoteReleases(
    includePrereleases = false
  ): Promise<RemoteOllamaReleaseAsset[]> {
    const response = await fetch(
      'https://api.github.com/repos/ollama/ollama/releases?per_page=15',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Ollama-Studio/1.0'
        },
        signal: AbortSignal.timeout(12000)
      }
    );

    if (!response.ok) {
      throw new Error(
        `GitHub Releases API returned HTTP ${response.status} ${response.statusText}`
      );
    }

    const payload = (await response.json()) as GitHubReleaseRaw[];
    return parseGitHubOllamaReleases(payload, {
      hostArch: normalizeLinuxArch(),
      includePrereleases
    });
  }

  cancelDownload(id: string): void {
    const controller = this.activeDownloads.get(id);
    if (controller) {
      controller.abort();
    }
  }

  async downloadAndInstallRuntime(
    asset: RemoteOllamaReleaseAsset
  ): Promise<InstalledOllamaRuntime> {
    if (this.activeDownloads.has(asset.id)) {
      throw new Error(`Runtime "${asset.id}" is already downloading.`);
    }

    mkdirSync(this.runtimesDir, { recursive: true });
    mkdirSync(this.cacheDir, { recursive: true });

    const staging = mkdtempSync(join(this.runtimesDir, '.install-'));
    const extracted = join(staging, 'extracted');
    const archivePath = join(this.cacheDir, `${asset.id}-${randomUUID()}.download`);
    const backup = join(staging, 'previous');
    const archives = asset.baseArchive ? [asset.baseArchive, asset] : [asset];
    const totalBytes = archives.reduce((sum, archive) => sum + archive.sizeBytes, 0);
    let downloadedBytes = 0;
    const targetDir = join(this.runtimesDir, asset.id);
    const controller = new AbortController();
    this.activeDownloads.set(asset.id, controller);

    const emit = (patch: Partial<RuntimeDownloadProgress>) => {
      this.emitProgress({
        id: asset.id,
        version: asset.version,
        flavorLabel: asset.flavorLabel,
        status: 'downloading',
        statusText: 'Starting download...',
        downloadedBytes: 0,
        totalBytes,
        percent: 0,
        ...patch
      });
    };

    try {
      mkdirSync(extracted);
      for (const archive of archives) {
        const progress = () => totalBytes ? Math.min(90, Math.round(downloadedBytes * 90 / totalBytes)) : 0;
        const statusText = `Downloading ${archive.assetName}...`;
        emit({ statusText, downloadedBytes, percent: progress() });
        const response = await fetch(archive.downloadUrl, {
          headers: { 'User-Agent': 'Ollama-Studio/1.0' },
          signal: controller.signal
        });
        if (!response.ok || !response.body) throw new Error(`Download failed with HTTP ${response.status}`);
        const reader = response.body.getReader();
        let lastEmitMs = 0;
        async function* chunks() {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) return;
              downloadedBytes += value.byteLength;
              if (Date.now() - lastEmitMs > 180) {
                lastEmitMs = Date.now();
                emit({ statusText, downloadedBytes, percent: progress() });
              }
              yield value;
            }
          } finally {
            reader.releaseLock();
          }
        }
        await pipeline(chunks(), createWriteStream(archivePath), { signal: controller.signal });
        emit({
          status: 'extracting', statusText: `Extracting ${archive.assetName}...`,
          downloadedBytes, percent: archive === asset ? 93 : progress()
        });
        const flags = archive.assetName.toLowerCase().endsWith('.tar.zst') ? ['--zstd', '-xf'] : ['-xzf'];
        await execFileAsync('tar', [...flags, archivePath, '-C', extracted], {
          timeout: 180_000, signal: controller.signal
        });
      }

      const binCandidate1 = join(extracted, 'bin', 'ollama');
      const binCandidate2 = join(extracted, 'ollama');
      const binaryPath = existsSync(binCandidate1)
        ? binCandidate1
        : existsSync(binCandidate2)
          ? binCandidate2
          : null;

      if (!binaryPath) {
        throw new Error(
          'Extracted archive did not contain an `ollama` executable at bin/ollama or ./ollama.'
        );
      }

      chmodSync(binaryPath, 0o755);

      const libCandidate = join(targetDir, 'lib', 'ollama');
      const libDir = existsSync(join(extracted, 'lib', 'ollama')) ? libCandidate : null;

      const installed: InstalledOllamaRuntime = {
        id: asset.id,
        name: `Ollama v${asset.version} (${asset.flavorLabel})`,
        version: asset.version,
        flavor: asset.flavor,
        arch: asset.arch,
        binaryPath: join(targetDir, binaryPath === binCandidate1 ? 'bin/ollama' : 'ollama'),
        libDir,
        sizeBytes: directorySizeBytes(extracted),
        installedAt: new Date().toISOString(),
        isSystem: false
      };

      writeFileSync(
        join(extracted, 'meta.json'),
        JSON.stringify(installed, null, 2),
        'utf-8'
      );

      if (existsSync(targetDir)) renameSync(targetDir, backup);
      try {
        renameSync(extracted, targetDir);
      } catch (error) {
        if (existsSync(backup)) renameSync(backup, targetDir);
        throw error;
      }

      emit({
        status: 'completed',
        statusText: `Installed Ollama v${asset.version}`,
        downloadedBytes: totalBytes,
        totalBytes,
        percent: 100
      });

      return installed;
    } catch (err) {
      if (controller.signal.aborted) {
        emit({
          status: 'cancelled',
          statusText: 'Download cancelled',
          percent: 0
        });
        throw new Error('Runtime download cancelled');
      }
      const message = err instanceof Error ? err.message : 'Runtime installation failed';
      emit({
        status: 'error',
        statusText: message,
        error: message
      });
      throw err;
    } finally {
      rmSync(archivePath, { force: true });
      if (!existsSync(backup) || existsSync(targetDir)) {
        rmSync(staging, { recursive: true, force: true });
      }
      this.activeDownloads.delete(asset.id);
    }
  }

  uninstallRuntime(runtimeId: string): void {
    if (!runtimeId || runtimeId === 'system') {
      throw new Error('Cannot uninstall the host system Ollama binary.');
    }
    const targetDir = resolve(this.runtimesDir, runtimeId);
    const rootResolved = resolve(this.runtimesDir);
    if (!targetDir.startsWith(`${rootResolved}/`)) {
      throw new Error('Invalid runtime identifier.');
    }
    if (existsSync(targetDir)) {
      rmSync(targetDir, { recursive: true, force: true });
    }
  }
}
