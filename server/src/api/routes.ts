import express, { type Router } from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { WorklogRepository } from '../db/repository.js';
import type { WorklogSynthesizer } from '../engine/synthesizer.js';
import { testLlmConnection } from '../engine/llmSummarizer.js';
import type { ProjectWatcherManager } from '../watchers/projectWatcher.js';
import { inspectProjectGit } from '../watchers/gitInspector.js';
import { normalizeFsPath } from '../utils/paths.js';
import { getAutostartStatus, setAutostartStatus } from '../system/autostart.js';
import {
  closeFloatingWidget,
  getFloatingStatus,
  launchFloatingWidget,
} from '../system/floating.js';
import {
  getQuotaFloatStatus,
  launchQuotaFloat,
  stopQuotaFloat,
} from '../integrations/quotaFloat.js';
import {
  controlSuite,
  getSuiteStatus,
  type SuiteAction,
  type SuiteTarget,
} from '../integrations/suiteControl.js';

const execFileAsync = promisify(execFile);

export interface ApiDeps {
  repo: WorklogRepository;
  synthesizer: WorklogSynthesizer;
  watcher: ProjectWatcherManager;
  rootDir?: string;
  port?: number;
}

async function pickWindowsFolder(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = "选择要记录 AI 工作进度的项目文件夹"
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dlg.SelectedPath
}
`;
  try {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-STA', '-Command', script],
      { timeout: 120_000, windowsHide: false }
    );
    const chosen = stdout.trim();
    return chosen ? normalizeFsPath(chosen) : null;
  } catch {
    return null;
  }
}

/**
 * Create Express router for project management, worklogs, adapter health, and SSE updates.
 */
export function createApiRouter(deps: ApiDeps): Router {
  const { repo, synthesizer, watcher } = deps;
  const rootDir = deps.rootDir ?? process.cwd();
  const port = deps.port ?? Number(process.env.PORT || 3847);
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const onUpdated = (payload: unknown) => sendEvent('project-updated', payload);
    const onUiUpdated = (payload: unknown) => sendEvent('ui-settings-updated', payload);
    synthesizer.on('project-updated', onUpdated);
    synthesizer.on('ui-settings-updated', onUiUpdated);

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      synthesizer.off('project-updated', onUpdated);
      synthesizer.off('ui-settings-updated', onUiUpdated);
    });
  });

  router.get('/adapters/status', async (_req, res) => {
    const health = await synthesizer.getAdaptersHealth();
    res.json({ adapters: health });
  });

  router.post('/system/pick-folder', async (_req, res) => {
    const selected = await pickWindowsFolder();
    res.json({ path: selected });
  });

  router.post('/projects/scan-subdirs', async (req, res) => {
    const parentRaw = typeof req.body?.parentPath === 'string' ? req.body.parentPath.trim() : '';
    if (!parentRaw) {
      res.status(400).json({ error: '请提供父目录路径' });
      return;
    }
    const parentPath = normalizeFsPath(parentRaw);
    try {
      const stat = await fs.stat(parentPath);
      if (!stat.isDirectory()) {
        res.status(400).json({ error: '指定路径不是文件夹' });
        return;
      }
      const entries = await fs.readdir(parentPath, { withFileTypes: true });
      const existingPaths = new Set(repo.listProjects().map((p) => p.canonicalKey));

      const subdirs = await Promise.all(
        entries
          .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
          .map(async (e) => {
            const fullPath = path.join(parentPath, e.name);
            const alreadyAdded = Boolean(repo.getProjectByPath(fullPath));
            const isGit = await fs
              .stat(path.join(fullPath, '.git'))
              .then(() => true)
              .catch(() => false);
            return {
              name: e.name,
              path: fullPath,
              isGitRepo: isGit,
              alreadyAdded: alreadyAdded || existingPaths.has(fullPath.toLowerCase()),
            };
          })
      );

      res.json({ parentPath, subdirs: subdirs.sort((a, b) => a.name.localeCompare(b.name)) });
    } catch {
      res.status(404).json({ error: '目录不存在或无法读取' });
    }
  });

  router.get('/projects', (_req, res) => {
    res.json({ projects: repo.listProjects() });
  });

  router.post('/projects', async (req, res) => {
    const rawPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    if (!rawPath) {
      res.status(400).json({ error: '项目文件夹路径不能为空' });
      return;
    }

    const normalized = normalizeFsPath(rawPath);
    try {
      const stat = await fs.stat(normalized);
      if (!stat.isDirectory()) {
        res.status(400).json({ error: '所选路径不是有效的文件夹' });
        return;
      }
    } catch {
      res.status(404).json({ error: `文件夹不存在: ${normalized}` });
      return;
    }

    const existing = repo.getProjectByPath(normalized);
    if (existing) {
      res.status(409).json({ error: '该项目文件夹已在监控列表中', project: existing });
      return;
    }

    const git = await inspectProjectGit(normalized);
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : path.basename(normalized);

    const project = repo.createProject({
      name,
      path: normalized,
      isGitRepo: git.isGitRepo,
      gitBranch: git.branch,
      exportWorklogFile: Boolean(req.body?.exportWorklogFile),
    });

    if (project.watchEnabled) {
      watcher.startWatching(project.id, project.path);
    }

    const syncResult = await synthesizer.syncProject(project.id, { reason: 'added' });
    res.status(201).json(syncResult);
  });

  router.patch('/projects/:id', (req, res) => {
    const { id } = req.params;
    const existing = repo.getProject(id);
    if (!existing) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }

    const updated = repo.updateProjectMeta(id, {
      name: typeof req.body?.name === 'string' ? req.body.name.trim() : undefined,
      pinned: typeof req.body?.pinned === 'boolean' ? req.body.pinned : undefined,
      watchEnabled:
        typeof req.body?.watchEnabled === 'boolean' ? req.body.watchEnabled : undefined,
      exportWorklogFile:
        typeof req.body?.exportWorklogFile === 'boolean' ? req.body.exportWorklogFile : undefined,
    });

    if (updated) {
      if (updated.watchEnabled) {
        watcher.startWatching(updated.id, updated.path);
      } else {
        watcher.stopWatching(updated.id);
      }
      synthesizer.emit('project-updated', { project: updated });
    }

    res.json({ project: updated });
  });

  router.delete('/projects/:id', (req, res) => {
    const { id } = req.params;
    watcher.stopWatching(id);
    const ok = repo.deleteProject(id);
    if (!ok) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/projects/refresh-all', async (_req, res) => {
    const projects = repo.listProjects();
    for (const p of projects) {
      await synthesizer.syncProject(p.id, { reason: 'manual' }).catch(() => {});
    }
    res.json({ projects: repo.listProjects() });
  });

  router.post('/projects/:id/refresh', async (req, res) => {
    const { id } = req.params;
    const project = repo.getProject(id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const result = await synthesizer.syncProject(id, { reason: 'manual' });
    res.json(result);
  });

  router.post('/projects/:id/analyze', async (req, res) => {
    const { id } = req.params;
    const project = repo.getProject(id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const result = await synthesizer.analyzeLatestWithLlm(id);
    res.json(result);
  });

  router.post('/projects/:id/open-folder', async (req, res) => {
    const project = repo.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    if (process.platform === 'win32') {
      execFile('explorer.exe', [project.path], { windowsHide: false }, () => {});
    }
    res.json({ ok: true });
  });

  router.get('/projects/:id/logs', (req, res) => {
    const project = repo.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const logs = repo.listEntries(project.id, limit);
    res.json({ project, logs });
  });

  router.post('/projects/:id/logs', (req, res) => {
    const project = repo.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: '项目不存在' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!title && !summary) {
      res.status(400).json({ error: '请填写更新标题或内容说明' });
      return;
    }
    const now = new Date().toISOString();
    const entry = repo.upsertEntry({
      projectId: project.id,
      title: title || summary.slice(0, 60),
      summary: summary || title,
      sourceTool: 'manual',
      changedFiles: [],
      startedAt: now,
      endedAt: now,
      isManualEdited: true,
    });
    const refreshed = repo.getProject(project.id);
    synthesizer.emit('project-updated', { project: refreshed, latestEntry: entry });
    res.status(201).json({ entry, project: refreshed });
  });

  router.patch('/logs/:logId', (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : undefined;
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : undefined;
    const updated = repo.updateEntryManual(req.params.logId, { title, summary });
    if (!updated) {
      res.status(404).json({ error: '记录不存在' });
      return;
    }
    const project = repo.getProject(updated.projectId);
    synthesizer.emit('project-updated', { project, latestEntry: repo.getLatestEntry(updated.projectId) });
    res.json({ entry: updated, project });
  });

  router.delete('/logs/:logId', (req, res) => {
    const ok = repo.deleteEntry(req.params.logId);
    if (!ok) {
      res.status(404).json({ error: '记录不存在' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/settings/llm', (_req, res) => {
    const settings = repo.getLlmSettings();
    res.json({
      ...settings,
      apiKey: settings.apiKey ? `${settings.apiKey.slice(0, 4)}••••${settings.apiKey.slice(-4)}` : '',
      hasApiKey: Boolean(settings.apiKey),
    });
  });

  router.put('/settings/llm', (req, res) => {
    const current = repo.getLlmSettings();
    const nextKey =
      typeof req.body?.apiKey === 'string' && !req.body.apiKey.includes('••••')
        ? req.body.apiKey.trim()
        : current.apiKey;

    const saved = repo.saveLlmSettings({
      enabled: Boolean(req.body?.enabled),
      baseUrl:
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? req.body.baseUrl.trim()
          : current.baseUrl,
      apiKey: nextKey,
      model:
        typeof req.body?.model === 'string' && req.body.model.trim()
          ? req.body.model.trim()
          : current.model,
    });

    res.json({
      ...saved,
      apiKey: saved.apiKey ? `${saved.apiKey.slice(0, 4)}••••${saved.apiKey.slice(-4)}` : '',
      hasApiKey: Boolean(saved.apiKey),
    });
  });

  router.post('/settings/llm/test', async (req, res) => {
    const current = repo.getLlmSettings();
    const candidateKey =
      typeof req.body?.apiKey === 'string' && !req.body.apiKey.includes('••••')
        ? req.body.apiKey.trim()
        : current.apiKey;
    const result = await testLlmConnection({
      enabled: true,
      baseUrl:
        typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()
          ? req.body.baseUrl.trim()
          : current.baseUrl,
      apiKey: candidateKey,
      model:
        typeof req.body?.model === 'string' && req.body.model.trim()
          ? req.body.model.trim()
          : current.model,
    });
    res.json(result);
  });

  router.get('/settings/ui', (_req, res) => {
    res.json(repo.getUiSettings());
  });

  router.put('/settings/ui', (req, res) => {
    const theme = req.body?.theme === 'light' ? 'light' : 'dark';
    const saved = repo.saveUiSettings({ theme });
    synthesizer.emit('ui-settings-updated', saved);
    res.json(saved);
  });

  router.get('/settings/autostart', async (_req, res) => {
    const status = await getAutostartStatus(rootDir);
    res.json(status);
  });

  router.put('/settings/autostart', async (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const openFloating =
      typeof req.body?.openFloating === 'boolean' ? req.body.openFloating : true;
    const status = await setAutostartStatus(rootDir, { enabled, openFloating });
    res.json(status);
  });

  router.get('/system/floating', async (_req, res) => {
    const status = await getFloatingStatus(rootDir);
    res.json(status);
  });

  router.post('/system/floating', async (req, res) => {
    const action = req.body?.action === 'close' ? 'close' : 'open';
    if (action === 'close') {
      const result = await closeFloatingWidget(rootDir);
      res.json(result);
      return;
    }
    const result = await launchFloatingWidget(rootDir, port);
    res.json(result);
  });

  router.get('/integrations/quotafloat', async (_req, res) => {
    const config = repo.getIntegrationSettings();
    const status = await getQuotaFloatStatus({ exePathOverride: config.quotaFloatExePath });
    res.json({ ...status, config });
  });

  router.put('/integrations/quotafloat/config', (req, res) => {
    const saved = repo.saveIntegrationSettings({
      quotaFloatLinkedStart:
        typeof req.body?.quotaFloatLinkedStart === 'boolean'
          ? req.body.quotaFloatLinkedStart
          : undefined,
      quotaFloatExePath:
        typeof req.body?.quotaFloatExePath === 'string' ? req.body.quotaFloatExePath : undefined,
    });
    res.json(saved);
  });

  router.post('/integrations/quotafloat/launch', async (_req, res) => {
    const config = repo.getIntegrationSettings();
    const result = await launchQuotaFloat(config.quotaFloatExePath);
    res.status(result.ok ? 200 : 404).json(result);
  });

  router.post('/integrations/quotafloat/stop', async (_req, res) => {
    const result = await stopQuotaFloat();
    res.json(result);
  });

  router.get('/suite/status', async (_req, res) => {
    const config = repo.getIntegrationSettings();
    const status = await getSuiteStatus({
      rootDir,
      quotaFloatExePath: config.quotaFloatExePath,
    });
    res.json(status);
  });

  router.post('/suite/control', async (req, res) => {
    const rawTarget = req.body?.target;
    const rawAction = req.body?.action;
    const target: SuiteTarget =
      rawTarget === 'worklog' || rawTarget === 'quotafloat' ? rawTarget : 'all';
    const action: SuiteAction =
      rawAction === 'off' || rawAction === 'minimize' || rawAction === 'restore'
        ? rawAction
        : 'on';
    const config = repo.getIntegrationSettings();
    const status = await controlSuite({
      rootDir,
      port,
      target,
      action,
      quotaFloatExePath: config.quotaFloatExePath,
    });
    res.json(status);
  });

  return router;
}
