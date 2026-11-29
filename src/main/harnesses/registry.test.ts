import { describe, expect, it } from 'vitest';
import type { HarnessLaunchContext } from '@shared/types/harnesses';
import {
  BUILTIN_HARNESSES,
  buildHarnessLaunchSpec,
  buildOpenCodeConfigContent,
  interpolateTemplate,
  maskLaunchEnv
} from './registry';

const BASE_CTX: HarnessLaunchContext = {
  projectId: 'proj-1',
  projectDir: '/home/alice/repo',
  harnessId: 'opencode',
  providerId: 'ollama-host:local-default',
  providerName: 'Local Ollama',
  providerType: 'ollama-host',
  baseUrl: 'http://127.0.0.1:11434/v1',
  ollamaUrl: 'http://127.0.0.1:11434',
  modelId: 'qwen2.5-coder:14b',
  apiKey: null,
  configMode: 'ephemeral'
};

describe('HarnessRegistry & adapters', () => {
  it('interpolates template placeholders cleanly', () => {
    expect(
      interpolateTemplate('--model {{model}} --url {{baseUrl}}', {
        model: 'qwen3:8b',
        baseUrl: 'http://127.0.0.1:11434/v1'
      })
    ).toBe('--model qwen3:8b --url http://127.0.0.1:11434/v1');
  });

  it('builds ephemeral launch specs for OpenCode, Hermes, and Aider with Ollama', () => {
    const opencode = BUILTIN_HARNESSES.find((h) => h.id === 'opencode')!;
    const spec = buildHarnessLaunchSpec(opencode, {
      ...BASE_CTX,
      modelTuning: { numCtx: 65536, keepAlive: '15m' }
    });
    expect(spec.command).toBe('opencode');
    expect(spec.args).toEqual(['--standalone']);
    expect(spec.cwd).toBe('/home/alice/repo');
    expect(spec.env.OLLAMA_HOST).toBe('http://127.0.0.1:11434');
    expect(spec.env.OPENAI_BASE_URL).toBe('http://127.0.0.1:11434/v1');
    expect(spec.env.OPENAI_API_KEY).toBe('ollama');
    expect(spec.env.OPENCODE_MODEL).toBe('qwen2.5-coder:14b');
    expect(spec.env.OLLAMA_CONTEXT_LENGTH).toBe('65536');
    const inlineCfg = JSON.parse(spec.env.OPENCODE_CONFIG_CONTENT) as {
      model: string;
      provider: {
        ollama: {
          models: Record<string, { limit: { context: number; output: number } }>;
        };
      };
    };
    expect(inlineCfg.model).toBe('ollama/qwen2.5-coder:14b');
    expect(inlineCfg.provider.ollama.models['qwen2.5-coder:14b'].limit.context).toBe(65536);

    const hermes = BUILTIN_HARNESSES.find((h) => h.id === 'hermes')!;
    const hermesSpec = buildHarnessLaunchSpec(hermes, BASE_CTX);
    expect(hermesSpec.args).toEqual(['chat', '--provider', 'custom', '--model', 'qwen2.5-coder:14b']);
    expect(hermesSpec.env.HERMES_INFERENCE_PROVIDER).toBe('custom');
    expect(hermesSpec.env.OPENAI_BASE_URL).toBe('http://127.0.0.1:11434/v1');
    expect(hermesSpec.env.LLM_MODEL).toBe('qwen2.5-coder:14b');

    const aider = BUILTIN_HARNESSES.find((h) => h.id === 'aider')!;
    const aiderSpec = buildHarnessLaunchSpec(aider, BASE_CTX);
    expect(aiderSpec.args).toEqual(['--model', 'ollama_chat/qwen2.5-coder:14b']);
  });

  it('masks sensitive API keys in launch previews while keeping non-secret values', () => {
    const masked = maskLaunchEnv({
      OLLAMA_HOST: 'http://127.0.0.1:11434',
      OPENAI_API_KEY: 'sk-proj-1234567890abcdef',
      LOCAL_KEY: 'ollama'
    });
    expect(masked.OLLAMA_HOST).toBe('http://127.0.0.1:11434');
    expect(masked.OPENAI_API_KEY).toBe('sk-p••••def');
    expect(masked.LOCAL_KEY).toBe('ollama');
  });

  it('generates and merges opencode.json project config cleanly', () => {
    const existing = JSON.stringify({ theme: 'dark', provider: { other: { name: 'Other' } } });
    const generated = buildOpenCodeConfigContent(BASE_CTX, existing);
    const parsed = JSON.parse(generated) as {
      theme: string;
      model: string;
      provider: Record<string, { options?: { baseURL?: string } }>;
    };

    expect(parsed.theme).toBe('dark');
    expect(parsed.model).toBe('ollama/qwen2.5-coder:14b');
    expect(parsed.provider.other).toBeDefined();
    expect(parsed.provider.ollama.options?.baseURL).toBe('http://127.0.0.1:11434/v1');
  });
});
