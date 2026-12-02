import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ChangedFile } from '../adapters/types.js';

const IGNORED_SCAN_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  'out',
  '.next',
  'target',
  'logs',
  'data',
  'downloads',
  'test-results',
  'Library',
  'Temp',
  '.ai-worklog',
]);

const execFileAsync = promisify(execFile);

export interface GitSnapshot {
  isGitRepo: boolean;
  branch: string | null;
  dirtyFiles: ChangedFile[];
  dirtyDiffStat: string | null;
  lastCommit: {
    hash: string;
    subject: string;
    authorDate: string;
    authorName: string;
    files: ChangedFile[];
    diffStat: string | null;
  } | null;
}

async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trimEnd();
  } catch {
    return null;
  }
}

function mapPorcelainStatus(code: string): ChangedFile['status'] {
  const c = code.trim();
  if (c.includes('?')) return '?';
  if (c.includes('A')) return 'A';
  if (c.includes('D')) return 'D';
  if (c.includes('R')) return 'R';
  return 'M';
}

function parseNameStatusLines(output: string | null): ChangedFile[] {
  if (!output) return [];
  const files: ChangedFile[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('\t');
    if (parts.length < 2) continue;
    const rawCode = parts[0][0] || 'M';
    const status: ChangedFile['status'] =
      rawCode === 'A' || rawCode === 'D' || rawCode === 'R' || rawCode === 'M' ? rawCode : 'M';
    const filePath = parts.at(-1) || '';
    if (filePath) files.push({ path: filePath, status });
  }
  return files;
}

/**
 * Inspect Git working tree status, branch, diff stats, and latest commit for a project folder.
 */
export async function inspectProjectGit(projectPath: string): Promise<GitSnapshot> {
  const inside = await runGit(projectPath, ['rev-parse', '--is-inside-work-tree']);
  if (inside !== 'true') {
    return {
      isGitRepo: false,
      branch: null,
      dirtyFiles: [],
      dirtyDiffStat: null,
      lastCommit: null,
    };
  }

  const branch = await runGit(projectPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const statusOut = await runGit(projectPath, ['status', '--porcelain', '-uall']);
  const dirtyFiles: ChangedFile[] = [];

  if (statusOut) {
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let filePath = line.slice(3).trim();
      if (filePath.includes(' -> ')) {
        filePath = filePath.split(' -> ').at(-1)!.trim();
      }
      if (filePath.startsWith('"') && filePath.endsWith('"')) {
        filePath = filePath.slice(1, -1);
      }
      dirtyFiles.push({ path: filePath, status: mapPorcelainStatus(code) });
    }
  }

  const unstagedStat = await runGit(projectPath, ['diff', '--shortstat']);
  const stagedStat = await runGit(projectPath, ['diff', '--cached', '--shortstat']);
  const dirtyDiffStat =
    [stagedStat, unstagedStat].filter((s) => s && s.length > 0).join(' | ') || null;

  const logOut = await runGit(projectPath, ['log', '-n', '1', '--format=%H%x00%s%x00%aI%x00%an']);
  let lastCommit: GitSnapshot['lastCommit'] = null;
  if (logOut) {
    const [hash, subject, authorDate, authorName] = logOut.split('\0');
    if (hash && subject) {
      const commitFilesOut = await runGit(projectPath, [
        'diff-tree',
        '--no-commit-id',
        '--name-status',
        '-r',
        '--root',
        hash,
      ]);
      const commitStat = await runGit(projectPath, [
        'show',
        '--shortstat',
        '--format=',
        hash,
      ]);
      lastCommit = {
        hash,
        subject,
        authorDate: authorDate || new Date().toISOString(),
        authorName: authorName || '',
        files: parseNameStatusLines(commitFilesOut).slice(0, 40),
        diffStat: commitStat?.trim() || null,
      };
    }
  }

  return {
    isGitRepo: true,
    branch: branch || null,
    dirtyFiles: dirtyFiles.slice(0, 60),
    dirtyDiffStat,
    lastCommit,
  };
}

/**
 * Grab a short snippet of current working tree diff (or latest commit diff if clean)
 * for optional LLM summarization.
 */
export async function getCompactGitDiff(projectPath: string, maxChars = 4000): Promise<string> {
  let diff = await runGit(projectPath, ['diff', 'HEAD', '--unified=2']);
  if (!diff) {
    diff = await runGit(projectPath, ['show', '--unified=2', '--stat', 'HEAD']);
  }
  if (!diff) return '';
  return diff.length > maxChars ? `${diff.slice(0, maxChars)}\n... (truncated)` : diff;
}

/**
 * Fallback scanner for non-Git folders: finds the most recently modified source/doc files.
 */
export async function inspectRecentDirectoryFiles(
  projectPath: string,
  limit = 12
): Promise<{ latestMtimeIso: string | null; files: ChangedFile[] }> {
  const collected: Array<{ relPath: string; mtimeMs: number }> = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 4) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (IGNORED_SCAN_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(full);
          collected.push({
            relPath: path.relative(projectPath, full).replace(/\\/g, '/'),
            mtimeMs: stat.mtimeMs,
          });
        } catch {
          // ignore
        }
      }
    }
  }

  await walk(projectPath, 0);
  if (collected.length === 0) {
    return { latestMtimeIso: null, files: [] };
  }

  collected.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const newest = collected[0];
  // Group files modified within 1 hour of the newest file as the latest update batch
  const recentBatch = collected
    .filter((f) => newest.mtimeMs - f.mtimeMs <= 60 * 60 * 1000)
    .slice(0, limit);

  return {
    latestMtimeIso: new Date(newest.mtimeMs).toISOString(),
    files: recentBatch.map((f) => ({ path: f.relPath, status: 'M' as const })),
  };
}
