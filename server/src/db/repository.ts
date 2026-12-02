import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import type { ChangedFile, SourceTool } from '../adapters/types.js';
import { canonicalPathKey, normalizeFsPath } from '../utils/paths.js';

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  canonicalKey: string;
  isGitRepo: boolean;
  gitBranch: string | null;
  lastUpdatedAt: string | null;
  lastTitle: string | null;
  lastSummary: string | null;
  lastSource: SourceTool | null;
  lastFiles: ChangedFile[];
  pinned: boolean;
  watchEnabled: boolean;
  exportWorklogFile: boolean;
  createdAt: string;
}

export interface WorklogEntry {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  sourceTool: SourceTool;
  sourceSessionId: string | null;
  modelName: string | null;
  userPromptSnippet: string | null;
  changedFiles: ChangedFile[];
  gitCommitHash: string | null;
  diffStat: string | null;
  startedAt: string;
  endedAt: string;
  isManualEdited: boolean;
  rawRef: string | null;
}

export interface LlmSettings {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export type UiTheme = 'dark' | 'light';

export interface UiSettings {
  theme: UiTheme;
}

export interface IntegrationSettings {
  quotaFloatLinkedStart: boolean;
  quotaFloatExePath: string;
}

interface RawProjectRow {
  id: string;
  name: string;
  path: string;
  canonical_key: string;
  is_git_repo: number;
  git_branch: string | null;
  last_updated_at: string | null;
  last_title: string | null;
  last_summary: string | null;
  last_source: string | null;
  last_files_json: string | null;
  pinned: number;
  watch_enabled: number;
  export_worklog_file: number;
  created_at: string;
}

interface RawWorklogRow {
  id: string;
  project_id: string;
  title: string;
  summary: string;
  source_tool: string;
  source_session_id: string | null;
  model_name: string | null;
  user_prompt_snippet: string | null;
  changed_files_json: string;
  git_commit_hash: string | null;
  diff_stat: string | null;
  started_at: string;
  ended_at: string;
  is_manual_edited: number;
  raw_ref: string | null;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapProject(row: RawProjectRow): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    canonicalKey: row.canonical_key,
    isGitRepo: Boolean(row.is_git_repo),
    gitBranch: row.git_branch,
    lastUpdatedAt: row.last_updated_at,
    lastTitle: row.last_title,
    lastSummary: row.last_summary,
    lastSource: (row.last_source as SourceTool) ?? null,
    lastFiles: safeParseJson<ChangedFile[]>(row.last_files_json, []),
    pinned: Boolean(row.pinned),
    watchEnabled: Boolean(row.watch_enabled),
    exportWorklogFile: Boolean(row.export_worklog_file),
    createdAt: row.created_at,
  };
}

function mapWorklog(row: RawWorklogRow): WorklogEntry {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    summary: row.summary,
    sourceTool: row.source_tool as SourceTool,
    sourceSessionId: row.source_session_id,
    modelName: row.model_name,
    userPromptSnippet: row.user_prompt_snippet,
    changedFiles: safeParseJson<ChangedFile[]>(row.changed_files_json, []),
    gitCommitHash: row.git_commit_hash,
    diffStat: row.diff_stat,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    isManualEdited: Boolean(row.is_manual_edited),
    rawRef: row.raw_ref,
  };
}

/**
 * Persistence repository for projects, worklog entries, and app settings.
 */
export class WorklogRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM projects
         ORDER BY pinned DESC, COALESCE(last_updated_at, created_at) DESC, name ASC`
      )
      .all() as unknown as RawProjectRow[];
    return rows.map(mapProject);
  }

  getProject(id: string): ProjectRecord | null {
    const row = this.db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(id) as unknown as RawProjectRow | undefined;
    return row ? mapProject(row) : null;
  }

  getProjectByPath(inputPath: string): ProjectRecord | null {
    const key = canonicalPathKey(inputPath);
    const row = this.db
      .prepare('SELECT * FROM projects WHERE canonical_key = ?')
      .get(key) as unknown as RawProjectRow | undefined;
    return row ? mapProject(row) : null;
  }

  createProject(input: {
    name: string;
    path: string;
    isGitRepo: boolean;
    gitBranch: string | null;
    exportWorklogFile?: boolean;
  }): ProjectRecord {
    const normalized = normalizeFsPath(input.path);
    const key = canonicalPathKey(normalized);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO projects (
          id, name, path, canonical_key, is_git_repo, git_branch,
          watch_enabled, export_worklog_file, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        normalized,
        key,
        input.isGitRepo ? 1 : 0,
        input.gitBranch,
        input.exportWorklogFile ? 1 : 0,
        now
      );

    return this.getProject(id)!;
  }

  updateProjectMeta(
    id: string,
    patch: Partial<{
      name: string;
      isGitRepo: boolean;
      gitBranch: string | null;
      pinned: boolean;
      watchEnabled: boolean;
      exportWorklogFile: boolean;
    }>
  ): ProjectRecord | null {
    const existing = this.getProject(id);
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE projects SET
          name = ?,
          is_git_repo = ?,
          git_branch = ?,
          pinned = ?,
          watch_enabled = ?,
          export_worklog_file = ?
         WHERE id = ?`
      )
      .run(
        patch.name ?? existing.name,
        (patch.isGitRepo ?? existing.isGitRepo) ? 1 : 0,
        patch.gitBranch !== undefined ? patch.gitBranch : existing.gitBranch,
        (patch.pinned ?? existing.pinned) ? 1 : 0,
        (patch.watchEnabled ?? existing.watchEnabled) ? 1 : 0,
        (patch.exportWorklogFile ?? existing.exportWorklogFile) ? 1 : 0,
        id
      );

    return this.getProject(id);
  }

  deleteProject(id: string): boolean {
    const res = this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    return res.changes > 0;
  }

  listEntries(projectId: string, limit = 50): WorklogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM worklog_entries
         WHERE project_id = ?
         ORDER BY ended_at DESC
         LIMIT ?`
      )
      .all(projectId, limit) as unknown as RawWorklogRow[];
    return rows.map(mapWorklog);
  }

  getLatestEntry(projectId: string): WorklogEntry | null {
    const row = this.db
      .prepare(
        `SELECT * FROM worklog_entries
         WHERE project_id = ?
         ORDER BY ended_at DESC
         LIMIT 1`
      )
      .get(projectId) as unknown as RawWorklogRow | undefined;
    return row ? mapWorklog(row) : null;
  }

  findRecentSessionEntry(
    projectId: string,
    sourceTool: SourceTool,
    sourceSessionId: string
  ): WorklogEntry | null {
    const row = this.db
      .prepare(
        `SELECT * FROM worklog_entries
         WHERE project_id = ? AND source_tool = ? AND source_session_id = ?
         ORDER BY ended_at DESC
         LIMIT 1`
      )
      .get(projectId, sourceTool, sourceSessionId) as unknown as RawWorklogRow | undefined;
    return row ? mapWorklog(row) : null;
  }

  upsertEntry(input: {
    id?: string;
    projectId: string;
    title: string;
    summary: string;
    sourceTool: SourceTool;
    sourceSessionId?: string | null;
    modelName?: string | null;
    userPromptSnippet?: string | null;
    changedFiles: ChangedFile[];
    gitCommitHash?: string | null;
    diffStat?: string | null;
    startedAt: string;
    endedAt: string;
    isManualEdited?: boolean;
    rawRef?: string | null;
  }): WorklogEntry {
    const id = input.id ?? crypto.randomUUID();
    const filesJson = JSON.stringify(input.changedFiles);

    if (input.id) {
      this.db
        .prepare(
          `UPDATE worklog_entries SET
            title = ?, summary = ?, source_tool = ?, source_session_id = ?,
            model_name = ?, user_prompt_snippet = ?, changed_files_json = ?,
            git_commit_hash = ?, diff_stat = ?, started_at = ?, ended_at = ?,
            is_manual_edited = ?, raw_ref = ?
           WHERE id = ?`
        )
        .run(
          input.title,
          input.summary,
          input.sourceTool,
          input.sourceSessionId ?? null,
          input.modelName ?? null,
          input.userPromptSnippet ?? null,
          filesJson,
          input.gitCommitHash ?? null,
          input.diffStat ?? null,
          input.startedAt,
          input.endedAt,
          input.isManualEdited ? 1 : 0,
          input.rawRef ?? null,
          id
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO worklog_entries (
            id, project_id, title, summary, source_tool, source_session_id,
            model_name, user_prompt_snippet, changed_files_json, git_commit_hash,
            diff_stat, started_at, ended_at, is_manual_edited, raw_ref
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.projectId,
          input.title,
          input.summary,
          input.sourceTool,
          input.sourceSessionId ?? null,
          input.modelName ?? null,
          input.userPromptSnippet ?? null,
          filesJson,
          input.gitCommitHash ?? null,
          input.diffStat ?? null,
          input.startedAt,
          input.endedAt,
          input.isManualEdited ? 1 : 0,
          input.rawRef ?? null
        );
    }

    this.syncProjectLatestSnapshot(input.projectId);
    const saved = this.db
      .prepare('SELECT * FROM worklog_entries WHERE id = ?')
      .get(id) as unknown as RawWorklogRow;
    return mapWorklog(saved);
  }

  updateEntryManual(
    entryId: string,
    patch: { title?: string; summary?: string }
  ): WorklogEntry | null {
    const existing = this.db
      .prepare('SELECT * FROM worklog_entries WHERE id = ?')
      .get(entryId) as unknown as RawWorklogRow | undefined;
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE worklog_entries
         SET title = ?, summary = ?, is_manual_edited = 1
         WHERE id = ?`
      )
      .run(
        patch.title ?? existing.title,
        patch.summary ?? existing.summary,
        entryId
      );

    this.syncProjectLatestSnapshot(existing.project_id);
    const updated = this.db
      .prepare('SELECT * FROM worklog_entries WHERE id = ?')
      .get(entryId) as unknown as RawWorklogRow;
    return mapWorklog(updated);
  }

  deleteEntry(entryId: string): boolean {
    const existing = this.db
      .prepare('SELECT project_id FROM worklog_entries WHERE id = ?')
      .get(entryId) as { project_id: string } | undefined;
    if (!existing) return false;
    const res = this.db.prepare('DELETE FROM worklog_entries WHERE id = ?').run(entryId);
    this.syncProjectLatestSnapshot(existing.project_id);
    return res.changes > 0;
  }

  private syncProjectLatestSnapshot(projectId: string): void {
    const latest = this.getLatestEntry(projectId);
    if (!latest) {
      this.db
        .prepare(
          `UPDATE projects SET
            last_updated_at = NULL, last_title = NULL, last_summary = NULL,
            last_source = NULL, last_files_json = NULL
           WHERE id = ?`
        )
        .run(projectId);
      return;
    }

    this.db
      .prepare(
        `UPDATE projects SET
          last_updated_at = ?, last_title = ?, last_summary = ?,
          last_source = ?, last_files_json = ?
         WHERE id = ?`
      )
      .run(
        latest.endedAt,
        latest.title,
        latest.summary,
        latest.sourceTool,
        JSON.stringify(latest.changedFiles),
        projectId
      );
  }

  getLlmSettings(): LlmSettings {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = 'llm_config'")
      .get() as { value: string } | undefined;
    const defaults: LlmSettings = {
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
    };
    return row ? { ...defaults, ...safeParseJson<Partial<LlmSettings>>(row.value, {}) } : defaults;
  }

  saveLlmSettings(settings: LlmSettings): LlmSettings {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('llm_config', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(settings));
    return this.getLlmSettings();
  }

  getUiSettings(): UiSettings {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = 'ui_config'")
      .get() as { value: string } | undefined;
    const defaults: UiSettings = { theme: 'dark' };
    if (!row) return defaults;
    const parsed = safeParseJson<Partial<UiSettings>>(row.value, {});
    return { theme: parsed.theme === 'light' ? 'light' : 'dark' };
  }

  saveUiSettings(settings: UiSettings): UiSettings {
    const normalized: UiSettings = {
      theme: settings.theme === 'light' ? 'light' : 'dark',
    };
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('ui_config', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(normalized));
    return this.getUiSettings();
  }

  getIntegrationSettings(): IntegrationSettings {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE key = 'integration_config'")
      .get() as { value: string } | undefined;
    const defaults: IntegrationSettings = {
      quotaFloatLinkedStart: false,
      quotaFloatExePath: '',
    };
    return row
      ? { ...defaults, ...safeParseJson<Partial<IntegrationSettings>>(row.value, {}) }
      : defaults;
  }

  saveIntegrationSettings(patch: Partial<IntegrationSettings>): IntegrationSettings {
    const current = this.getIntegrationSettings();
    const next: IntegrationSettings = {
      quotaFloatLinkedStart:
        typeof patch.quotaFloatLinkedStart === 'boolean'
          ? patch.quotaFloatLinkedStart
          : current.quotaFloatLinkedStart,
      quotaFloatExePath:
        typeof patch.quotaFloatExePath === 'string'
          ? patch.quotaFloatExePath.trim()
          : current.quotaFloatExePath,
    };
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('integration_config', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(JSON.stringify(next));
    return this.getIntegrationSettings();
  }
}
