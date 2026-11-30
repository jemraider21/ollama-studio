import { describe, expect, it } from 'vitest';
import { parseGitHubOllamaReleases } from './runtimeManager';

const SAMPLE_RELEASES = [
  {
    tag_name: 'v0.6.8',
    name: 'v0.6.8',
    published_at: '2026-11-20T00:00:00Z',
    prerelease: false,
    draft: false,
    assets: [
      {
        name: 'ollama-linux-amd64.tgz',
        size: 1_100_000_000,
        browser_download_url: 'https://github.com/ollama/ollama/releases/download/v0.6.8/ollama-linux-amd64.tgz'
      },
      {
        name: 'ollama-linux-amd64.tar.zst',
        size: 950_000_000,
        browser_download_url: 'https://github.com/ollama/ollama/releases/download/v0.6.8/ollama-linux-amd64.tar.zst'
      },
      {
        name: 'ollama-linux-amd64-rocm.tar.zst',
        size: 1_500_000_000,
        browser_download_url: 'https://github.com/ollama/ollama/releases/download/v0.6.8/ollama-linux-amd64-rocm.tar.zst'
      },
      {
        name: 'ollama-linux-arm64.tar.zst',
        size: 800_000_000,
        browser_download_url: 'https://github.com/ollama/ollama/releases/download/v0.6.8/ollama-linux-arm64.tar.zst'
      },
      {
        name: 'ollama-darwin.tgz',
        size: 600_000_000,
        browser_download_url: 'https://github.com/ollama/ollama/releases/download/v0.6.8/ollama-darwin.tgz'
      }
    ]
  },
  {
    tag_name: 'v0.7.0-rc1',
    name: 'v0.7.0-rc1',
    published_at: '2026-11-28T00:00:00Z',
    prerelease: true,
    draft: false,
    assets: [
      {
        name: 'ollama-linux-amd64.tar.zst',
        size: 980_000_000,
        browser_download_url: 'https://github.com/ollama/ollama/releases/download/v0.7.0-rc1/ollama-linux-amd64.tar.zst'
      }
    ]
  }
];

describe('OllamaRuntimeManager GitHub release parser', () => {
  it('filters Linux amd64 assets, prefers .tar.zst over .tgz, and excludes prereleases by default', () => {
    const parsed = parseGitHubOllamaReleases(SAMPLE_RELEASES, {
      hostArch: 'amd64',
      includePrereleases: false
    });
    expect(parsed).toHaveLength(2);
    expect(parsed[1].baseArchive).toEqual({
      assetName: parsed[0].assetName,
      downloadUrl: parsed[0].downloadUrl,
      sizeBytes: parsed[0].sizeBytes
    });
    expect(parsed[0].baseArchive).toBeUndefined();
    expect(parsed.map((r) => [r.id, r.assetName])).toEqual([
      ['v0.6.8-standard', 'ollama-linux-amd64.tar.zst'],
      ['v0.6.8-rocm', 'ollama-linux-amd64-rocm.tar.zst']
    ]);
  });

  it('includes prereleases and supports arm64 hosts when requested', () => {
    const amdPre = parseGitHubOllamaReleases(SAMPLE_RELEASES, {
      hostArch: 'amd64',
      includePrereleases: true
    });
    expect(amdPre.some((r) => r.tagName === 'v0.7.0-rc1' && r.prerelease)).toBe(true);

    const arm = parseGitHubOllamaReleases(SAMPLE_RELEASES, {
      hostArch: 'arm64',
      includePrereleases: false
    });
    expect(arm).toHaveLength(1);
    expect(arm[0].flavor).toBe('arm64');
  });
});
