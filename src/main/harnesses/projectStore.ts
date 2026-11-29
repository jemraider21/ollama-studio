import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import type {
  ProjectWorkspace,
  SaveProjectWorkspaceInput
} from '@shared/types/harnesses';
import { resolveXdgPaths } from '../env/runtime';

export class ProjectStore {
  private readonly configDir: string;
  private readonly filePath: string;

  constructor(configDir?: string) {
    this.configDir = configDir ?? resolveXdgPaths().configDir;
    this.filePath = join(this.configDir, 'projects.json');
  }

  private writeAll(projects: ProjectWorkspace[]): void {
    mkdirSync(this.configDir, { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(projects, null, 2), 'utf-8');
  }

  listProjects(): ProjectWorkspace[] {
    if (!existsSync(this.filePath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8')) as unknown;
      if (!Array.isArray(parsed)) return [];
      return (parsed as ProjectWorkspace[]).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt)
      );
    } catch {
      return [];
    }
  }

  getProject(projectId: string): ProjectWorkspace | null {
    return this.listProjects().find((p) => p.id === projectId) ?? null;
  }

  saveProject(input: SaveProjectWorkspaceInput): ProjectWorkspace {
    const projects = this.listProjects();
    const now = new Date().toISOString();
    const id = input.id?.trim() || randomUUID();
    const existing = projects.find((p) => p.id === id);

    const rootPath = input.rootPath.trim();
    const saved: ProjectWorkspace = {
      id,
      name: input.name.trim() || basename(rootPath) || 'Untitled Project',
      kind: input.kind,
      rootPath,
      defaultHarnessId: input.defaultHarnessId ?? existing?.defaultHarnessId ?? 'opencode',
      defaultProviderId:
        input.defaultProviderId !== undefined
          ? input.defaultProviderId
          : (existing?.defaultProviderId ?? null),
      defaultModelId:
        input.defaultModelId !== undefined
          ? input.defaultModelId
          : (existing?.defaultModelId ?? null),
      configMode: input.configMode ?? existing?.configMode ?? 'ephemeral',
      modelTuning:
        input.modelTuning !== undefined ? input.modelTuning : existing?.modelTuning,
      extraEnv: input.extraEnv ?? existing?.extraEnv,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };

    const idx = projects.findIndex((p) => p.id === id);
    if (idx >= 0) {
      projects[idx] = saved;
    } else {
      projects.unshift(saved);
    }

    this.writeAll(projects);
    return saved;
  }

  deleteProject(projectId: string): void {
    const remaining = this.listProjects().filter((p) => p.id !== projectId);
    this.writeAll(remaining);
  }
}
