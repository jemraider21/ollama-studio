import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Globe,
  HardDrive,
  GitBranch,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  XCircle
} from 'lucide-react';
import type {
  McpApprovalPolicy,
  McpServerConfig,
  McpServerStatus,
  McpTransportKind
} from '@shared/types/mcp';
import { cn } from '@renderer/lib/cn';

function parseKeyValueLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    const colonIdx = trimmed.indexOf(':');
    const sepIdx = eqIdx >= 0 ? eqIdx : colonIdx;
    if (sepIdx <= 0) continue;
    const k = trimmed.slice(0, sepIdx).trim();
    const v = trimmed.slice(sepIdx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function formatKeyValueLines(map?: Record<string, string>): string {
  if (!map) return '';
  return Object.entries(map)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

function serverIcon(server: McpServerConfig) {
  if (server.id === 'builtin-web') return <Globe className="h-4 w-4 text-[var(--accent)]" />;
  if (server.id === 'builtin-filesystem')
    return <HardDrive className="h-4 w-4 text-[var(--accent)]" />;
  if (server.id === 'builtin-git')
    return <GitBranch className="h-4 w-4 text-[var(--accent)]" />;
  if (server.transport === 'http') return <Globe className="h-4 w-4 text-[var(--text-secondary)]" />;
  return <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />;
}

export function McpSettingsTab() {
  const queryClient = useQueryClient();
  const { data: servers = [], isLoading } = useQuery({
    queryKey: ['mcp-servers'],
    queryFn: () => window.ollamaStudio.listMcpServers()
  });

  const [statusMap, setStatusMap] = useState<Record<string, McpServerStatus>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Import mcp.json panel
  const [showImport, setShowImport] = useState(false);
  const [importDraft, setImportDraft] = useState('');

  // Add/Edit external server form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [transport, setTransport] = useState<McpTransportKind>('stdio');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [envText, setEnvText] = useState('');
  const [url, setUrl] = useState('');
  const [headersText, setHeadersText] = useState('');
  const [secretToken, setSecretToken] = useState('');
  const [approvalPolicy, setApprovalPolicy] = useState<McpApprovalPolicy>('mutating');

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['mcp-servers'] });
    void queryClient.invalidateQueries({ queryKey: ['mcp-tools'] });
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setTransport('stdio');
    setCommand('');
    setArgsText('');
    setEnvText('');
    setUrl('');
    setHeadersText('');
    setSecretToken('');
    setApprovalPolicy('mutating');
  };

  const startEdit = (srv: McpServerConfig) => {
    setEditingId(srv.id);
    setName(srv.name);
    setDescription(srv.description);
    setTransport(srv.transport === 'http' ? 'http' : 'stdio');
    setCommand(srv.command ?? '');
    setArgsText((srv.args ?? []).join(' '));
    setEnvText(formatKeyValueLines(srv.env));
    setUrl(srv.url ?? '');
    setHeadersText(formatKeyValueLines(srv.headers));
    setSecretToken('');
    setApprovalPolicy(srv.requireApproval);
  };

  const handleToggleServer = async (srv: McpServerConfig, enabled: boolean) => {
    setBusyId(srv.id);
    setError(null);
    try {
      await window.ollamaStudio.saveMcpServer({
        id: srv.id,
        name: srv.name,
        description: srv.description,
        enabled,
        transport: srv.transport,
        command: srv.command,
        args: srv.args,
        env: srv.env,
        url: srv.url,
        headers: srv.headers,
        requireApproval: srv.requireApproval,
        allowedRootDir: srv.allowedRootDir
      });
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update MCP server');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateApproval = async (
    srv: McpServerConfig,
    requireApproval: McpApprovalPolicy
  ) => {
    setBusyId(srv.id);
    setError(null);
    try {
      await window.ollamaStudio.saveMcpServer({
        id: srv.id,
        name: srv.name,
        description: srv.description,
        enabled: srv.enabled,
        transport: srv.transport,
        command: srv.command,
        args: srv.args,
        env: srv.env,
        url: srv.url,
        headers: srv.headers,
        requireApproval,
        allowedRootDir: srv.allowedRootDir
      });
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update approval policy');
    } finally {
      setBusyId(null);
    }
  };

  const handlePickRootDir = async (srv: McpServerConfig) => {
    const picked = await window.ollamaStudio.pickDirectory(srv.allowedRootDir);
    if (!picked) return;
    setBusyId(srv.id);
    try {
      await window.ollamaStudio.saveMcpServer({
        id: srv.id,
        name: srv.name,
        description: srv.description,
        enabled: srv.enabled,
        transport: srv.transport,
        requireApproval: srv.requireApproval,
        allowedRootDir: picked
      });
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to set workspace root');
    } finally {
      setBusyId(null);
    }
  };

  const handleTestServer = async (serverId: string) => {
    setBusyId(serverId);
    setError(null);
    try {
      const result = await window.ollamaStudio.testMcpServer(serverId);
      setStatusMap((prev) => ({ ...prev, [serverId]: result }));
      setExpandedTools((prev) => ({ ...prev, [serverId]: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to test MCP server');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteServer = async (serverId: string) => {
    setBusyId(serverId);
    setError(null);
    try {
      await window.ollamaStudio.deleteMcpServer(serverId);
      if (editingId === serverId) resetForm();
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete MCP server');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (transport === 'stdio' && !command.trim()) {
      setError('A command binary (e.g. npx, uvx, node, python3) is required for stdio servers.');
      return;
    }
    if (transport === 'http' && !url.trim()) {
      setError('A Streamable HTTP / SSE URL is required for HTTP MCP servers.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const parsedArgs = argsText
        .trim()
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedEnv = parseKeyValueLines(envText);
      const parsedHeaders = parseKeyValueLines(headersText);

      await window.ollamaStudio.saveMcpServer({
        id: editingId ?? undefined,
        name: name.trim(),
        description:
          description.trim() ||
          (transport === 'http' ? `Remote MCP server (${url.trim()})` : `Local MCP server (${command.trim()})`),
        enabled: true,
        transport,
        command: transport === 'stdio' ? command.trim() : undefined,
        args: transport === 'stdio' ? parsedArgs : undefined,
        env: transport === 'stdio' && Object.keys(parsedEnv).length > 0 ? parsedEnv : undefined,
        url: transport === 'http' ? url.trim() : undefined,
        headers:
          transport === 'http' && Object.keys(parsedHeaders).length > 0
            ? parsedHeaders
            : undefined,
        secretToken: secretToken.trim() || undefined,
        requireApproval: approvalPolicy
      });
      setNotice(editingId ? `Updated MCP server "${name.trim()}".` : `Added MCP server "${name.trim()}".`);
      resetForm();
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save MCP server');
    }
  };

  const handleImportJson = async () => {
    if (!importDraft.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const imported = await window.ollamaStudio.importMcpJson(importDraft);
      setNotice(`Imported ${imported.length} MCP server(s) from mcp.json.`);
      setImportDraft('');
      setShowImport(false);
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import mcp.json');
    }
  };

  const handleCopyMcpJson = async () => {
    setError(null);
    try {
      const json = await window.ollamaStudio.exportMcpJson();
      await window.ollamaStudio.writeClipboardText(json);
      setNotice(
        'Copied mcp.json (including active external servers and built-in MCP HTTP bridge) to clipboard.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export mcp.json');
    }
  };

  const builtins = servers.filter((s) => s.builtIn);
  const customs = servers.filter((s) => !s.builtIn);

  const renderServerCard = (srv: McpServerConfig) => {
    const status = statusMap[srv.id];
    const isExpanded = !!expandedTools[srv.id];
    const isBusy = busyId === srv.id;

    return (
      <div
        key={srv.id}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-elevated)]">
              {serverIcon(srv)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-semibold text-[var(--text-primary)]">{srv.name}</h4>
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] uppercase">
                  {srv.transport}
                </span>
                {srv.builtIn && (
                  <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                    Built-in Default
                  </span>
                )}
                {srv.hasSecretToken && (
                  <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--success)]">
                    <KeyRound className="h-2.5 w-2.5" />
                    Keyring Secret
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{srv.description}</p>
              {srv.transport === 'stdio' && srv.command && (
                <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                  $ {srv.command} {(srv.args ?? []).join(' ')}
                </div>
              )}
              {srv.transport === 'http' && srv.url && (
                <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">{srv.url}</div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={srv.requireApproval}
              disabled={isBusy}
              onChange={(e) =>
                void handleUpdateApproval(srv, e.target.value as McpApprovalPolicy)
              }
              title="Tool Execution Approval Policy"
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="never">Auto-run</option>
              <option value="mutating">Approve mutating</option>
              <option value="always">Always approve</option>
            </select>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleTestServer(srv.id)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw className={cn('h-3 w-3', isBusy && 'animate-spin')} />
              Inspect Tools
            </button>

            {!srv.builtIn && (
              <>
                <button
                  type="button"
                  onClick={() => startEdit(srv)}
                  className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  Edit
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleDeleteServer(srv.id)}
                  className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
                  title="Delete MCP server"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              role="switch"
              aria-checked={srv.enabled}
              disabled={isBusy}
              onClick={() => void handleToggleServer(srv, !srv.enabled)}
              className={cn(
                'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors',
                srv.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
              )}
              title={srv.enabled ? 'Disable MCP server' : 'Enable MCP server'}
            >
              <span
                className={cn(
                  'inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform',
                  srv.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                )}
              />
            </button>
          </div>
        </div>

        {(srv.id === 'builtin-filesystem' || srv.id === 'builtin-git') && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-2 text-xs">
            <div className="min-w-0">
              <span className="text-[var(--text-muted)]">Allowed Workspace Root: </span>
              <span className="font-mono text-[var(--text-primary)]">
                {srv.allowedRootDir || 'Active Agent Project folder (auto)'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handlePickRootDir(srv)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <FolderOpen className="h-3 w-3" />
              Choose Folder
            </button>
          </div>
        )}

        {status && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 text-xs">
            <button
              type="button"
              onClick={() =>
                setExpandedTools((prev) => ({ ...prev, [srv.id]: !prev[srv.id] }))
              }
              className="flex w-full items-center justify-between text-left"
            >
              <span className="inline-flex items-center gap-1.5">
                {status.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-[var(--danger)]" />
                )}
                <span className={status.ok ? 'text-[var(--text-primary)]' : 'text-[var(--danger)]'}>
                  {status.message}
                </span>
              </span>
              {status.tools.length > 0 &&
                (isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                ))}
            </button>

            {isExpanded && status.tools.length > 0 && (
              <div className="mt-2.5 space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
                {status.tools.map((tool) => (
                  <div
                    key={tool.qualifiedName}
                    className="flex items-start justify-between gap-2 rounded bg-[var(--bg-panel)] px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Wrench className="h-3 w-3 text-[var(--accent)]" />
                        <span className="font-mono text-[11px] font-medium text-[var(--text-primary)]">
                          {tool.name}
                        </span>
                        {tool.mutating && (
                          <span className="rounded bg-[var(--warning)]/15 px-1.5 py-0.5 text-[9px] font-medium text-[var(--warning)]">
                            mutating
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {tool.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Banner + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3">
        <div className="flex items-start gap-2.5">
          <Plug className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div className="text-xs">
            <div className="font-medium text-[var(--text-primary)]">
              Model Context Protocol (MCP) Servers
            </div>
            <p className="mt-0.5 text-[var(--text-secondary)]">
              Chat Playground, OpenCode, and Claude Code can call enabled tools directly. Hermes
              uses a launch-specific configuration on unmanaged native Linux installations.
              Shell, Aider, and custom harnesses receive the configuration path in
              <code> OLLAMA_STUDIO_MCP_CONFIG</code>.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Download className="h-3.5 w-3.5" />
            Import mcp.json
          </button>
          <button
            type="button"
            onClick={() => void handleCopyMcpJson()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-soft)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent)] hover:opacity-90"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy mcp.json
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[var(--success)]/40 bg-[var(--success)]/10 px-3 py-2 text-xs text-[var(--success)]">
          {notice}
        </div>
      )}

      {/* Import mcp.json Drawer */}
      {showImport && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-2.5">
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Import Standard mcp.json (Claude Desktop / Cursor / OpenCode)
          </div>
          <textarea
            rows={6}
            value={importDraft}
            onChange={(e) => setImportDraft(e.target.value)}
            placeholder={`{\n  "mcpServers": {\n    "fetch": { "command": "uvx", "args": ["mcp-server-fetch"] }\n  }\n}`}
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded-md px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleImportJson()}
              className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
            >
              Import Servers
            </button>
          </div>
        </div>
      )}

      {/* Built-in Defaults */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Built-in Default Tools
          </h3>
          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--success)]" />
            Zero API keys required · Ready out of the box
          </span>
        </div>
        {isLoading ? (
          <div className="text-xs text-[var(--text-muted)]">Loading MCP servers…</div>
        ) : (
          <div className="space-y-2.5">{builtins.map(renderServerCard)}</div>
        )}
      </div>

      {/* Custom External MCP Servers */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Custom External MCP Servers ({customs.length})
        </h3>
        {customs.length > 0 ? (
          <div className="space-y-2.5">{customs.map(renderServerCard)}</div>
        ) : (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
            No custom external MCP servers configured yet. Add a local stdio command (e.g.{' '}
            <code className="font-mono">npx</code>, <code className="font-mono">uvx</code>) or
            remote Streamable HTTP MCP server below, or import an existing{' '}
            <code className="font-mono">mcp.json</code>.
          </div>
        )}
      </div>

      {/* Add / Edit External Server Form */}
      <form
        onSubmit={(e) => void handleSaveCustom(e)}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Plus className="h-4 w-4 text-[var(--accent)]" />
            {editingId ? 'Edit External MCP Server' : 'Add External MCP Server'}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Server Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. GitHub, Context7, Fetch"
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Transport
            </label>
            <select
              value={transport}
              onChange={(e) => setTransport(e.target.value as McpTransportKind)}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="stdio">Local Command (stdio · Flatpak host-aware)</option>
              <option value="http">Remote Server (Streamable HTTP / SSE)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Approval Policy
            </label>
            <select
              value={approvalPolicy}
              onChange={(e) => setApprovalPolicy(e.target.value as McpApprovalPolicy)}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="mutating">Approve mutating tools (Recommended)</option>
              <option value="always">Always prompt before running</option>
              <option value="never">Auto-run without prompt</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Description (optional)
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What tools does this server provide?"
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        {transport === 'stdio' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Command
              </label>
              <input
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="uvx or npx"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Arguments (space-separated)
              </label>
              <input
                type="text"
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                placeholder="-y @modelcontextprotocol/server-everything"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Environment Variables (one <code className="font-mono">KEY=VALUE</code> per line)
              </label>
              <textarea
                rows={2}
                value={envText}
                onChange={(e) => setEnvText(e.target.value)}
                placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=..."
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Server URL
              </label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://mcp.example.com/mcp"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Custom Headers (one <code className="font-mono">Header: Value</code> per line)
              </label>
              <textarea
                rows={2}
                value={headersText}
                onChange={(e) => setHeadersText(e.target.value)}
                placeholder="X-Workspace: default"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Secret / Bearer Token (optional — stored encrypted in OS Keyring)
          </label>
          <input
            type="password"
            value={secretToken}
            onChange={(e) => setSecretToken(e.target.value)}
            placeholder={
              editingId
                ? 'Leave blank to keep existing keyring secret'
                : 'Injected as Bearer header (HTTP) or MCP_AUTH_TOKEN (stdio)'
            }
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {editingId ? 'Save Changes' : 'Add MCP Server'}
          </button>
        </div>
      </form>
    </div>
  );
}
