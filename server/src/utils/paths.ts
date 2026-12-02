import path from 'node:path';

/**
 * Normalize a filesystem path for consistent Windows display and storage.
 */
export function normalizeFsPath(inputPath: string): string {
  const resolved = path.resolve(inputPath.trim());
  // Normalize Windows drive letter to uppercase for display consistency
  if (/^[a-zA-Z]:/.test(resolved)) {
    return resolved[0].toUpperCase() + resolved.slice(1);
  }
  return resolved;
}

/**
 * Canonical lowercase forward-slash key for reliable Windows path comparison.
 */
export function canonicalPathKey(inputPath: string): string {
  const normalized = path.resolve(inputPath.trim()).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/**
 * Convert a file:// URI (including percent-encoded Windows colons like file:///h%3A/...)
 * into a local filesystem path. Returns null if not a local file URI.
 */
export function fileUriToPath(uri: string): string | null {
  if (!uri || !uri.startsWith('file://')) return null;
  try {
    const url = new URL(uri);
    let pathname = decodeURIComponent(url.pathname);
    // On Windows, URL pathname for file:///H:/foo is /H:/foo
    if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(pathname)) {
      pathname = pathname.slice(1);
    }
    return normalizeFsPath(pathname);
  } catch {
    return null;
  }
}

export type PathMatchKind = 'exact' | 'child' | 'parent' | null;

/**
 * Determine relationship between an AI session's workspace path and a registered project path.
 * - 'exact': identical folder
 * - 'child': session ran inside a subfolder of the project
 * - 'parent': session ran in a parent folder containing the project
 */
export function matchProjectPath(sessionPath: string, projectPath: string): PathMatchKind {
  const s = canonicalPathKey(sessionPath);
  const p = canonicalPathKey(projectPath);
  if (!s || !p) return null;
  if (s === p) return 'exact';
  if (s.startsWith(`${p}/`)) return 'child';
  if (p.startsWith(`${s}/`)) return 'parent';
  return null;
}
