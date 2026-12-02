import fs from 'node:fs/promises';
import path from 'node:path';
import { fileUriToPath, matchProjectPath, type PathMatchKind } from '../utils/paths.js';
import { withReadOnlySqlite } from './sqliteHelper.js';

export interface MatchedWorkspaceDir {
  dirPath: string;
  folderPath: string;
  matchKind: Exclude<PathMatchKind, null>;
  mtimeMs: number;
}

/**
 * Find VS Code / Cursor workspaceStorage directories matching a target project path.
 */
export async function findMatchingWorkspaceDirs(
  storageRoot: string,
  projectPath: string
): Promise<MatchedWorkspaceDir[]> {
  let entries;
  try {
    entries = await fs.readdir(storageRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const matches: MatchedWorkspaceDir[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(storageRoot, entry.name);
    const workspaceJsonPath = path.join(dirPath, 'workspace.json');

    try {
      const raw = await fs.readFile(workspaceJsonPath, 'utf-8');
      const parsed = JSON.parse(raw) as { folder?: string; workspace?: string };
      const uri = parsed.folder || parsed.workspace;
      if (!uri) continue;

      const folderPath = fileUriToPath(uri);
      if (!folderPath) continue;

      const matchKind = matchProjectPath(folderPath, projectPath);
      if (!matchKind) continue;

      const dbStat = await fs
        .stat(path.join(dirPath, 'state.vscdb'))
        .catch(() => fs.stat(workspaceJsonPath));
      matches.push({
        dirPath,
        folderPath,
        matchKind,
        mtimeMs: dbStat.mtimeMs,
      });
    } catch {
      // skip invalid or missing workspace.json
    }
  }

  return matches.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Read a JSON-encoded value from VS Code / Cursor state.vscdb ItemTable.
 */
export function readStateDbItem<T>(dbPath: string, key: string): T | null {
  return withReadOnlySqlite(dbPath, (db) => {
    const row = db
      .prepare('SELECT value FROM ItemTable WHERE key = ?')
      .get(key) as { value: string | Uint8Array } | undefined;
    if (!row || !row.value) return null;
    try {
      const text =
        typeof row.value === 'string'
          ? row.value
          : Buffer.from(row.value).toString('utf-8');
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  });
}
