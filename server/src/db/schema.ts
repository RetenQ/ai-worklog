import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Initialize the local SQLite database using Node 24's built-in node:sqlite.
 */
export function openDatabase(dbPath: string): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      canonical_key TEXT NOT NULL UNIQUE,
      is_git_repo INTEGER NOT NULL DEFAULT 0,
      git_branch TEXT,
      last_updated_at TEXT,
      last_title TEXT,
      last_summary TEXT,
      last_source TEXT,
      last_files_json TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      watch_enabled INTEGER NOT NULL DEFAULT 1,
      export_worklog_file INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS worklog_entries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      source_tool TEXT NOT NULL,
      source_session_id TEXT,
      model_name TEXT,
      user_prompt_snippet TEXT,
      changed_files_json TEXT NOT NULL DEFAULT '[]',
      git_commit_hash TEXT,
      diff_stat TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      is_manual_edited INTEGER NOT NULL DEFAULT 0,
      raw_ref TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_worklog_project_ended
      ON worklog_entries(project_id, ended_at DESC);

    CREATE INDEX IF NOT EXISTS idx_worklog_session
      ON worklog_entries(project_id, source_tool, source_session_id);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Safe migration for existing databases created before 'pinned' column existed
  const cols = db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'pinned')) {
    db.exec('ALTER TABLE projects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;');
  }

  return db;
}
