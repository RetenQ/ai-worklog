import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

/**
 * Open a SQLite database strictly in read-only mode, returning null if unavailable or locked.
 */
export function withReadOnlySqlite<T>(dbPath: string, fn: (db: DatabaseSync) => T): T | null {
  if (!fs.existsSync(dbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    return fn(db);
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}
