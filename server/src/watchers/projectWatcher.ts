import chokidar, { type FSWatcher } from 'chokidar';
import path from 'node:path';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.vite',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  'Library',
  'Temp',
  'Logs',
  'obj',
  'bin',
  '.ai-worklog',
]);

interface WatchEntry {
  watcher: FSWatcher;
  pendingFiles: Set<string>;
  timer: NodeJS.Timeout | null;
}

export type WatchCallback = (projectId: string, changedRelPaths: string[]) => void;

/**
 * Manages debounced filesystem watchers for registered project folders.
 */
export class ProjectWatcherManager {
  private readonly watchers = new Map<string, WatchEntry>();
  private readonly debounceMs: number;
  private readonly onBatch: WatchCallback;

  constructor(onBatch: WatchCallback, debounceMs = 5000) {
    this.onBatch = onBatch;
    this.debounceMs = debounceMs;
  }

  startWatching(projectId: string, projectPath: string): void {
    this.stopWatching(projectId);

    const watcher = chokidar.watch(projectPath, {
      ignoreInitial: true,
      persistent: true,
      depth: 6,
      awaitWriteFinish: {
        stabilityThreshold: 500,
        pollInterval: 100,
      },
      ignored: (targetPath: string) => {
        const rel = path.relative(projectPath, targetPath);
        if (!rel) return false;
        const segments = rel.split(path.sep);
        return segments.some((seg) => IGNORED_DIRS.has(seg));
      },
    });

    const entry: WatchEntry = {
      watcher,
      pendingFiles: new Set<string>(),
      timer: null,
    };

    const recordEvent = (filePath: string) => {
      const rel = path.relative(projectPath, filePath).replace(/\\/g, '/');
      if (!rel || rel === 'WORKLOG.md') return;
      entry.pendingFiles.add(rel);
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        const files = Array.from(entry.pendingFiles);
        entry.pendingFiles.clear();
        entry.timer = null;
        if (files.length > 0) {
          this.onBatch(projectId, files);
        }
      }, this.debounceMs);
    };

    watcher.on('add', recordEvent);
    watcher.on('change', recordEvent);
    watcher.on('unlink', recordEvent);
    watcher.on('error', () => {
      // ignore transient Windows permission or watched-dir errors
    });

    this.watchers.set(projectId, entry);
  }

  async stopWatching(projectId: string): Promise<void> {
    const existing = this.watchers.get(projectId);
    if (!existing) return;
    if (existing.timer) clearTimeout(existing.timer);
    this.watchers.delete(projectId);
    await existing.watcher.close();
  }

  async closeAll(): Promise<void> {
    const ids = Array.from(this.watchers.keys());
    await Promise.all(ids.map((id) => this.stopWatching(id)));
  }
}
