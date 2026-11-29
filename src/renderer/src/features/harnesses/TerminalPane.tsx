import { useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useAppStore } from '@renderer/store/useAppStore';
import { getPtyBufferSnapshot, subscribePtyBuffer } from './ptyBuffer';

interface TerminalPaneProps {
  sessionId: string;
  visible: boolean;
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

export function TerminalPane({ sessionId, visible }: TerminalPaneProps) {
  const theme = useAppStore((s) => s.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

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

    // Support standard Linux terminal Ctrl+Shift+C / Ctrl+Shift+V copy/paste
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'c') {
        const selection = terminal.getSelection();
        if (selection) void navigator.clipboard.writeText(selection);
        return false;
      }
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'v') {
        void navigator.clipboard.readText().then((text) => {
          if (text) void window.ollamaStudio.writePtyInput(sessionId, text);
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
      ref={hostRef}
      className={visible ? 'h-full w-full p-1.5' : 'hidden h-full w-full'}
    />
  );
}
