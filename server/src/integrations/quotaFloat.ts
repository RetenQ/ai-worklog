import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { withReadOnlySqlite } from '../adapters/sqliteHelper.js';

const execFileAsync = promisify(execFile);

export interface CodexQuotaSummary {
  plan: string | null;
  fiveHourRemaining: number | null;
  fiveHourResetAt: string | null;
  weekRemaining: number | null;
  weekResetAt: string | null;
  resetCredits: number | null;
  capturedAt: string | null;
}

export interface AntigravityGroupQuota {
  key: string;
  label: string;
  fiveHourRemaining: number | null;
  weekRemaining: number | null;
  fiveHourResetAt: string | null;
}

export interface AntigravityQuotaSummary {
  plan: string | null;
  groups: AntigravityGroupQuota[];
  capturedAt: string | null;
}

export interface QuotaFloatStatus {
  installed: boolean;
  running: boolean;
  exePath: string | null;
  dataDir: string;
  activeProvider: string | null;
  autoRefresh: boolean | null;
  codex: CodexQuotaSummary | null;
  antigravity: AntigravityQuotaSummary | null;
  recentDailyTokens: Array<{ day: string; tokens: number }>;
}

function defaultLocalAppData(): string {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

export function resolveQuotaFloatPaths(options?: {
  exePathOverride?: string;
  dataDirOverride?: string;
}): { exePath: string | null; dataDir: string } {
  const localAppData = defaultLocalAppData();
  const dataDir = options?.dataDirOverride || path.join(localAppData, 'QuotaFloat');

  const candidates = [
    options?.exePathOverride?.trim(),
    path.join(localAppData, 'Programs', 'QuotaFloat', 'QuotaFloat.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'QuotaFloat', 'QuotaFloat.exe'),
  ].filter((p): p is string => Boolean(p));

  const exePath = candidates.find((p) => fs.existsSync(p)) ?? null;
  return { exePath, dataDir };
}

function unixSecondsToIso(sec: number | null | undefined): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString();
}

export async function isQuotaFloatRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const { stdout } = await execFileAsync(
      'tasklist',
      ['/FI', 'IMAGENAME eq QuotaFloat.exe', '/NH'],
      { windowsHide: true, timeout: 3000 }
    );
    return stdout.toLowerCase().includes('quotafloat.exe');
  } catch {
    return false;
  }
}

/**
 * Read QuotaFloat installation, running status, and latest official quota snapshots (read-only).
 */
export async function getQuotaFloatStatus(options?: {
  exePathOverride?: string;
  dataDirOverride?: string;
}): Promise<QuotaFloatStatus> {
  const { exePath, dataDir } = resolveQuotaFloatPaths(options);
  const running = await isQuotaFloatRunning();

  let activeProvider: string | null = null;
  let autoRefresh: boolean | null = null;
  let lastCodexAccount: string | null = null;
  let lastAgAccount: string | null = null;

  try {
    const settingsRaw = await fsPromises.readFile(path.join(dataDir, 'settings.json'), 'utf-8');
    const settings = JSON.parse(settingsRaw) as Record<string, unknown>;
    if (typeof settings.ActiveProvider === 'string') activeProvider = settings.ActiveProvider;
    if (typeof settings.AutoRefresh === 'boolean') autoRefresh = settings.AutoRefresh;
    if (typeof settings.LastAccount === 'string') lastCodexAccount = settings.LastAccount;
    if (typeof settings.LastAntigravityAccount === 'string') {
      lastAgAccount = settings.LastAntigravityAccount;
    }
  } catch {
    // QuotaFloat settings.json optional
  }

  const dbPath = path.join(dataDir, 'usage.db');
  const dbSnapshot = withReadOnlySqlite(dbPath, (db) => {
    let codex: CodexQuotaSummary | null = null;
    let antigravity: AntigravityQuotaSummary | null = null;
    let recentDailyTokens: Array<{ day: string; tokens: number }> = [];

    try {
      const codexRow = (
        lastCodexAccount
          ? db
              .prepare('SELECT json FROM quotas WHERE account = ? ORDER BY time DESC LIMIT 1')
              .get(lastCodexAccount)
          : db.prepare('SELECT json FROM quotas ORDER BY time DESC LIMIT 1').get()
      ) as { json: string } | undefined;

      if (codexRow?.json) {
        const parsed = JSON.parse(codexRow.json) as {
          Plan?: string;
          CapturedAt?: string;
          FiveHour?: { Remaining?: number; Reset?: number };
          Week?: { Remaining?: number; Reset?: number };
          Resets?: { AvailableCount?: number };
        };
        codex = {
          plan: parsed.Plan ?? null,
          fiveHourRemaining:
            typeof parsed.FiveHour?.Remaining === 'number'
              ? Math.round(parsed.FiveHour.Remaining)
              : null,
          fiveHourResetAt: unixSecondsToIso(parsed.FiveHour?.Reset),
          weekRemaining:
            typeof parsed.Week?.Remaining === 'number' ? Math.round(parsed.Week.Remaining) : null,
          weekResetAt: unixSecondsToIso(parsed.Week?.Reset),
          resetCredits:
            typeof parsed.Resets?.AvailableCount === 'number'
              ? parsed.Resets.AvailableCount
              : null,
          capturedAt: parsed.CapturedAt ?? null,
        };
      }
    } catch {
      // quotas table may not exist in older versions
    }

    try {
      const agRow = (
        lastAgAccount
          ? db
              .prepare(
                'SELECT json FROM antigravity_quotas WHERE account = ? ORDER BY time DESC LIMIT 1'
              )
              .get(lastAgAccount)
          : db.prepare('SELECT json FROM antigravity_quotas ORDER BY time DESC LIMIT 1').get()
      ) as { json: string } | undefined;

      if (agRow?.json) {
        const parsed = JSON.parse(agRow.json) as {
          Plan?: string;
          CapturedAt?: string;
          Groups?: Array<{
            Key?: string;
            Label?: string;
            Disabled?: boolean;
            FiveHour?: { Remaining?: number; Reset?: number };
            Week?: { Remaining?: number };
          }>;
        };
        antigravity = {
          plan: parsed.Plan ?? null,
          capturedAt: parsed.CapturedAt ?? null,
          groups: (parsed.Groups ?? [])
            .filter((g) => !g.Disabled)
            .map((g) => ({
              key: g.Key || 'default',
              label: g.Label || g.Key || 'Model',
              fiveHourRemaining:
                typeof g.FiveHour?.Remaining === 'number'
                  ? Math.round(g.FiveHour.Remaining)
                  : null,
              weekRemaining:
                typeof g.Week?.Remaining === 'number' ? Math.round(g.Week.Remaining) : null,
              fiveHourResetAt: unixSecondsToIso(g.FiveHour?.Reset),
            })),
        };
      }
    } catch {
      // antigravity_quotas table optional
    }

    try {
      const rows = (
        lastCodexAccount
          ? db
              .prepare(
                'SELECT day, tokens FROM daily WHERE account = ? ORDER BY day DESC LIMIT 7'
              )
              .all(lastCodexAccount)
          : db.prepare('SELECT day, tokens FROM daily ORDER BY day DESC LIMIT 7').all()
      ) as Array<{ day: string; tokens: number }>;
      recentDailyTokens = rows;
    } catch {
      // daily table optional
    }

    return { codex, antigravity, recentDailyTokens };
  });

  return {
    installed: Boolean(exePath),
    running,
    exePath,
    dataDir,
    activeProvider,
    autoRefresh,
    codex: dbSnapshot?.codex ?? null,
    antigravity: dbSnapshot?.antigravity ?? null,
    recentDailyTokens: dbSnapshot?.recentDailyTokens ?? [],
  };
}

/**
 * Launch QuotaFloat (or restore its floating window if already running via its single-instance event).
 */
export async function launchQuotaFloat(exePathOverride?: string): Promise<{
  ok: boolean;
  running: boolean;
  message: string;
}> {
  const { exePath } = resolveQuotaFloatPaths({ exePathOverride });
  if (!exePath) {
    return {
      ok: false,
      running: false,
      message: '未检测到 QuotaFloat.exe，请先安装或手动指定可执行文件路径',
    };
  }

  const child = spawn(exePath, [], {
    cwd: path.dirname(exePath),
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  return {
    ok: true,
    running: true,
    message: '已启动/唤起 QuotaFloat 额度浮窗',
  };
}

/**
 * Stop running QuotaFloat processes when user explicitly requests linked shutdown.
 */
export async function stopQuotaFloat(): Promise<{ ok: boolean; running: boolean }> {
  if (process.platform === 'win32') {
    for (const img of ['QuotaFloat.exe', 'QuotaFloat.Launcher.exe']) {
      try {
        await execFileAsync('taskkill', ['/IM', img, '/F'], {
          windowsHide: true,
          timeout: 4000,
        });
      } catch {
        // ignore if process is not running
      }
    }
  }
  return { ok: true, running: await isQuotaFloatRunning() };
}
