import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { randomUUID } from 'crypto';
import type {
  AgentActivityStatus,
  HarnessLaunchSpec,
  PtySessionInfo,
  PtyStreamEvent
} from '@shared/types/harnesses';
import { buildHostSpawnCommand, isRunningInFlatpak } from '../env/runtime';
import { classifyQuietAgentStatus, hasStandaloneBell } from './agentStatus';

type PtyListener = (event: PtyStreamEvent) => void;

/**
 * Self-contained Python 3 kernel PTY bridge.
 * Allocates a real Linux PTY (works natively and inside Flatpak via `flatpak-spawn --host`),
 * streams raw terminal bytes to stdout, and accepts JSON-line frames on stdin:
 *   {"t":"d","b":"<base64>"} -> write bytes to PTY master
 *   {"t":"r","c":120,"r":36} -> TIOCSWINSZ resize + SIGWINCH
 */
const PYTHON_PTY_BRIDGE = `
import base64, fcntl, json, os, pty, select, signal, struct, sys, termios, time

cols = int(sys.argv[1])
rows = int(sys.argv[2])
cmd = sys.argv[3:]

pid, master_fd = pty.fork()
if pid == 0:
    os.environ.setdefault("TERM", "xterm-256color")
    os.environ.setdefault("COLORTERM", "truecolor")
    try:
        os.execvp(cmd[0], cmd)
    except Exception as exc:
        sys.stderr.write(f"\\r\\n[Ollama Studio] Failed to launch '{cmd[0]}': {exc}\\r\\n")
        sys.stderr.flush()
        os._exit(127)

def set_size(c, r):
    try:
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
    except OSError:
        pass

set_size(cols, rows)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
in_buf = b""
closing = False

def handle_signal(_signum, _frame):
    global closing
    closing = True

signal.signal(signal.SIGTERM, handle_signal)
signal.signal(signal.SIGINT, handle_signal)

while not closing:
    watch = [master_fd, stdin_fd]
    try:
        ready, _, _ = select.select(watch, [], [], 0.1)
    except InterruptedError:
        continue

    if master_fd in ready:
        try:
            data = os.read(master_fd, 16384)
        except OSError:
            data = b""
        if not data:
            break
        os.write(stdout_fd, data)

    if stdin_fd in ready:
        try:
            chunk = os.read(stdin_fd, 16384)
        except OSError:
            chunk = b""
        if not chunk:
            closing = True
        else:
            in_buf += chunk
            while b"\\n" in in_buf:
                line, in_buf = in_buf.split(b"\\n", 1)
                if not line.strip():
                    continue
                try:
                    msg = json.loads(line.decode("utf-8"))
                    t = msg.get("t")
                    if t == "d":
                        raw = base64.b64decode(msg["b"])
                        os.write(master_fd, raw)
                    elif t == "r":
                        set_size(int(msg["c"]), int(msg["r"]))
                        try:
                            os.killpg(os.getpgid(pid), signal.SIGWINCH)
                        except OSError:
                            pass
                except Exception:
                    pass

os.close(master_fd)
if closing:
    # Closing the terminal hangs up the foreground job. Also notify the shell,
    # which may be in a separate process group while a command is running.
    try:
        os.kill(pid, signal.SIGHUP)
    except ProcessLookupError:
        pass
    for _ in range(20):
        child, status = os.waitpid(pid, os.WNOHANG)
        if child:
            sys.exit(os.waitstatus_to_exitcode(status))
        time.sleep(0.05)
    os.kill(pid, signal.SIGKILL)
_, status = os.waitpid(pid, 0)
exit_code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
sys.exit(exit_code)
`.trim();

interface LivePtyRecord {
  info: PtySessionInfo;
  proc: ChildProcessWithoutNullStreams;
  lastOutputAt: number;
  recentTail: string;
  sawBell: boolean;
}

const QUIET_THRESHOLD_MS = 2200;
const STATUS_POLL_INTERVAL_MS = 1000;

export class PtySessionManager {
  private readonly sessions = new Map<string, LivePtyRecord>();
  private readonly listeners = new Set<PtyListener>();
  private statusTimer: NodeJS.Timeout | null = null;

  subscribe(listener: PtyListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listSessions(): PtySessionInfo[] {
    return Array.from(this.sessions.values()).map((rec) => rec.info);
  }

  private ensureStatusTimer(): void {
    if (this.statusTimer) return;
    this.statusTimer = setInterval(() => {
      const now = Date.now();
      let hasRunning = false;

      for (const rec of this.sessions.values()) {
        if (rec.info.status !== 'running') continue;
        hasRunning = true;

        if (now - rec.lastOutputAt >= QUIET_THRESHOLD_MS) {
          const classified = classifyQuietAgentStatus(rec.recentTail, rec.sawBell);
          this.updateActivityStatus(rec, classified.status, classified.reason);
        }
      }

      if (!hasRunning && this.statusTimer) {
        clearInterval(this.statusTimer);
        this.statusTimer = null;
      }
    }, STATUS_POLL_INTERVAL_MS);
    this.statusTimer.unref();
  }

  private updateActivityStatus(
    rec: LivePtyRecord,
    nextStatus: AgentActivityStatus,
    reason?: string
  ): void {
    if (rec.info.activityStatus === nextStatus && rec.info.statusReason === reason) {
      return;
    }
    rec.info = {
      ...rec.info,
      activityStatus: nextStatus,
      statusReason: reason
    };
    this.emit({
      sessionId: rec.info.sessionId,
      type: 'status',
      activityStatus: nextStatus,
      statusReason: reason
    });
  }

  launch(input: {
    projectId: string;
    harnessId: string;
    harnessName: string;
    modelId: string;
    providerName: string;
    spec: HarnessLaunchSpec;
    cols?: number;
    rows?: number;
  }): PtySessionInfo {
    const sessionId = randomUUID();
    const cols = Math.max(20, input.cols ?? 100);
    const rows = Math.max(8, input.rows ?? 30);

    const pythonArgs = [
      '-u',
      '-c',
      PYTHON_PTY_BRIDGE,
      String(cols),
      String(rows),
      input.spec.command,
      ...input.spec.args
    ];

    const hostCmd = buildHostSpawnCommand('python3', pythonArgs, {
      cwd: input.spec.cwd,
      env: {
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        ...input.spec.env
      }
    });

    const spawnEnv = isRunningInFlatpak()
      ? process.env
      : {
          ...process.env,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          ...input.spec.env
        };

    const proc = spawn(hostCmd.command, hostCmd.args, {
      cwd: isRunningInFlatpak() ? undefined : input.spec.cwd,
      env: spawnEnv,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const info: PtySessionInfo = {
      sessionId,
      projectId: input.projectId,
      harnessId: input.harnessId,
      harnessName: input.harnessName,
      modelId: input.modelId,
      providerName: input.providerName,
      command: [input.spec.command, ...input.spec.args].join(' '),
      cwd: input.spec.cwd,
      status: 'running',
      activityStatus: 'working',
      statusReason: 'Starting...',
      exitCode: null,
      startedAt: new Date().toISOString()
    };

    const record: LivePtyRecord = {
      info,
      proc,
      lastOutputAt: Date.now(),
      recentTail: '',
      sawBell: false
    };
    this.sessions.set(sessionId, record);
    this.ensureStatusTimer();

    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString('utf-8');
      const rec = this.sessions.get(sessionId);
      if (rec && rec.info.status === 'running') {
        rec.lastOutputAt = Date.now();
        rec.recentTail = (rec.recentTail + text).slice(-1400);
        if (hasStandaloneBell(text)) {
          rec.sawBell = true;
          this.updateActivityStatus(rec, 'needs-attention', 'Terminal bell alert');
        } else {
          this.updateActivityStatus(rec, 'working', 'Active output');
        }
      }
      this.emit({
        sessionId,
        type: 'data',
        data: text
      });
    };

    proc.stdout.on('data', handleChunk);
    proc.stderr.on('data', handleChunk);

    proc.on('error', (err) => {
      const rec = this.sessions.get(sessionId);
      if (rec) {
        rec.info = {
          ...rec.info,
          status: 'exited',
          activityStatus: 'exited',
          statusReason: err.message,
          exitCode: 1
        };
      }
      this.emit({
        sessionId,
        type: 'error',
        error: err.message
      });
    });

    proc.on('close', (code) => {
      const rec = this.sessions.get(sessionId);
      if (rec) {
        rec.info = {
          ...rec.info,
          status: 'exited',
          activityStatus: 'exited',
          statusReason: code === 0 ? 'Completed' : `Exited with code ${code ?? 1}`,
          exitCode: code ?? 0
        };
      }
      this.emit({
        sessionId,
        type: 'exit',
        exitCode: code ?? 0
      });
    });

    return info;
  }

  writeInput(sessionId: string, data: string): void {
    const rec = this.sessions.get(sessionId);
    if (!rec || rec.info.status !== 'running' || rec.proc.stdin.destroyed) return;
    // User responded — clear pending attention cues
    rec.sawBell = false;
    if (data.includes('\r') || data.includes('\n')) {
      rec.recentTail = '';
      rec.lastOutputAt = Date.now();
      this.updateActivityStatus(rec, 'working', 'Processing input');
    } else if (rec.info.activityStatus === 'needs-attention') {
      this.updateActivityStatus(rec, 'idle', 'Typing');
    }
    const frame = JSON.stringify({
      t: 'd',
      b: Buffer.from(data, 'utf-8').toString('base64')
    });
    rec.proc.stdin.write(`${frame}\n`);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const rec = this.sessions.get(sessionId);
    if (!rec || rec.info.status !== 'running' || rec.proc.stdin.destroyed) return;
    const frame = JSON.stringify({
      t: 'r',
      c: Math.max(20, Math.round(cols)),
      r: Math.max(8, Math.round(rows))
    });
    rec.proc.stdin.write(`${frame}\n`);
  }

  killSession(sessionId: string): void {
    const rec = this.sessions.get(sessionId);
    if (!rec) return;
    if (rec.info.status === 'running') {
      try {
        rec.proc.stdin.end();
        rec.proc.kill('SIGTERM');
      } catch {
        // Ignore already-dead process
      }
    }
    this.sessions.delete(sessionId);
  }

  killAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.killSession(sessionId);
    }
    if (this.statusTimer) {
      clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
  }

  private emit(event: PtyStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
