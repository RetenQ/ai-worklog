import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { getQuotaFloatStatus } from '../src/integrations/quotaFloat.ts';

describe('QuotaFloat Integration Bridge', () => {
  it('gracefully degrades when QuotaFloat is absent (independent mode)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-missing-'));
    try {
      const status = await getQuotaFloatStatus({
        exePathOverride: path.join(tmpDir, 'QuotaFloat.exe'),
        dataDirOverride: path.join(tmpDir, 'nonexistent'),
      });
      assert.equal(status.codex, null);
      assert.equal(status.antigravity, null);
      assert.deepEqual(status.recentDailyTokens, []);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('reads QuotaFloat usage.db and settings.json in read-only mode', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-mock-'));
    try {
      const fakeExe = path.join(tmpDir, 'QuotaFloat.exe');
      await fs.writeFile(fakeExe, '', 'utf-8');
      await fs.writeFile(
        path.join(tmpDir, 'settings.json'),
        JSON.stringify({
          ActiveProvider: 'antigravity',
          AutoRefresh: true,
          LastAccount: 'acc-codex-1',
          LastAntigravityAccount: 'acc-ag-1',
        }),
        'utf-8'
      );

      const db = new DatabaseSync(path.join(tmpDir, 'usage.db'));
      db.exec(`
        CREATE TABLE quotas (account TEXT, time INTEGER, json TEXT);
        CREATE TABLE antigravity_quotas (account TEXT, time INTEGER, json TEXT);
        CREATE TABLE daily (account TEXT, day TEXT, tokens INTEGER);
      `);
      db.prepare('INSERT INTO quotas VALUES (?, ?, ?)').run(
        'acc-codex-1',
        1796212584,
        JSON.stringify({
          Plan: 'plus',
          CapturedAt: '2026-12-02T11:56:24Z',
          FiveHour: { Remaining: 97, Reset: 1796228021 },
          Week: { Remaining: 88, Reset: 1796796093 },
          Resets: { AvailableCount: 2 },
        })
      );
      db.prepare('INSERT INTO antigravity_quotas VALUES (?, ?, ?)').run(
        'acc-ag-1',
        1796212289,
        JSON.stringify({
          Plan: 'Google AI Pro',
          CapturedAt: '2026-12-02T11:51:29Z',
          Groups: [
            {
              Key: 'gemini',
              Label: 'Gemini',
              Disabled: false,
              FiveHour: { Remaining: 95.4, Reset: 1796228931 },
              Week: { Remaining: 78.9 },
            },
          ],
        })
      );
      db.prepare('INSERT INTO daily VALUES (?, ?, ?)').run('acc-codex-1', '2026-12-01', 123456);
      db.close();

      const status = await getQuotaFloatStatus({
        exePathOverride: fakeExe,
        dataDirOverride: tmpDir,
      });

      assert.equal(status.installed, true);
      assert.equal(status.activeProvider, 'antigravity');
      assert.equal(status.codex?.fiveHourRemaining, 97);
      assert.equal(status.codex?.weekRemaining, 88);
      assert.equal(status.codex?.resetCredits, 2);
      assert.equal(status.antigravity?.plan, 'Google AI Pro');
      assert.equal(status.antigravity?.groups[0].fiveHourRemaining, 95);
      assert.equal(status.antigravity?.groups[0].weekRemaining, 79);
      assert.equal(status.recentDailyTokens[0].tokens, 123456);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
