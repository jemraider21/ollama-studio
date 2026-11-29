import { useCallback, useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { ClipboardPaste, Copy, Eraser } from 'lucide-react';
import { useAppStore } from '@renderer/store/useAppStore';
import { getPtyBufferSnapshot, subscribePtyBuffer } from './ptyBuffer';

interface TerminalPaneProps {
  sessionId: string;
  visible: boolean;
  onFocusPane?: () => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  hasSelection: boolean;
}

const DARK_THEME = {
  background: '#090b10',
  foreground: '#e6ebf5',
  cursor: '#4f8cff',
  selectionBackground: 'rgba(79, 140, 255, 0.3)',
  black: '#11151e',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#facc15',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#e6ebf5'
};

const LIGHT_THEME = {
  background: '#ffffff',
  foreground: '#121826',
  cursor: '#2563eb',
  selectionBackground: 'rgba(37, 99, 235, 0.22)',
  black: '#1f2937',
  red: '#dc2626',
  green: '#16a34a',
  yellow: '#ca8a04',
  blue: '#2563eb',
  magenta: '#9333ea',
  cyan: '#0891b2',
  white: '#f4f6fa'
};

async function readNativeClipboard(): Promise<string> {
  try {
    return await window.ollamaStudio.readClipboardText();
  } catch {
    return navigator.clipboard.readText().catch(() => '');
  }
}

async function writeNativeClipboard(text: string): Promise<void> {
  try {
    await window.ollamaStudio.writeClipboardText(text);
  } catch {
    await navigator.clipboard.writeText(text).catch(() => {});
  }
}

export function TerminalPane({ sessionId, visible, onFocusPane }: TerminalPaneProps) {
  const theme = useAppStore((s) => s.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const pasteIntoTerminal = useCallback(async () => {
    const text = await readNativeClipboard();
    if (!text) return;
    if (termRef.current) {
      termRef.current.paste(text);
      termRef.current.focus();
    } else {
      void window.ollamaStudio.writePtyInput(sessionId, text);
    }
  }, [sessionId]);

  const copySelectionFromTerminal = useCallback(async () => {
    const term = termRef.current;
    if (!term) return;
    const selection = term.getSelection();
    if (selection) {
      await writeNativeClipboard(selection);
      term.clearSelection();
    }
    term.focus();
  }, []);

  const copyAllVisibleOutput = useCallback(async () => {
    const term = termRef.current;
    if (!term) return;
    term.selectAll();
    const all = term.getSelection();
    term.clearSelection();
    if (all) {
      await writeNativeClipboard(all);
    }
    term.focus();
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    window.addEventListener('mousedown', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('mousedown', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [contextMenu]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, monospace",
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: theme === 'dark' ? DARK_THEME : LIGHT_THEME
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);

    // Replay any buffered output collected before this component mounted
    const snapshot = getPtyBufferSnapshot(sessionId);
    if (snapshot) {
      terminal.write(snapshot);
    }

    const fitAndSync = () => {
      if (!container.offsetWidth || !container.offsetHeight) return;
      try {
        fitAddon.fit();
        void window.ollamaStudio.resizePty(sessionId, terminal.cols, terminal.rows);
      } catch {
        // Ignore fit error while hidden
      }
    };

    fitAndSync();

    // Support Ctrl+Shift+C/V, Ctrl+C (when text selected), Ctrl+V, Ctrl+Insert, Shift+Insert
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      const key = event.key.toLowerCase();

      // Copy: Ctrl+Shift+C or Ctrl+Insert or Ctrl+C when selection is non-empty
      if (
        (event.ctrlKey && event.shiftKey && key === 'c') ||
        (event.ctrlKey && event.key === 'Insert') ||
        (event.ctrlKey && !event.shiftKey && !event.altKey && key === 'c' && terminal.hasSelection())
      ) {
        const selection = terminal.getSelection();
        if (selection) {
          void writeNativeClipboard(selection);
          terminal.clearSelection();
        }
        return false;
      }

      // Paste: Ctrl+Shift+V, Ctrl+V, or Shift+Insert (uses terminal.paste for bracketed paste safety)
      if (
        (event.ctrlKey && event.shiftKey && key === 'v') ||
        (event.ctrlKey && !event.shiftKey && !event.altKey && key === 'v') ||
        (event.shiftKey && event.key === 'Insert')
      ) {
        void readNativeClipboard().then((text) => {
          if (text) terminal.paste(text);
        });
        return false;
      }

      return true;
    });

    const onDataDisposable = terminal.onData((data) => {
      void window.ollamaStudio.writePtyInput(sessionId, data);
    });

    const unsubBuffer = subscribePtyBuffer(sessionId, (chunk) => {
      terminal.write(chunk);
    });

    const observer = new ResizeObserver(() => {
      fitAndSync();
    });
    observer.observe(container);

    termRef.current = terminal;
    fitRef.current = fitAddon;

    return () => {
      observer.disconnect();
      unsubBuffer();
      onDataDisposable.dispose();
      terminal.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [sessionId]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme === 'dark' ? DARK_THEME : LIGHT_THEME;
    }
  }, [theme]);

  useEffect(() => {
    if (visible && fitRef.current && termRef.current) {
      const raf = requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
          if (termRef.current) {
            void window.ollamaStudio.resizePty(
              sessionId,
              termRef.current.cols,
              termRef.current.rows
            );
            termRef.current.focus();
          }
        } catch {
          // Ignore layout race
        }
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [sessionId, visible]);

  return (
    <div
      className={visible ? 'relative h-full w-full' : 'hidden h-full w-full'}
      onMouseDown={(e) => {
        onFocusPane?.();
        // Standard Linux middle-click paste
        if (e.button === 1) {
          e.preventDefault();
          void pasteIntoTerminal();
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onFocusPane?.();
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          hasSelection: Boolean(termRef.current?.hasSelection())
        });
      }}
    >
      <div ref={hostRef} className="h-full w-full p-1.5" />

      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] p-1 text-xs shadow-2xl"
        >
          <button
            type="button"
            disabled={!contextMenu.hasSelection}
            onClick={() => {
              setContextMenu(null);
              void copySelectionFromTerminal();
            }}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <span className="inline-flex items-center gap-1.5">
              <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              Copy Selection
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Shift+C</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              void pasteIntoTerminal();
            }}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <span className="inline-flex items-center gap-1.5">
              <ClipboardPaste className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              Paste
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Shift+V</span>
          </button>
          <div className="my-1 border-t border-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              void copyAllVisibleOutput();
            }}
            className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            Copy All Output
          </button>
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              termRef.current?.clear();
              termRef.current?.focus();
            }}
            className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Eraser className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            Clear Screen
          </button>
        </div>
      )}
    </div>
  );
}
