import fs from 'node:fs/promises';
import path from 'node:path';
import type { AdapterHealth, DiscoveredActivity, SessionAdapter } from './types.js';
import { findMatchingWorkspaceDirs, readStateDbItem } from './vscdbHelper.js';
import { cleanPromptText, deriveTitle, toIsoTimestamp } from './textUtils.js';

interface VsCodeChatSessionFile {
  sessionId?: string;
  creationDate?: number;
  lastMessageDate?: number;
  customTitle?: string;
  requests?: Array<{
    message?: { text?: string };
    response?: Array<{ value?: string }>;
  }>;
}

interface VsCodeHistoryEntry {
  editor?: { resource?: string };
}

function defaultVsCodeStorageDir(): string {
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  return path.join(appData, 'Code', 'User', 'workspaceStorage');
}

/**
 * Read-only adapter for VS Code workspaceStorage (Copilot Chat sessions + editor history).
 */
export class VsCodeAdapter implements SessionAdapter {
  readonly id = 'vscode' as const;
  readonly displayName = 'VS Code';
  private readonly storageDir: string;

  constructor(storageDir = defaultVsCodeStorageDir()) {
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
      details: dirs > 0 ? `已发现 ${dirs} 个 VS Code 工作区记录` : '未发现 VS Code workspaceStorage',
    };
  }

  async scanForProject(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]> {
    const matches = await findMatchingWorkspaceDirs(this.storageDir, projectPath);
    if (matches.length === 0) return [];

    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const results: DiscoveredActivity[] = [];

    for (const ws of matches) {
      // 1. Check chatSessions/*.json (Copilot Chat / VS Code Chat)
      const chatDir = path.join(ws.dirPath, 'chatSessions');
      try {
        const files = await fs.readdir(chatDir);
        for (const file of files) {
          if (!file.endsWith('.json')) continue;
          const full = path.join(chatDir, file);
          const raw = await fs.readFile(full, 'utf-8');
          const session = JSON.parse(raw) as VsCodeChatSessionFile;
          const ts =
            toIsoTimestamp(session.lastMessageDate ?? session.creationDate) ??
            new Date(ws.mtimeMs).toISOString();
          if (sinceMs && Date.parse(ts) < sinceMs - 60_000) continue;

          const lastReq = session.requests?.at(-1);
          const prompt = cleanPromptText(lastReq?.message?.text || '', 300);
          const respText = lastReq?.response
            ?.map((r) => r.value || '')
            .filter(Boolean)
            .join('\n');
          const summary = cleanPromptText(respText || '', 450);

          if (prompt || summary || session.customTitle) {
            results.push({
              tool: this.id,
              sessionId: session.sessionId || file.replace('.json', ''),
              projectPath: ws.folderPath,
              matchKind: ws.matchKind,
              timestamp: ts,
              title: deriveTitle(session.customTitle || prompt || summary, 'VS Code Chat 任务'),
              userPrompt: prompt || undefined,
              assistantSummary: summary || prompt || session.customTitle || 'VS Code Chat 更新',
              rawRef: full,
            });
          }
        }
      } catch {
        // chatSessions dir may not exist
      }

      // 2. Fallback: recent editor history entries in state.vscdb
      const dbPath = path.join(ws.dirPath, 'state.vscdb');
      const history = readStateDbItem<VsCodeHistoryEntry[]>(dbPath, 'history.entries');
      if (Array.isArray(history) && history.length > 0 && results.length === 0) {
        const ts = new Date(ws.mtimeMs).toISOString();
        if (!sinceMs || ws.mtimeMs >= sinceMs - 60_000) {
          const recentFiles = history
            .slice(-5)
            .map((h) => h.editor?.resource)
            .filter((r): r is string => Boolean(r))
            .map((r) => path.basename(decodeURIComponent(r)));
          if (recentFiles.length > 0) {
            results.push({
              tool: this.id,
              sessionId: `vscode-editor-${path.basename(ws.dirPath)}`,
              projectPath: ws.folderPath,
              matchKind: ws.matchKind,
              timestamp: ts,
              title: `VS Code 编辑活动 (${recentFiles[0]})`,
              assistantSummary: `在 VS Code 中近期编辑了: ${recentFiles.join(', ')}`,
              rawRef: dbPath,
            });
          }
        }
      }
    }

    return results;
  }
}
