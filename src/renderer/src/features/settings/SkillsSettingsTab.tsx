import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  Pencil,
  Plus,
  Sparkles,
  Trash2
} from 'lucide-react';
import type { AgentSkill, SkillCategory } from '@shared/types/mcp';
import { cn } from '@renderer/lib/cn';

const CATEGORY_LABELS: Record<SkillCategory, string> = {
  research: 'Research',
  coding: 'Coding',
  writing: 'Writing',
  data: 'Data & JSON',
  custom: 'Custom'
};

export function SkillsSettingsTab() {
  const queryClient = useQueryClient();
  const { data: skills = [], isLoading } = useQuery({
    queryKey: ['agent-skills'],
    queryFn: () => window.ollamaStudio.listSkills()
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Import SKILL.md drawer
  const [showImport, setShowImport] = useState(false);
  const [markdownDraft, setMarkdownDraft] = useState('');

  // Create / Edit Skill form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<SkillCategory>('custom');
  const [instructions, setInstructions] = useState('');

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['agent-skills'] });
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setCategory('custom');
    setInstructions('');
  };

  const startEdit = (skill: AgentSkill) => {
    setEditingId(skill.id);
    setName(skill.name);
    setDescription(skill.description);
    setCategory(skill.category);
    setInstructions(skill.instructions);
  };

  const handleToggle = async (skill: AgentSkill, enabled: boolean) => {
    setBusyId(skill.id);
    setError(null);
    try {
      await window.ollamaStudio.saveSkill({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        category: skill.category,
        enabled,
        instructions: skill.instructions,
        recommendedServers: skill.recommendedServers
      });
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update skill');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (skillId: string) => {
    setBusyId(skillId);
    setError(null);
    try {
      await window.ollamaStudio.deleteSkill(skillId);
      if (editingId === skillId) resetForm();
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete skill');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !instructions.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await window.ollamaStudio.saveSkill({
        id: editingId ?? undefined,
        name: name.trim(),
        description: description.trim() || 'Custom agent workflow instructions',
        category,
        enabled: true,
        instructions: instructions.trim()
      });
      setNotice(editingId ? `Updated skill "${name.trim()}".` : `Created skill "${name.trim()}".`);
      resetForm();
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save skill');
    }
  };

  const handleImportMarkdown = async () => {
    if (!markdownDraft.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const imported = await window.ollamaStudio.importSkillMarkdown(markdownDraft);
      setNotice(`Imported skill "${imported.name}" from SKILL.md.`);
      setMarkdownDraft('');
      setShowImport(false);
      invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import SKILL.md');
    }
  };

  const builtins = skills.filter((s) => s.builtIn);
  const customs = skills.filter((s) => !s.builtIn);

  const renderSkillCard = (skill: AgentSkill) => {
    const isExpanded = expandedId === skill.id;
    const isBusy = busyId === skill.id;

    return (
      <div
        key={skill.id}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-2.5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">{skill.name}</h4>
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                {CATEGORY_LABELS[skill.category] ?? skill.category}
              </span>
              {skill.builtIn && (
                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                  Starter Skill
                </span>
              )}
              {skill.recommendedServers?.map((srvId) => (
                <span
                  key={srvId}
                  className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
                >
                  MCP: {srvId.replace(/^builtin-/, '')}
                </span>
              ))}
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{skill.description}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setExpandedId(isExpanded ? null : skill.id)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {isExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Prompt
            </button>
            <button
              type="button"
              onClick={() => startEdit(skill)}
              className="rounded-md border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              title="Edit skill"
            >
              <Pencil className="h-3 w-3" />
            </button>
            {!skill.builtIn && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleDelete(skill.id)}
                className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
                title="Delete skill"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={skill.enabled}
              disabled={isBusy}
              onClick={() => void handleToggle(skill, !skill.enabled)}
              className={cn(
                'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors',
                skill.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
              )}
              title={skill.enabled ? 'Disable skill' : 'Enable skill'}
            >
              <span
                className={cn(
                  'inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform',
                  skill.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                )}
              />
            </button>
          </div>
        </div>

        {isExpanded && (
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 font-mono text-[11px] text-[var(--text-secondary)]">
            {skill.instructions}
          </pre>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3">
        <div className="flex items-start gap-2.5">
          <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div className="text-xs">
            <div className="font-medium text-[var(--text-primary)]">
              Agent Skills & Workflow Instructions
            </div>
            <p className="mt-0.5 text-[var(--text-secondary)]">
              Enabled skills inject structured workflows and tool-use habits into{' '}
              <strong>Chat Playground</strong> system prompts and are automatically passed into{' '}
              <strong>Agent Harnesses</strong> (Claude Code, OpenCode, Aider, Hermes & Shell).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowImport((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <Download className="h-3.5 w-3.5" />
          Import SKILL.md
        </button>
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

      {/* Import SKILL.md Drawer */}
      {showImport && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-2.5">
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Import SKILL.md / Markdown Bundle
          </div>
          <textarea
            rows={7}
            value={markdownDraft}
            onChange={(e) => setMarkdownDraft(e.target.value)}
            placeholder={`---\nname: Linux Troubleshooting\ndescription: Step-by-step Linux diagnostics\ncategory: coding\n---\n\nAlways inspect logs and systemd unit status before suggesting fixes.`}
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
              onClick={() => void handleImportMarkdown()}
              className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
            >
              Import Skill
            </button>
          </div>
        </div>
      )}

      {/* Built-in Starter Skills */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Built-in Starter Skills
        </h3>
        {isLoading ? (
          <div className="text-xs text-[var(--text-muted)]">Loading skills…</div>
        ) : (
          <div className="space-y-2.5">{builtins.map(renderSkillCard)}</div>
        )}
      </div>

      {/* Custom Skills */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Custom Skills ({customs.length})
        </h3>
        {customs.length > 0 ? (
          <div className="space-y-2.5">{customs.map(renderSkillCard)}</div>
        ) : (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
            No custom skills yet. Create your own reusable skill below or import any{' '}
            <code className="font-mono">SKILL.md</code> file.
          </div>
        )}
      </div>

      {/* Create / Edit Skill Form */}
      <form
        onSubmit={(e) => void handleSaveSkill(e)}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Plus className="h-4 w-4 text-[var(--accent)]" />
            {editingId ? 'Edit Skill' : 'Create Custom Skill'}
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
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Skill Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rust Performance Reviewer"
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as SkillCategory)}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="research">Research</option>
              <option value="coding">Coding</option>
              <option value="writing">Writing</option>
              <option value="data">Data & JSON</option>
              <option value="custom">Custom</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Short Description
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="One-line summary of when and how this skill helps"
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
            Skill Instructions (Markdown)
          </label>
          <textarea
            rows={5}
            required
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Write the exact workflow, rules, formatting requirements, or MCP tool guidance the model should follow…"
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {editingId ? 'Save Changes' : 'Save Skill'}
          </button>
        </div>
      </form>
    </div>
  );
}
