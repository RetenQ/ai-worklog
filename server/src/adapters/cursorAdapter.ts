import fs from 'node:fs/promises';
import path from 'node:path';
import type { AdapterHealth, DiscoveredActivity, SessionAdapter } from './types.js';
import { findMatchingWorkspaceDirs, readStateDbItem } from './vscdbHelper.js';
import { cleanPromptText, deriveTitle, toIsoTimestamp } from './textUtils.js';

interface CursorComposerEntry {
  composerId?: string;
  name?: string;
  subtitle?: string;
  lastUpdatedAt?: number;
  createdAt?: number;
  unifiedMode?: string;
}

interface CursorGenerationEntry {
  unixMs?: number;
  generationUUID?: string;
  type?: string;
  textDescription?: string;
}

function defaultCursorStorageDir(): string {
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  return path.join(appData, 'Cursor', 'User', 'workspaceStorage');
}

/**
 * Read-only adapter for Cursor IDE workspaceStorage (composerData & aiService).
 */
export class CursorAdapter implements SessionAdapter {
  readonly id = 'cursor' as const;
  readonly displayName = 'Cursor';
  private readonly storageDir: string;

  constructor(storageDir = defaultCursorStorageDir()) {
    this.storageDir = storageDir;
  }

  async getHealth(): Promise<AdapterHealth> {
    let dirs = 0;
    try {
      const entries = await fs.readdir(this.storageDir, { withFileTypes: true });
      dirs = entries.filter((e) => e.isDirectory()).length;
    } catch {
      dirs = 0;
    }

    return {
      id: this.id,
      displayName: this.displayName,
      available: dirs > 0,
      dataPath: this.storageDir,
      details: dirs > 0 ? `已发现 ${dirs} 个 Cursor 工作区记录` : '未发现 Cursor workspaceStorage',
    };
  }

  async scanForProject(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]> {
    const matches = await findMatchingWorkspaceDirs(this.storageDir, projectPath);
    if (matches.length === 0) return [];

    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const results: DiscoveredActivity[] = [];

    for (const ws of matches) {
      const dbPath = path.join(ws.dirPath, 'state.vscdb');
      const composerData = readStateDbItem<{ allComposers?: CursorComposerEntry[] }>(
        dbPath,
        'composer.composerData'
      );

      if (composerData?.allComposers && composerData.allComposers.length > 0) {
        const sorted = [...composerData.allComposers].sort(
          (a, b) => (b.lastUpdatedAt ?? b.createdAt ?? 0) - (a.lastUpdatedAt ?? a.createdAt ?? 0)
        );
        for (const comp of sorted.slice(0, 10)) {
          const ts = toIsoTimestamp(comp.lastUpdatedAt ?? comp.createdAt) ?? new Date(ws.mtimeMs).toISOString();
          if (sinceMs && Date.parse(ts) < sinceMs - 60_000) continue;

          const name = cleanPromptText(comp.name || '', 120);
          const subtitle = cleanPromptText(comp.subtitle || '', 300);
          if (!name && !subtitle) continue;

          results.push({
            tool: this.id,
            sessionId: comp.composerId || `cursor-${ws.dirPath}-${ts}`,
            projectPath: ws.folderPath,
            matchKind: ws.matchKind,
            timestamp: ts,
            title: deriveTitle(name || subtitle, 'Cursor Composer 任务'),
            userPrompt: name || undefined,
            assistantSummary: subtitle || name || 'Cursor Agent 更新',
            rawRef: dbPath,
          });
        }
      }

      const generations = readStateDbItem<CursorGenerationEntry[]>(dbPath, 'aiService.generations');
      if (Array.isArray(generations) && generations.length > 0) {
        const recent = [...generations]
          .filter((g) => g.textDescription)
          .sort((a, b) => (b.unixMs ?? 0) - (a.unixMs ?? 0))
          .slice(0, 5);

        for (const gen of recent) {
          const ts = toIsoTimestamp(gen.unixMs);
          if (!ts) continue;
          if (sinceMs && Date.parse(ts) < sinceMs - 60_000) continue;
          const desc = cleanPromptText(gen.textDescription || '', 320);
          if (!desc) continue;

          results.push({
            tool: this.id,
            sessionId: gen.generationUUID || `cursor-gen-${gen.unixMs}`,
            projectPath: ws.folderPath,
            matchKind: ws.matchKind,
            timestamp: ts,
            title: deriveTitle(desc, 'Cursor AI 生成'),
            userPrompt: desc,
            assistantSummary: `Cursor (${gen.type || 'ai'}): ${desc}`,
            rawRef: dbPath,
          });
        }
      }
    }

    return results;
  }
}
