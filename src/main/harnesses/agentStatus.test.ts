import { describe, expect, it } from 'vitest';
import {
  classifyQuietAgentStatus,
  hasStandaloneBell,
  stripAnsiCodes
} from './agentStatus';

describe('agentStatus classifier', () => {
  it('strips ANSI CSI and OSC sequences cleanly', () => {
    const raw = '\x1b]0;OpenCode\x07\x1b[32mAllow tool execution? [y/N]\x1b[0m';
    expect(hasStandaloneBell(raw)).toBe(false);
    expect(stripAnsiCodes(raw)).toBe('Allow tool execution? [y/N]');
  });

  it('detects standalone terminal bell alerts', () => {
    expect(hasStandaloneBell('Done!\x07')).toBe(true);
    expect(classifyQuietAgentStatus('Done!', true)).toEqual({
      status: 'needs-attention',
      reason: 'Terminal bell alert'
    });
  });

  it('classifies permission and confirmation prompts as needs-attention', () => {
    expect(
      classifyQuietAgentStatus('\x1b[33mRun shell command `rm -rf build`? [y/N]\x1b[0m', false)
    ).toMatchObject({ status: 'needs-attention' });

    expect(
      classifyQuietAgentStatus('Permission required: Allow once / Deny', false)
    ).toMatchObject({ status: 'needs-attention' });
  });

  it('classifies normal quiet prompts as idle', () => {
    expect(classifyQuietAgentStatus('alice@arch:~/repo$ ', false)).toEqual({
      status: 'idle',
      reason: 'Ready'
    });
  });
});
