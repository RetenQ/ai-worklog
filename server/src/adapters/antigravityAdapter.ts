import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AdapterHealth, DiscoveredActivity, SessionAdapter } from './types.js';
import { withReadOnlySqlite } from './sqliteHelper.js';
import { cleanPromptText, deriveTitle, toIsoTimestamp } from './textUtils.js';
import { fileUriToPath, matchProjectPath } from '../utils/paths.js';

interface AgSummaryRow {
  conversation_id: string;
  title: string | null;
  preview: string | null;
  last_modified_time: string | null;
  workspace_uris: string | null;
  last_user_input_time: string | null;
  raw_summary: string | null;
}

interface AgFtsRow {
  title: string | null;
  user_body: string | null;
  agent_body: string | null;
}

/**
 * Read-only adapter for Google Antigravity local conversation summaries and brain artifacts.
 */
export class AntigravityAdapter implements SessionAdapter {
  readonly id = 'antigravity' as const;
  readonly displayName = 'Antigravity';
  private readonly rootDir: string;

  constructor(rootDir = path.join(os.homedir(), '.gemini', 'antigravity')) {
    this.rootDir = rootDir;
  }

  private get dbPath(): string {
    return path.join(this.rootDir, 'conversation_summaries.db');
  }

  async getHealth(): Promise<AdapterHealth> {
    const count = withReadOnlySqlite(this.dbPath, (db) => {
      const row = db
        .prepare('SELECT COUNT(*) AS cnt FROM conversation_summaries')
        .get() as { cnt: number } | undefined;
      return row?.cnt ?? 0;
    });

    return {
      id: this.id,
      displayName: this.displayName,
      available: count !== null,
      dataPath: this.dbPath,
      details:
        count !== null
          ? `已连通 Antigravity 会话库（共 ${count} 条会话摘要）`
          : '未找到或无法读取 conversation_summaries.db',
    };
  }

  async scanForProject(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]> {
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;

    const matched = withReadOnlySqlite(this.dbPath, (db) => {
      const rows = db
        .prepare(
          `SELECT conversation_id, title, preview, last_modified_time,
                  workspace_uris, last_user_input_time, raw_summary
           FROM conversation_summaries
           ORDER BY last_modified_time DESC
           LIMIT 200`
        )
        .all() as unknown as AgSummaryRow[];

      const hits: Array<{ row: AgSummaryRow; matchedPath: string; matchKind: 'exact' | 'child' | 'parent' }> = [];

      for (const row of rows) {
        const ts = toIsoTimestamp(row.last_modified_time ?? row.last_user_input_time);
        if (sinceMs && ts && Date.parse(ts) < sinceMs - 60_000) continue;

        let uris: string[] = [];
        try {
          const parsed = row.workspace_uris ? JSON.parse(row.workspace_uris) : [];
          if (Array.isArray(parsed)) uris = parsed.filter((u): u is string => typeof u === 'string');
        } catch {
          uris = [];
        }

        for (const uri of uris) {
          const fsPath = fileUriToPath(uri) ?? uri;
          const kind = matchProjectPath(fsPath, projectPath);
          if (kind) {
            hits.push({ row, matchedPath: fsPath, matchKind: kind });
            break;
          }
        }
      }

      return hits.map((hit) => {
        const fts = db
          .prepare(
            `SELECT title, user_body, agent_body
             FROM conversations_fts
             WHERE conversation_id = ?
             ORDER BY chunk_index DESC
             LIMIT 1`
          )
          .get(hit.row.conversation_id) as AgFtsRow | undefined;
        return { ...hit, fts };
      });
    });

    if (!matched || matched.length === 0) return [];

    const activities: DiscoveredActivity[] = [];
    for (const item of matched) {
      const { row, matchedPath, matchKind, fts } = item;
      const timestamp =
        toIsoTimestamp(row.last_modified_time ?? row.last_user_input_time) ??
        new Date().toISOString();

      const walkthroughSummary = await this.readWalkthroughSummary(row.conversation_id);
      const userPrompt = fts?.user_body ? cleanPromptText(fts.user_body, 360) : undefined;
      const agentText = fts?.agent_body ? cleanPromptText(fts.agent_body, 500) : undefined;

      const summaryCandidate =
        walkthroughSummary ||
        cleanPromptText(row.raw_summary ?? '', 500) ||
        agentText ||
        cleanPromptText(row.preview ?? '', 300) ||
        row.title ||
        'Antigravity 会话更新';

      activities.push({
        tool: this.id,
        sessionId: row.conversation_id,
        projectPath: matchedPath,
        matchKind,
        timestamp,
        title: deriveTitle(row.title || userPrompt || summaryCandidate, 'Antigravity 任务'),
        userPrompt,
        assistantSummary: summaryCandidate,
        rawRef: path.join(this.rootDir, 'brain', row.conversation_id),
      });
    }

    return activities;
  }

  private async readWalkthroughSummary(conversationId: string): Promise<string | null> {
    const brainDir = path.join(this.rootDir, 'brain', conversationId);
    for (const fileName of ['walkthrough.md', 'task.md']) {
      try {
        const content = await fs.readFile(path.join(brainDir, fileName), 'utf-8');
        const cleaned = cleanPromptText(content, 500);
        if (cleaned) return cleaned;
      } catch {
        // file not present
      }
    }
    return null;
  }
}
