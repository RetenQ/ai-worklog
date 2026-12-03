import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db/schema.js';
import { WorklogRepository } from './db/repository.js';
import { CodexAdapter } from './adapters/codexAdapter.js';
import { AntigravityAdapter } from './adapters/antigravityAdapter.js';
import { CursorAdapter } from './adapters/cursorAdapter.js';
import { VsCodeAdapter } from './adapters/vscodeAdapter.js';
import { ClaudeAdapter } from './adapters/claudeAdapter.js';
import { ProjectWatcherManager } from './watchers/projectWatcher.js';
import { WorklogSynthesizer } from './engine/synthesizer.js';
import { createApiRouter } from './api/routes.js';
import { isQuotaFloatRunning, launchQuotaFloat } from './integrations/quotaFloat.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Works both when executed from server/src (tsx) and server/dist (node)
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PORT = Number(process.env.PORT || 3847);
const DB_PATH = process.env.WORKLOG_DB_PATH || path.join(ROOT_DIR, 'data', 'worklog.db');
const WEB_DIST_DIR = path.join(ROOT_DIR, 'web', 'dist');

export function createAppContext(dbPath = DB_PATH) {
  const db = openDatabase(dbPath);
  const repo = new WorklogRepository(db);
  const adapters = [
    new CodexAdapter(),
    new AntigravityAdapter(),
    new CursorAdapter(),
    new VsCodeAdapter(),
    new ClaudeAdapter(),
  ];
  const synthesizer = new WorklogSynthesizer(repo, adapters);
  const watcher = new ProjectWatcherManager((projectId, touchedFiles) => {
    void synthesizer.syncProject(projectId, { reason: 'watch', touchedFiles }).catch((err) => {
      console.error('[watcher] sync error:', err);
    });
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createApiRouter({ repo, synthesizer, watcher, rootDir: ROOT_DIR, port: PORT }));

  if (fs.existsSync(WEB_DIST_DIR)) {
    app.use(express.static(WEB_DIST_DIR));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
    });
  }

  return { db, repo, synthesizer, watcher, app };
}

async function main() {
  const { db, repo, synthesizer, watcher, app } = createAppContext();

  // Start watching all enabled projects on startup
  const projects = repo.listProjects();
  for (const project of projects) {
    if (project.watchEnabled && fs.existsSync(project.path)) {
      watcher.startWatching(project.id, project.path);
    }
  }

  const runPollCycle = () => {
    const active = repo.listProjects().filter((p) => p.watchEnabled && fs.existsSync(p.path));
    for (const p of active) {
      void synthesizer.syncProject(p.id, { reason: 'poll' }).catch(() => {});
    }
  };

  // Run an initial background poll 3s after startup to catch offline changes, then every 20s
  const initialPollTimer = setTimeout(runPollCycle, 3_000);
  const pollTimer = setInterval(runPollCycle, 20_000);

  const server = app.listen(PORT, '127.0.0.1', () => {
    console.log(`[ai-worklog] running at http://127.0.0.1:${PORT}`);
    console.log(`[ai-worklog] database: ${DB_PATH}`);
  });

  // Optional linked startup for QuotaFloat when enabled by user
  const integration = repo.getIntegrationSettings();
  if (integration.quotaFloatLinkedStart) {
    void isQuotaFloatRunning().then((running) => {
      if (!running) {
        return launchQuotaFloat(integration.quotaFloatExePath);
      }
      return null;
    }).catch(() => {});
  }

  const shutdown = async () => {
    clearTimeout(initialPollTimer);
    clearInterval(pollTimer);
    await watcher.closeAll();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  void main();
}
