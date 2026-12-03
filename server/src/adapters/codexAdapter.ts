import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AdapterHealth, DiscoveredActivity, SessionAdapter } from './types.js';
import { cleanPromptText, deriveTitle, toIsoTimestamp } from './textUtils.js';
import { matchProjectPath } from '../utils/paths.js';

interface CodexFileEntry {
  fullPath: string;
  mtimeMs: number;
}

async function collectJsonlFiles(dir: string, out: CodexFileEntry[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectJsonlFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = await fs.stat(fullPath);
        out.push({ fullPath, mtimeMs: stat.mtimeMs });
      } catch {
        // ignore vanished file
      }
    }
  }
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
        return part.text;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Read-only adapter for OpenAI Codex local rollout sessions (~/.codex/sessions).
 */
export class CodexAdapter implements SessionAdapter {
  readonly id = 'codex' as const;
  readonly displayName = 'Codex';
  private readonly sessionsDir: string;

  constructor(sessionsDir = path.join(os.homedir(), '.codex', 'sessions')) {
    this.sessionsDir = sessionsDir;
  }

  async getHealth(): Promise<AdapterHealth> {
    const files: CodexFileEntry[] = [];
    await collectJsonlFiles(this.sessionsDir, files);
    return {
      id: this.id,
      displayName: this.displayName,
      available: files.length > 0,
      dataPath: this.sessionsDir,
      details: files.length > 0 ? `已发现 ${files.length} 个会话记录文件` : '未发现 Codex 会话目录',
    };
  }

  async scanForProject(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]> {
    const files: CodexFileEntry[] = [];
    await collectJsonlFiles(this.sessionsDir, files);
    if (files.length === 0) return [];

    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const candidates = files
      .filter((f) => !sinceMs || f.mtimeMs >= sinceMs - 60_000)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 80);

    const results: DiscoveredActivity[] = [];
    for (const file of candidates) {
      const activity = await this.parseRolloutFile(file.fullPath, file.mtimeMs, projectPath);
      if (activity) results.push(activity);
    }
    return results;
  }

  private async parseRolloutFile(
    filePath: string,
    mtimeMs: number,
    projectPath: string
  ): Promise<DiscoveredActivity | null> {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf-8');
    } catch {
      return null;
    }

    const lines = raw.split(/\r?\n/).filter(Boolean);
    let sessionId = path.basename(filePath, '.jsonl');
    let cwd: string | null = null;
    let modelName: string | undefined;
    let latestTimestamp: string | null = null;
    let lastUserPrompt = '';
    let firstUserPrompt = '';
    let lastAssistantText = '';
    let lastFinalAnswer = '';

    for (const line of lines) {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      const ts = toIsoTimestamp(obj.timestamp as string | undefined);
      const type = obj.type;
      const payload = (obj.payload && typeof obj.payload === 'object'
        ? obj.payload
        : {}) as Record<string, unknown>;

      if (type === 'session_meta') {
        if (ts) latestTimestamp = ts;
        if (typeof payload.session_id === 'string') sessionId = payload.session_id;
        if (typeof payload.id === 'string') sessionId = payload.id;
        if (typeof payload.cwd === 'string') cwd = payload.cwd;
      } else if (type === 'turn_context') {
        if (ts) latestTimestamp = ts;
        if (!cwd && typeof payload.cwd === 'string') cwd = payload.cwd;
        if (typeof payload.model === 'string') modelName = payload.model;
      } else if (type === 'event_msg') {
        const pt = payload.type;
        if (pt === 'thread_settings_applied' && payload.thread_settings && typeof payload.thread_settings === 'object') {
          const m = (payload.thread_settings as Record<string, unknown>).model;
          if (typeof m === 'string') modelName = m;
        } else if (pt === 'user_message' && typeof payload.message === 'string') {
          if (ts) latestTimestamp = ts;
          const cleaned = cleanPromptText(payload.message, 400);
          if (cleaned) {
            if (!firstUserPrompt) firstUserPrompt = cleaned;
            lastUserPrompt = cleaned;
          }
        } else if (pt === 'agent_message' && typeof payload.message === 'string') {
          if (ts) latestTimestamp = ts;
          const cleaned = cleanPromptText(payload.message, 600);
          if (cleaned) lastAssistantText = cleaned;
        } else if (pt === 'task_complete') {
          if (ts) latestTimestamp = ts;
        }
      } else if (type === 'response_item' && payload.type === 'message') {
        if (ts) latestTimestamp = ts;
        const role = payload.role;
        const text = extractTextFromContent(payload.content);
        if (role === 'user') {
          const cleaned = cleanPromptText(text, 400);
          if (cleaned) {
            if (!firstUserPrompt) firstUserPrompt = cleaned;
            lastUserPrompt = cleaned;
          }
        } else if (role === 'assistant') {
          const cleaned = cleanPromptText(text, 600);
          if (cleaned) {
            lastAssistantText = cleaned;
            if (payload.phase === 'final_answer') {
              lastFinalAnswer = cleaned;
            }
          }
        }
      }
    }

    if (!cwd) return null;
    const matchKind = matchProjectPath(cwd, projectPath);
    if (!matchKind) return null;
    const bestAssistant = lastFinalAnswer || lastAssistantText;
    if (!lastUserPrompt && !bestAssistant) return null;

    const timestamp = latestTimestamp ?? new Date(mtimeMs).toISOString();
    const title = deriveTitle(lastUserPrompt || firstUserPrompt || bestAssistant, 'Codex 任务');

    return {
      tool: this.id,
      sessionId,
      projectPath: cwd,
      matchKind,
      timestamp,
      title,
      userPrompt: lastUserPrompt || firstUserPrompt || undefined,
      assistantSummary: bestAssistant || lastUserPrompt || undefined,
      modelName,
      rawRef: filePath,
    };
  }
}
