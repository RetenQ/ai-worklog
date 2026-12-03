import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { AdapterHealth, DiscoveredActivity, SessionAdapter } from '../src/adapters/types.ts';
import { createApiRouter } from '../src/api/routes.ts';
import { WorklogRepository } from '../src/db/repository.ts';
import { openDatabase } from '../src/db/schema.ts';
import { WorklogSynthesizer } from '../src/engine/synthesizer.ts';
import { ProjectWatcherManager } from '../src/watchers/projectWatcher.ts';

class MockAdapter implements SessionAdapter {
  readonly id = 'codex' as const;
  readonly displayName = 'MockCodex';
  public activities: DiscoveredActivity[] = [];

  async getHealth(): Promise<AdapterHealth> {
    return {
      id: this.id,
      displayName: this.displayName,
      available: true,
      dataPath: '/mock',
      details: 'ok',
    };
  }

  async scanForProject(): Promise<DiscoveredActivity[]> {
    return this.activities;
  }
}

describe('WorklogSynthesizer and HTTP API', () => {
  it('correlates file changes with recent AI activity, falls back to file summary, and preserves manual edits', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-worklog-synth-'));
    const projectDir = path.join(tmpRoot, 'sample-proj');
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(path.join(projectDir, 'app.ts'), 'console.log(1);\n', 'utf-8');

    const db = openDatabase(path.join(tmpRoot, 'worklog.db'));
    const repo = new WorklogRepository(db);
    const mockAdapter = new MockAdapter();
    mockAdapter.activities = [
      {
        tool: 'codex',
        sessionId: 'sess-alpha',
        projectPath: projectDir,
        matchKind: 'exact',
        timestamp: new Date().toISOString(),
        title: '新增导出接口',
        userPrompt: '给项目添加导出接口',
        assistantSummary: '已在 routes.ts 新增导出路由并返回 JSON。',
      },
    ];

    const synthesizer = new WorklogSynthesizer(repo, [mockAdapter]);
    const watcher = {
      startWatching: () => {},
      stopWatching: async () => {},
      closeAll: async () => {},
    } as unknown as ProjectWatcherManager;
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ repo, synthesizer, watcher }));

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // 1. Add project via API (should backfill from MockAdapter)
      const createRes = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: projectDir, exportWorklogFile: true }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as {
        project: { id: string; lastTitle: string; lastSource: string };
      };
      assert.equal(created.project.lastSource, 'codex');
      assert.equal(created.project.lastTitle, '新增导出接口');

      // Verify optional .ai-worklog/latest.json was written
      const exportedRaw = await fs.readFile(
        path.join(projectDir, '.ai-worklog', 'latest.json'),
        'utf-8'
      );
      assert.match(exportedRaw, /新增导出接口/);

      // 2. Simulate watch batch with no active AI session -> fallback to file summary
      mockAdapter.activities = [];
      const watchResult = await synthesizer.syncProject(created.project.id, {
        reason: 'watch',
        touchedFiles: ['src/worker.ts'],
      });
      assert.equal(watchResult.updated, true);
      assert.equal(watchResult.latestEntry?.sourceTool, 'git');
      assert.match(watchResult.latestEntry?.summary || '', /worker\.ts/);

      // 3. Edit entry manually and verify subsequent poll does not overwrite manual edits
      const editRes = await fetch(`${baseUrl}/api/logs/${watchResult.latestEntry!.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '人工确认：完成 Worker 重构' }),
      });
      assert.equal(editRes.status, 200);

      const listRes = await fetch(`${baseUrl}/api/projects`);
      const listJson = (await listRes.json()) as {
        projects: Array<{ lastTitle: string }>;
      };
      assert.equal(listJson.projects[0].lastTitle, '人工确认：完成 Worker 重构');

      // 4. Verify UI theme settings & manual project pinning order
      const uiDefaultRes = await fetch(`${baseUrl}/api/settings/ui`);
      assert.equal(uiDefaultRes.status, 200);
      assert.equal(((await uiDefaultRes.json()) as { theme: string }).theme, 'dark');

      const uiPutRes = await fetch(`${baseUrl}/api/settings/ui`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: 'light' }),
      });
      assert.equal(uiPutRes.status, 200);
      assert.equal(((await uiPutRes.json()) as { theme: string }).theme, 'light');

      const projectDir2 = path.join(tmpRoot, 'pinned-proj');
      await fs.mkdir(projectDir2, { recursive: true });
      const createRes2 = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: projectDir2 }),
      });
      assert.equal(createRes2.status, 201);
      const created2 = (await createRes2.json()) as { project: { id: string } };

      const pinRes = await fetch(`${baseUrl}/api/projects/${created2.project.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: true }),
      });
      assert.equal(pinRes.status, 200);

      const orderedRes = await fetch(`${baseUrl}/api/projects`);
      const ordered = (await orderedRes.json()) as {
        projects: Array<{ id: string; pinned: boolean }>;
      };
      assert.equal(ordered.projects[0].id, created2.project.id);
      assert.equal(ordered.projects[0].pinned, true);

      // 3b. Simulate background poll detecting a newer file edit in a non-Git folder
      await new Promise((r) => setTimeout(r, 40));
      const laterTs = new Date(Date.now() + 10_000);
      const laterFile = path.join(projectDir2, 'scene.ts');
      await fs.writeFile(laterFile, 'export const scene = 1;\n', 'utf-8');
      await fs.utimes(laterFile, laterTs, laterTs);

      const pollRes = await synthesizer.syncProject(created2.project.id, { reason: 'poll' });
      assert.equal(pollRes.updated, true);
      assert.match(pollRes.latestEntry?.summary || '', /scene\.ts/);

      // 5. Delete projects
      await fetch(`${baseUrl}/api/projects/${created2.project.id}`, { method: 'DELETE' });
      const delRes = await fetch(`${baseUrl}/api/projects/${created.project.id}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
    } finally {
      await watcher.closeAll();
      server.closeAllConnections();
      server.close();
      db.close();
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  });
});
