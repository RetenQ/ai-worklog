import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AdapterHealth, DiscoveredActivity, SessionAdapter } from './types.js';
import { cleanPromptText, deriveTitle, toIsoTimestamp } from './textUtils.js';
import { matchProjectPath } from '../utils/paths.js';

/**
 * Optional read-only adapter for Claude Code (~/.claude/projects/<project>/*.jsonl).
 */
export class ClaudeAdapter implements SessionAdapter {
  readonly id = 'claude' as const;
  readonly displayName = 'Claude Code';
  private readonly projectsDir: string;

  constructor(projectsDir = path.join(os.homedir(), '.claude', 'projects')) {
    this.projectsDir = projectsDir;
  }

  async getHealth(): Promise<AdapterHealth> {
    let exists = false;
    try {
      const entries = await fs.readdir(this.projectsDir);
      exists = entries.length > 0;
    } catch {
      exists = false;
    }

    return {
      id: this.id,
      displayName: this.displayName,
      available: exists,
      dataPath: this.projectsDir,
      details: exists ? '已发现 Claude Code 项目日志' : '未检测到 Claude Code 日志目录（可选）',
    };
  }

  async scanForProject(projectPath: string, sinceIso?: string): Promise<DiscoveredActivity[]> {
    let projectDirs;
    try {
      projectDirs = await fs.readdir(this.projectsDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const results: DiscoveredActivity[] = [];

    for (const dir of projectDirs) {
      if (!dir.isDirectory()) continue;
      const fullDir = path.join(this.projectsDir, dir.name);
      let files;
      try {
        files = await fs.readdir(fullDir);
      } catch {
        continue;
      }

      for (const file of files) {
        if (!file.endsWith('.jsonl')) continue;
        const fullFile = path.join(fullDir, file);
        try {
          const stat = await fs.stat(fullFile);
          if (sinceMs && stat.mtimeMs < sinceMs - 60_000) continue;
          const raw = await fs.readFile(fullFile, 'utf-8');
          const parsed = this.parseClaudeJsonl(raw, fullFile, stat.mtimeMs, projectPath);
          if (parsed) results.push(parsed);
        } catch {
          continue;
        }
      }
    }

    return results;
  }

  private parseClaudeJsonl(
    raw: string,
    filePath: string,
    mtimeMs: number,
    projectPath: string
  ): DiscoveredActivity | null {
    const lines = raw.split(/\r?\n/).filter(Boolean);
    let cwd: string | null = null;
    let sessionId = path.basename(filePath, '.jsonl');
    let latestTs: string | null = null;
    let lastUser = '';
    let lastAssistant = '';

    for (const line of lines) {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (!cwd && typeof obj.cwd === 'string') cwd = obj.cwd;
      if (typeof obj.sessionId === 'string') sessionId = obj.sessionId;
      const ts = toIsoTimestamp(obj.timestamp as string | undefined);
      if (ts) latestTs = ts;

      const msg = obj.message as Record<string, unknown> | undefined;
      if (!msg) continue;
      const role = msg.role || obj.type;
      const content = msg.content;
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
          ? content
              .map((c) => (c && typeof c === 'object' && 'text' in c ? String(c.text) : ''))
              .join('\n')
          : '';

      if (role === 'user') {
        const cleaned = cleanPromptText(text, 360);
        if (cleaned) lastUser = cleaned;
      } else if (role === 'assistant') {
        const cleaned = cleanPromptText(text, 500);
        if (cleaned) lastAssistant = cleaned;
      }
    }

    if (!cwd) return null;
    const matchKind = matchProjectPath(cwd, projectPath);
    if (!matchKind || (!lastUser && !lastAssistant)) return null;

    return {
      tool: this.id,
      sessionId,
      projectPath: cwd,
      matchKind,
      timestamp: latestTs ?? new Date(mtimeMs).toISOString(),
      title: deriveTitle(lastUser || lastAssistant, 'Claude Code 任务'),
      userPrompt: lastUser || undefined,
      assistantSummary: lastAssistant || lastUser,
      rawRef: filePath,
    };
  }
}
