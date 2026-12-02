import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { AntigravityAdapter } from '../src/adapters/antigravityAdapter.ts';
import { CodexAdapter } from '../src/adapters/codexAdapter.ts';
import { CursorAdapter } from '../src/adapters/cursorAdapter.ts';
import { fileUriToPath, matchProjectPath } from '../src/utils/paths.ts';

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-worklog-test-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe('Path matching and URI decoding', () => {
  it('decodes percent-encoded Windows file URIs and matches exact/child/parent paths', () => {
    const decoded = fileUriToPath('file:///c%3A/Workspace/sample-repo');
    assert.ok(decoded);
    assert.equal(matchProjectPath(decoded, 'C:\\Workspace\\sample-repo'), 'exact');
    assert.equal(
      matchProjectPath('C:\\Workspace\\sample-repo\\packages\\cli', 'C:\\Workspace\\sample-repo'),
      'child'
    );
    assert.equal(
      matchProjectPath('C:\\Workspace', 'C:\\Workspace\\sample-repo'),
      'parent'
    );
  });
});

describe('AI/IDE Session Adapters', () => {
  it('CodexAdapter parses rollout jsonl and strips environment context', async () => {
    await withTempDir(async (dir) => {
      const sessDir = path.join(dir, '2026', '12', '02');
      await fs.mkdir(sessDir, { recursive: true });
      const projectPath = 'C:\\Workspace\\demo-app';

      const lines = [
        JSON.stringify({
          timestamp: '2026-12-02T05:00:00.000Z',
          type: 'session_meta',
          payload: { session_id: 'codex-sess-1', cwd: projectPath },
        }),
        JSON.stringify({
          timestamp: '2026-12-02T05:00:01.000Z',
          type: 'turn_context',
          payload: { model: 'gpt-6-codex' },
        }),
        JSON.stringify({
          timestamp: '2026-12-02T05:00:02.000Z',
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'user',
            content: [
              {
                type: 'input_text',
                text: '<environment_context><cwd>C:\\demo</cwd></environment_context>\n请帮我修复登录 Token 刷新失败的问题',
              },
            ],
          },
        }),
        JSON.stringify({
          timestamp: '2026-12-02T05:03:00.000Z',
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: '已修复 auth/refresh.ts 中的并发锁竞态问题，并补充了单测。',
              },
            ],
          },
        }),
      ];

      await fs.writeFile(path.join(sessDir, 'rollout-demo.jsonl'), lines.join('\n'), 'utf-8');
      const adapter = new CodexAdapter(dir);
      const results = await adapter.scanForProject(projectPath);

      assert.equal(results.length, 1);
      assert.equal(results[0].tool, 'codex');
      assert.equal(results[0].sessionId, 'codex-sess-1');
      assert.equal(results[0].modelName, 'gpt-6-codex');
      assert.equal(results[0].userPrompt, '请帮我修复登录 Token 刷新失败的问题');
      assert.match(results[0].assistantSummary || '', /auth\/refresh\.ts/);
    });
  });

  it('AntigravityAdapter reads conversation_summaries.db and brain walkthrough', async () => {
    await withTempDir(async (dir) => {
      const dbPath = path.join(dir, 'conversation_summaries.db');
      const brainDir = path.join(dir, 'brain', 'ag-conv-1');
      await fs.mkdir(brainDir, { recursive: true });
      await fs.writeFile(
        path.join(brainDir, 'walkthrough.md'),
        '# 完成多端适配\n实现了本地看板与 SQLite 同步。',
        'utf-8'
      );

      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          preview TEXT,
          last_modified_time TEXT,
          workspace_uris TEXT,
          last_user_input_time TEXT,
          raw_summary TEXT
        );
        CREATE TABLE conversations_fts (
          conversation_id TEXT,
          chunk_index INTEGER,
          title TEXT,
          user_body TEXT,
          agent_body TEXT
        );
      `);
      db.prepare(
        `INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'ag-conv-1',
        'Build AI Worklog',
        'preview',
        '2026-12-02 06:30:00+00:00',
        JSON.stringify(['file:///c%3A/Workspace/ai-worklog']),
        '2026-12-02 06:29:00+00:00',
        null
      );
      db.prepare(`INSERT INTO conversations_fts VALUES (?, ?, ?, ?, ?)`).run(
        'ag-conv-1',
        0,
        'Build AI Worklog',
        '新建一个 AI 工作记录项目',
        '已完成项目初始化'
      );
      db.close();

      const adapter = new AntigravityAdapter(dir);
      const results = await adapter.scanForProject('C:\\Workspace\\ai-worklog');

      assert.equal(results.length, 1);
      assert.equal(results[0].tool, 'antigravity');
      assert.equal(results[0].matchKind, 'exact');
      assert.match(results[0].assistantSummary || '', /本地看板与 SQLite 同步/);
      assert.equal(results[0].userPrompt, '新建一个 AI 工作记录项目');
    });
  });

  it('CursorAdapter reads workspace.json and state.vscdb composerData', async () => {
    await withTempDir(async (dir) => {
      const wsDir = path.join(dir, 'abc123');
      await fs.mkdir(wsDir, { recursive: true });
      await fs.writeFile(
        path.join(wsDir, 'workspace.json'),
        JSON.stringify({ folder: 'file:///c%3A/Workspace/my-game' }),
        'utf-8'
      );

      const db = new DatabaseSync(path.join(wsDir, 'state.vscdb'));
      db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);');
      db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
        'composer.composerData',
        JSON.stringify({
          allComposers: [
            {
              composerId: 'comp-99',
              name: '重构角色跳跃物理手感',
              subtitle: '调整重力曲线与土狼时间参数',
              lastUpdatedAt: Date.parse('2026-12-02T04:00:00.000Z'),
            },
          ],
        })
      );
      db.close();

      const adapter = new CursorAdapter(dir);
      const results = await adapter.scanForProject('C:\\Workspace\\my-game');

      assert.equal(results.length, 1);
      assert.equal(results[0].tool, 'cursor');
      assert.equal(results[0].title, '重构角色跳跃物理手感');
      assert.match(results[0].assistantSummary || '', /重力曲线/);
    });
  });
});
