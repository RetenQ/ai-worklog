import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import {
  closeFloatingWidget,
  getFloatingStatus,
  launchFloatingWidget,
} from '../system/floating.js';
import {
  getQuotaFloatStatus,
  isQuotaFloatRunning,
  launchQuotaFloat,
  stopQuotaFloat,
} from './quotaFloat.js';

const execFileAsync = promisify(execFile);

const AI_WORKLOG_WINDOW_TITLE = 'AI Worklog 悬浮窗';
const QUOTAFLOAT_WINDOW_TITLE = '额度浮窗';
const AI_WORKLOG_PIPE = '\\\\.\\pipe\\ai-worklog-floating-ipc';

export type SuiteTarget = 'all' | 'worklog' | 'quotafloat';
export type SuiteAction = 'on' | 'off' | 'minimize' | 'restore';

async function runPowerShellEncoded(script: string, timeout = 4000): Promise<string> {
  const full = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
  const encoded = Buffer.from(full, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell',
    ['-NoProfile', '-EncodedCommand', encoded],
    { windowsHide: true, timeout }
  );
  return stdout;
}

export interface SuiteStatus {
  worklogFloating: {
    running: boolean;
    visible: boolean;
    pid: number | null;
  };
  quotaFloat: {
    installed: boolean;
    running: boolean;
    visible: boolean;
  };
}

/**
 * Query Win32 top-level window visibility by exact window title.
 */
async function queryWindowsVisibility(titles: string[]): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  for (const t of titles) result[t] = false;
  if (process.platform !== 'win32' || titles.length === 0) return result;

  const escaped = titles.map((t) => `"${t.replace(/"/g, '')}"`).join(', ');
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SuiteWinApi {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);
}
"@
foreach ($title in @(${escaped})) {
  $h = [SuiteWinApi]::FindWindow($null, $title)
  $vis = ($h -ne [IntPtr]::Zero) -and [SuiteWinApi]::IsWindowVisible($h)
  Write-Output "$title=$vis"
}
`;
  try {
    const stdout = await runPowerShellEncoded(ps, 4000);
    for (const line of stdout.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim().toLowerCase() === 'true';
        result[key] = val;
      }
    }
  } catch {
    // ignore query failures
  }
  return result;
}

/**
 * Send an IPC command ('SHOW' | 'HIDE') to the running AI Worklog PyQt5 floating widget.
 */
export async function sendWorklogFloatingIpc(command: 'SHOW' | 'HIDE'): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  return new Promise<boolean>((resolve) => {
    const client = net.createConnection(AI_WORKLOG_PIPE);
    const timer = setTimeout(() => {
      client.destroy();
      resolve(false);
    }, 600);

    client.on('connect', () => {
      client.write(`${command}\n`, () => {
        clearTimeout(timer);
        client.end();
        resolve(true);
      });
    });

    client.on('error', () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

/**
 * Minimize QuotaFloat to its system tray by posting WM_CLOSE to its widget window
 * (QuotaFloat intercepts Closing when !app.Exiting and calls ToTray()).
 */
async function minimizeQuotaFloatToTray(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class QfMin {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
$h = [QfMin]::FindWindow($null, "${QUOTAFLOAT_WINDOW_TITLE}")
if ($h -ne [IntPtr]::Zero) {
  [QfMin]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
  Write-Output "OK"
}
`;
  try {
    const stdout = await runPowerShellEncoded(ps, 4000);
    return stdout.trim() === 'OK';
  } catch {
    return false;
  }
}

/**
 * Restore QuotaFloat from system tray via its single-instance EventWaitHandle ("Local\\QuotaFloat.Show").
 */
async function restoreQuotaFloatFromTray(exePathOverride?: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const ps = `
try {
  $ev = [System.Threading.EventWaitHandle]::OpenExisting("Local\\QuotaFloat.Show")
  $ev.Set() | Out-Null
  $ev.Dispose()
  Write-Output "SIGNALED"
} catch {
  Write-Output "MISS"
}
`;
  try {
    const stdout = await runPowerShellEncoded(ps, 3000);
    if (stdout.trim() === 'SIGNALED') return true;
  } catch {
    // fall through to launch
  }
  const launched = await launchQuotaFloat(exePathOverride);
  return launched.ok;
}

export async function getSuiteStatus(options: {
  rootDir: string;
  quotaFloatExePath?: string;
}): Promise<SuiteStatus> {
  const [floatStat, qfStat, visMap] = await Promise.all([
    getFloatingStatus(options.rootDir),
    getQuotaFloatStatus({ exePathOverride: options.quotaFloatExePath }),
    queryWindowsVisibility([AI_WORKLOG_WINDOW_TITLE, QUOTAFLOAT_WINDOW_TITLE]),
  ]);

  return {
    worklogFloating: {
      running: floatStat.running,
      visible: floatStat.running && Boolean(visMap[AI_WORKLOG_WINDOW_TITLE]),
      pid: floatStat.pid,
    },
    quotaFloat: {
      installed: qfStat.installed,
      running: qfStat.running,
      visible: qfStat.running && Boolean(visMap[QUOTAFLOAT_WINDOW_TITLE]),
    },
  };
}

/**
 * Execute a unified switch or minimize/restore command across AI Worklog & QuotaFloat.
 */
export async function controlSuite(options: {
  rootDir: string;
  port: number;
  target: SuiteTarget;
  action: SuiteAction;
  quotaFloatExePath?: string;
}): Promise<SuiteStatus> {
  const { rootDir, port, target, action, quotaFloatExePath } = options;
  const touchWorklog = target === 'all' || target === 'worklog';
  const touchQuota = target === 'all' || target === 'quotafloat';

  if (touchWorklog) {
    if (action === 'on' || action === 'restore') {
      const sent = await sendWorklogFloatingIpc('SHOW');
      if (!sent) {
        await launchFloatingWidget(rootDir, port);
      }
    } else if (action === 'minimize') {
      await sendWorklogFloatingIpc('HIDE');
    } else if (action === 'off') {
      await closeFloatingWidget(rootDir);
    }
  }

  if (touchQuota) {
    if (action === 'on') {
      await launchQuotaFloat(quotaFloatExePath);
    } else if (action === 'restore') {
      const running = await isQuotaFloatRunning();
      if (running) {
        await restoreQuotaFloatFromTray(quotaFloatExePath);
      } else {
        await launchQuotaFloat(quotaFloatExePath);
      }
    } else if (action === 'minimize') {
      const running = await isQuotaFloatRunning();
      if (running) {
        await minimizeQuotaFloatToTray();
      }
    } else if (action === 'off') {
      await stopQuotaFloat();
    }
  }

  // Brief wait so Win32 window visibility/process state reflects the transition
  await new Promise((r) => setTimeout(r, 250));
  return getSuiteStatus({ rootDir, quotaFloatExePath });
}
