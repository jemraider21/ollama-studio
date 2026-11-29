import { execFile } from 'child_process';
import { existsSync, readdirSync, statSync } from 'fs';
import { join, relative, resolve, sep } from 'path';
import { promisify } from 'util';
import type { ProjectGitStatus, WorkspaceFileEntry } from '@shared/types/harnesses';
import { buildHostSpawnCommand } from '../env/runtime';

const execFileAsync = promisify(execFile);

const IGNORED_NAMES = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.flatpak-builder',
  'build-flatpak'
]);

export async function getProjectGitStatus(rootPath: string): Promise<ProjectGitStatus> {
  if (!existsSync(rootPath)) {
    return { isGitRepo: false, branch: null, dirtyCount: 0, changedFiles: [] };
  }

  try {
    const cmd = buildHostSpawnCommand(
      'git',
      ['-C', rootPath, 'status', '--porcelain=v1', '--branch'],
      { cwd: rootPath }
    );
    const { stdout } = await execFileAsync(cmd.command, cmd.args, { timeout: 3000 });
    const lines = stdout.split('\n').filter((line) => line.length > 0);
    let branch: string | null = null;
    const changedFiles: Array<{ status: string; path: string }> = [];

    for (const line of lines) {
      if (line.startsWith('## ')) {
        const rawBranch = line.slice(3).trim();
        branch = rawBranch.split('...')[0]?.replace(/^No commits yet on /, '') ?? rawBranch;
      } else if (line.length >= 4) {
        const status = line.slice(0, 2).trim() || 'M';
        const filePath = line.slice(3).trim();
        changedFiles.push({ status, path: filePath });
      }
    }

    return {
      isGitRepo: true,
      branch,
      dirtyCount: changedFiles.length,
      changedFiles: changedFiles.slice(0, 50)
    };
  } catch {
    return { isGitRepo: false, branch: null, dirtyCount: 0, changedFiles: [] };
  }
}

export function listProjectFiles(
  rootPath: string,
  relativeSubdir = ''
): WorkspaceFileEntry[] {
  const absRoot = resolve(rootPath);
  const absTarget = resolve(absRoot, relativeSubdir || '.');

  // Guard against directory traversal outside the project root
  if (absTarget !== absRoot && !absTarget.startsWith(`${absRoot}${sep}`)) {
    throw new Error('Requested path is outside the project root directory');
  }

  if (!existsSync(absTarget)) return [];

  try {
    const entries = readdirSync(absTarget, { withFileTypes: true });
    const result: WorkspaceFileEntry[] = [];

    for (const entry of entries) {
      if (IGNORED_NAMES.has(entry.name)) continue;
      const fullPath = join(absTarget, entry.name);
      const relPath = relative(absRoot, fullPath);

      let sizeBytes: number | undefined;
      if (entry.isFile()) {
        try {
          sizeBytes = statSync(fullPath).size;
        } catch {
          sizeBytes = undefined;
        }
      }

      result.push({
        name: entry.name,
        path: fullPath,
        relativePath: relPath,
        isDirectory: entry.isDirectory(),
        sizeBytes
      });
    }

    return result
      .sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 200);
  } catch {
    return [];
  }
}
