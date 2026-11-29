import type { AgentActivityStatus } from '@shared/types/harnesses';

// Strip OSC sequences (ESC ] ... BEL/ST) before checking standalone BEL, then strip CSI/ANSI codes
const OSC_REGEX = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ANSI_REGEX = /\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

export function hasStandaloneBell(rawChunk: string): boolean {
  const withoutOsc = rawChunk.replace(OSC_REGEX, '');
  return withoutOsc.includes('\x07');
}

export function stripAnsiCodes(raw: string): string {
  return raw
    .replace(OSC_REGEX, '')
    .replace(ANSI_REGEX, '')
    .replace(/\r/g, '\n');
}

const ATTENTION_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  { regex: /\[[yY]\/[nN]\]|\([yY]\/[nN]\)/, reason: 'Waiting for yes/no confirmation' },
  {
    regex: /\b(?:allow|approve|permission|confirm|accept|reject|deny)\b[^.\n]{0,40}\?/i,
    reason: 'Waiting for tool approval'
  },
  {
    regex: /\b(?:allow once|allow always|approve tool|run command|apply patch|permission required)\b/i,
    reason: 'Waiting for permission'
  },
  {
    regex: /\b(?:press enter|press any key|continue\?|proceed\?|password:|passphrase)\b/i,
    reason: 'Waiting for user input'
  },
  {
    regex: /\b(?:select an option|choose an option|which option)\b/i,
    reason: 'Waiting for selection'
  }
];

export function classifyQuietAgentStatus(
  recentRawOutput: string,
  sawBell: boolean
): { status: Exclude<AgentActivityStatus, 'working' | 'exited'>; reason?: string } {
  if (sawBell) {
    return { status: 'needs-attention', reason: 'Terminal bell alert' };
  }

  const clean = stripAnsiCodes(recentRawOutput);
  const recentLines = clean
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(-8)
    .join('\n');

  for (const rule of ATTENTION_PATTERNS) {
    if (rule.regex.test(recentLines)) {
      return { status: 'needs-attention', reason: rule.reason };
    }
  }

  return { status: 'idle', reason: 'Ready' };
}
