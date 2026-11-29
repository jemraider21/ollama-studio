import { execFile } from 'child_process';
import { randomUUID } from 'crypto';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import type {
  HarnessDefinition,
  HarnessHealthInfo,
  HarnessLaunchContext,
  HarnessLaunchPreview,
  HarnessLaunchSpec,
  ProjectConfigPreview,
  SaveCustomHarnessInput
} from '@shared/types/harnesses';
import {
  buildHostSpawnCommand,
  isRunningInFlatpak,
  resolveXdgPaths
} from '../env/runtime';

const execFileAsync = promisify(execFile);

const COMMON_USER_BIN_DIRS = [
  '.opencode/bin',
  '.local/bin',
  '.bun/bin',
  '.cargo/bin',
  '.npm-global/bin',
  'go/bin'
];

function buildAugmentedPath(basePath = process.env.PATH ?? ''): string {
  const home = homedir();
  const extras = COMMON_USER_BIN_DIRS.map((rel) => join(home, rel));
  const parts = [...basePath.split(':').filter(Boolean), ...extras, '/usr/local/bin'];
  return Array.from(new Set(parts)).join(':');
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function sanitizeBinaryName(binary: string): string {
  return binary.replace(/[^a-zA-Z0-9._/@+-]/g, '');
}

/**
 * Resolves a host binary even if it was installed after Ollama Studio started
 * (checks login shell PATH as well as common user bin dirs like ~/.opencode/bin and ~/.local/bin).
 */
export async function resolveHostBinaryPath(binary: string): Promise<string | null> {
  const clean = sanitizeBinaryName(binary.trim());
  if (!clean) return null;

  if (clean.includes('/') && !isRunningInFlatpak() && isExecutableFile(clean)) {
    return clean;
  }

  // 1. Check via login shell so newly added ~/.bashrc / ~/.profile PATH entries are picked up
  try {
    const cmd = buildHostSpawnCommand('bash', [
      '-lc',
      `export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:$HOME/go/bin:$PATH"; command -v "${clean}"`
    ]);
    const { stdout } = await execFileAsync(cmd.command, cmd.args, { timeout: 2500 });
    const found = stdout.trim().split('\n')[0]?.trim();
    if (found) return found;
  } catch {
    // Fall through to direct probes
  }

  // 2. Fallback: direct `which` with augmented PATH (native) or host `which` (Flatpak)
  try {
    const cmd = buildHostSpawnCommand('which', [clean]);
    const { stdout } = await execFileAsync(cmd.command, cmd.args, {
      timeout: 2500,
      env: isRunningInFlatpak()
        ? process.env
        : { ...process.env, PATH: buildAugmentedPath() }
    });
    const found = stdout.trim().split('\n')[0]?.trim();
    if (found) return found;
  } catch {
    // Fall through
  }

  // 3. Direct filesystem check in common user bin dirs when running natively
  if (!isRunningInFlatpak()) {
    const home = homedir();
    for (const rel of COMMON_USER_BIN_DIRS) {
      const candidate = join(home, rel, clean);
      if (isExecutableFile(candidate)) return candidate;
    }
  }

  return null;
}

export const BUILTIN_HARNESSES: HarnessDefinition[] = [
  {
    id: 'opencode',
    name: 'OpenCode',
    description:
      'Coding-first terminal AI agent harness for inspecting repositories, editing codebases, and running tests.',
    builtIn: true,
    modes: ['pty', 'structured'],
    binary: 'opencode',
    detectArgs: ['--version'],
    installHint: 'curl -fsSL https://opencode.ai/install | bash',
    argsTemplate: [],
    envTemplate: {
      OLLAMA_HOST: '{{ollamaUrl}}',
      OPENAI_BASE_URL: '{{baseUrl}}',
      OPENAI_API_KEY: '{{apiKey}}',
      OPENCODE_MODEL: '{{model}}'
    },
    supportsProjectConfigSync: true,
    projectConfigFile: 'opencode.json'
  },
  {
    id: 'hermes',
    name: 'Hermes Agent',
    description:
      'Nous Research persistent, self-improving autonomous agent harness with skills, memory, and local Ollama support.',
    builtIn: true,
    modes: ['pty'],
    binary: 'hermes',
    detectArgs: ['--version'],
    installHint: 'pip install hermes-agent   # or: ollama launch hermes',
    argsTemplate: [],
    envTemplate: {
      OLLAMA_HOST: '{{ollamaUrl}}',
      OPENAI_BASE_URL: '{{baseUrl}}',
      OPENAI_API_BASE: '{{baseUrl}}',
      OPENAI_API_KEY: '{{apiKey}}',
      HERMES_INFERENCE_PROVIDER: '{{hermesProvider}}',
      LLM_MODEL: '{{model}}',
      HERMES_MODEL: '{{model}}'
    },
    supportsProjectConfigSync: false
  },
  {
    id: 'aider',
    name: 'Aider',
    description:
      'Git-aware terminal AI pair programmer supporting local Ollama and Cloud AI models.',
    builtIn: true,
    modes: ['pty'],
    binary: 'aider',
    detectArgs: ['--version'],
    installHint: 'pipx install aider-chat',
    argsTemplate: ['--model', '{{aiderModel}}'],
    envTemplate: {
      OLLAMA_API_BASE: '{{ollamaUrl}}',
      OPENAI_API_BASE: '{{baseUrl}}',
      OPENAI_API_KEY: '{{apiKey}}'
    },
    supportsProjectConfigSync: false
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    description:
      'Agentic coding CLI supporting Anthropic Cloud API and Ollama Anthropic-compatible endpoints.',
    builtIn: true,
    modes: ['pty'],
    binary: 'claude',
    detectArgs: ['--version'],
    installHint: 'npm install -g @anthropic-ai/claude-code',
    argsTemplate: ['--model', '{{model}}'],
    envTemplate: {
      ANTHROPIC_BASE_URL: '{{anthropicBaseUrl}}',
      ANTHROPIC_API_KEY: '{{apiKey}}',
      OLLAMA_HOST: '{{ollamaUrl}}'
    },
    supportsProjectConfigSync: false
  },
  {
    id: 'shell',
    name: 'Project Shell (bash)',
    description:
      'Interactive Linux shell pre-configured with OLLAMA_HOST, OPENAI_BASE_URL, and your selected model env vars.',
    builtIn: true,
    modes: ['pty'],
    binary: 'bash',
    detectArgs: ['--version'],
    installHint: 'Pre-installed on Linux',
    argsTemplate: ['-l'],
    envTemplate: {
      OLLAMA_HOST: '{{ollamaUrl}}',
      OPENAI_BASE_URL: '{{baseUrl}}',
      OLLAMA_STUDIO_MODEL: '{{model}}',
      OLLAMA_STUDIO_PROVIDER: '{{providerName}}'
    },
    supportsProjectConfigSync: false
  }
];

export function interpolateTemplate(
  template: string,
  variables: Record<string, string>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    return variables[key] ?? '';
  });
}

export function buildTemplateVariables(ctx: HarnessLaunchContext): Record<string, string> {
  const isOllama = ctx.providerType === 'ollama-host';
  const effectiveApiKey = ctx.apiKey || (isOllama ? 'ollama' : '');
  const aiderModel = isOllama
    ? `ollama_chat/${ctx.modelId}`
    : ctx.providerType === 'anthropic'
      ? `anthropic/${ctx.modelId}`
      : ctx.providerType === 'google-gemini'
        ? `gemini/${ctx.modelId}`
        : `openai/${ctx.modelId}`;

  const anthropicBaseUrl = isOllama
    ? ctx.ollamaUrl
    : ctx.providerType === 'anthropic'
      ? ctx.baseUrl.replace(/\/v1\/?$/, '')
      : ctx.baseUrl;

  const hermesProvider =
    isOllama || ctx.providerType === 'openai-compatible'
      ? 'custom'
      : ctx.providerType === 'anthropic'
        ? 'anthropic'
        : ctx.providerType === 'openrouter'
          ? 'openrouter'
          : 'openai';

  return {
    model: ctx.modelId,
    aiderModel,
    hermesProvider,
    baseUrl: ctx.baseUrl,
    ollamaUrl: ctx.ollamaUrl,
    anthropicBaseUrl,
    apiKey: effectiveApiKey,
    projectDir: ctx.projectDir,
    providerName: ctx.providerName,
    providerId: ctx.providerId
  };
}

export function buildHarnessLaunchSpec(
  harness: HarnessDefinition,
  ctx: HarnessLaunchContext
): HarnessLaunchSpec {
  const vars = buildTemplateVariables(ctx);
  const args = harness.argsTemplate
    .map((arg) => interpolateTemplate(arg, vars))
    .filter((arg) => arg.length > 0);

  const env: Record<string, string> = {};
  for (const [key, valueTemplate] of Object.entries(harness.envTemplate)) {
    const resolved = interpolateTemplate(valueTemplate, vars);
    if (resolved.length > 0) {
      env[key] = resolved;
    }
  }

  // Always expose Ollama Studio metadata vars for scripts/custom harnesses
  env.OLLAMA_STUDIO_MODEL = ctx.modelId;
  env.OLLAMA_STUDIO_PROVIDER = ctx.providerName;

  if (ctx.modelTuning?.numCtx && ctx.modelTuning.numCtx > 0) {
    const ctxStr = String(Math.round(ctx.modelTuning.numCtx));
    env.OLLAMA_CONTEXT_LENGTH = ctxStr;
    env.OLLAMA_NUM_CTX = ctxStr;
  }

  // OpenCode reads OPENCODE_CONFIG_CONTENT ephemerally; pass --standalone so it runs a
  // private server that honors OPENCODE_CONFIG_CONTENT instead of attaching to a stale daemon.
  // (Top-level `opencode` does not accept --model; model selection is declared in OPENCODE_CONFIG_CONTENT.)
  if (harness.id === 'opencode' && ctx.modelId.trim()) {
    if (args.length === 0) {
      args.push('--standalone');
    }
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(buildOpenCodeConfigObject(ctx, null));
  }

  // Hermes Agent requires explicit `chat --provider <provider> --model <model>` flags
  // alongside HERMES_INFERENCE_PROVIDER + OPENAI_BASE_URL to target local Ollama models.
  if (harness.id === 'hermes' && ctx.modelId.trim() && args.length === 0) {
    args.push('chat', '--provider', vars.hermesProvider, '--model', ctx.modelId);
  }

  if (ctx.providerType === 'anthropic' && ctx.apiKey) {
    env.ANTHROPIC_API_KEY = ctx.apiKey;
  } else if (ctx.providerType === 'google-gemini' && ctx.apiKey) {
    env.GEMINI_API_KEY = ctx.apiKey;
  }

  if (ctx.extraEnv) {
    for (const [k, v] of Object.entries(ctx.extraEnv)) {
      if (k.trim()) env[k.trim()] = v;
    }
  }

  return {
    command: harness.binary,
    args,
    env,
    cwd: ctx.projectDir
  };
}

export function maskLaunchEnv(env: Record<string, string>): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    const sensitive = /(KEY|TOKEN|SECRET|PASSWORD)/i.test(key);
    if (sensitive && value !== 'ollama' && value.length > 6) {
      masked[key] = `${value.slice(0, 4)}••••${value.slice(-3)}`;
    } else {
      masked[key] = value;
    }
  }
  return masked;
}

export function buildOpenCodeConfigObject(
  ctx: HarnessLaunchContext,
  existingRaw: string | null
): Record<string, unknown> {
  let baseObj: Record<string, unknown> = {
    $schema: 'https://opencode.ai/config.json'
  };
  if (existingRaw) {
    try {
      const parsed = JSON.parse(existingRaw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        baseObj = parsed as Record<string, unknown>;
      }
    } catch {
      // Keep clean default if existing JSON is malformed
    }
  }

  const isOllama = ctx.providerType === 'ollama-host';
  const providerKey = isOllama ? 'ollama' : ctx.providerId;
  const existingProviders =
    (baseObj.provider as Record<string, unknown> | undefined) ?? {};
  const existingProviderEntry =
    (existingProviders[providerKey] as Record<string, unknown> | undefined) ?? {};
  const existingProviderModels =
    (existingProviderEntry.models as Record<string, unknown> | undefined) ?? {};

  const contextLimit = ctx.modelTuning?.numCtx ?? 32768;
  const outputLimit = Math.min(16384, Math.max(4096, Math.round(contextLimit / 4)));

  return {
    ...baseObj,
    model: `${providerKey}/${ctx.modelId}`,
    provider: {
      ...existingProviders,
      [providerKey]: {
        ...existingProviderEntry,
        npm: '@ai-sdk/openai-compatible',
        name: ctx.providerName,
        options: {
          ...((existingProviderEntry.options as Record<string, unknown> | undefined) ?? {}),
          baseURL: ctx.baseUrl
        },
        models: {
          ...existingProviderModels,
          [ctx.modelId]: {
            name: ctx.modelId,
            limit: {
              context: contextLimit,
              output: outputLimit
            }
          }
        }
      }
    }
  };
}

export function buildOpenCodeConfigContent(
  ctx: HarnessLaunchContext,
  existingRaw: string | null
): string {
  return `${JSON.stringify(buildOpenCodeConfigObject(ctx, null === existingRaw ? null : existingRaw), null, 2)}\n`;
}

export class HarnessRegistry {
  private readonly configDir: string;
  private readonly customPath: string;

  constructor(configDir?: string) {
    this.configDir = configDir ?? resolveXdgPaths().configDir;
    this.customPath = join(this.configDir, 'harnesses.json');
  }

  private readCustom(): HarnessDefinition[] {
    if (!existsSync(this.customPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.customPath, 'utf-8')) as unknown;
      if (!Array.isArray(parsed)) return [];
      return (parsed as HarnessDefinition[]).map((item) => ({ ...item, builtIn: false }));
    } catch {
      return [];
    }
  }

  private writeCustom(items: HarnessDefinition[]): void {
    mkdirSync(this.configDir, { recursive: true });
    writeFileSync(this.customPath, JSON.stringify(items, null, 2), 'utf-8');
  }

  listHarnesses(): HarnessDefinition[] {
    return [...BUILTIN_HARNESSES, ...this.readCustom()];
  }

  getHarness(harnessId: string): HarnessDefinition | null {
    return this.listHarnesses().find((h) => h.id === harnessId) ?? null;
  }

  saveCustomHarness(input: SaveCustomHarnessInput): HarnessDefinition {
    const customs = this.readCustom();
    const id = input.id?.trim() || `custom-${randomUUID().slice(0, 8)}`;

    if (BUILTIN_HARNESSES.some((b) => b.id === id)) {
      throw new Error('Cannot overwrite a built-in harness adapter.');
    }

    const saved: HarnessDefinition = {
      id,
      name: input.name.trim() || 'Custom Harness',
      description: input.description?.trim() || 'User-defined CLI agent harness',
      builtIn: false,
      modes: ['pty'],
      binary: input.binary.trim(),
      detectArgs: input.detectArgs && input.detectArgs.length > 0 ? input.detectArgs : ['--version'],
      installHint: input.installHint?.trim() || `Ensure "${input.binary.trim()}" is on your host PATH.`,
      argsTemplate: input.argsTemplate ?? [],
      envTemplate: input.envTemplate ?? {
        OLLAMA_HOST: '{{ollamaUrl}}',
        OPENAI_BASE_URL: '{{baseUrl}}',
        OPENAI_API_KEY: '{{apiKey}}'
      },
      supportsProjectConfigSync: false
    };

    const idx = customs.findIndex((c) => c.id === id);
    if (idx >= 0) {
      customs[idx] = saved;
    } else {
      customs.push(saved);
    }

    this.writeCustom(customs);
    return saved;
  }

  deleteCustomHarness(harnessId: string): void {
    if (BUILTIN_HARNESSES.some((b) => b.id === harnessId)) {
      throw new Error('Built-in harnesses cannot be deleted.');
    }
    const remaining = this.readCustom().filter((c) => c.id !== harnessId);
    this.writeCustom(remaining);
  }

  buildPreview(harnessId: string, ctx: HarnessLaunchContext): HarnessLaunchPreview {
    const harness = this.getHarness(harnessId);
    if (!harness) throw new Error(`Unknown harness "${harnessId}"`);
    const spec = buildHarnessLaunchSpec(harness, ctx);
    return {
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      maskedEnv: maskLaunchEnv(spec.env)
    };
  }

  previewProjectConfigSync(
    harnessId: string,
    ctx: HarnessLaunchContext
  ): ProjectConfigPreview {
    const harness = this.getHarness(harnessId);
    if (!harness) throw new Error(`Unknown harness "${harnessId}"`);
    if (!harness.supportsProjectConfigSync || !harness.projectConfigFile) {
      throw new Error(
        `"${harness.name}" uses ephemeral environment injection and does not define a project config file.`
      );
    }

    const relativePath = harness.projectConfigFile;
    const filePath = join(ctx.projectDir, relativePath);
    const exists = existsSync(filePath);
    const currentContent = exists ? readFileSync(filePath, 'utf-8') : null;
    const nextContent = buildOpenCodeConfigContent(ctx, currentContent);

    return {
      harnessId: harness.id,
      filePath,
      relativePath,
      exists,
      currentContent,
      nextContent
    };
  }

  applyProjectConfigSync(
    harnessId: string,
    ctx: HarnessLaunchContext
  ): { filePath: string } {
    const preview = this.previewProjectConfigSync(harnessId, ctx);
    writeFileSync(preview.filePath, preview.nextContent, 'utf-8');
    return { filePath: preview.filePath };
  }

  async detectHealth(harnessIds?: string[]): Promise<HarnessHealthInfo[]> {
    const all = this.listHarnesses();
    const targets = harnessIds?.length
      ? all.filter((h) => harnessIds.includes(h.id))
      : all;

    return Promise.all(
      targets.map(async (harness): Promise<HarnessHealthInfo> => {
        try {
          const binaryPath = await resolveHostBinaryPath(harness.binary);
          if (!binaryPath) {
            return { harnessId: harness.id, installed: false, binaryPath: null, version: null };
          }

          let version: string | null = null;
          if (harness.detectArgs.length > 0) {
            try {
              const verCmd = buildHostSpawnCommand(binaryPath, harness.detectArgs);
              const verOut = await execFileAsync(verCmd.command, verCmd.args, {
                timeout: 3000
              });
              const firstLine = (verOut.stdout || verOut.stderr)
                .trim()
                .split('\n')[0]
                ?.trim();
              version = firstLine ? firstLine.slice(0, 64) : null;
            } catch {
              version = null;
            }
          }

          return {
            harnessId: harness.id,
            installed: true,
            binaryPath,
            version
          };
        } catch {
          return {
            harnessId: harness.id,
            installed: false,
            binaryPath: null,
            version: null
          };
        }
      })
    );
  }
}
