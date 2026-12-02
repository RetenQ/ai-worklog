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

const AI_WORKLOG_PIPE = '\\\\.\\pipe\\ai-worklog-floating-ipc';

export type SuiteTarget = 'all' | 'worklog' | 'quotafloat';
export type SuiteAction = 'on' | 'off' | 'minimize' | 'restore';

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

/**
 * Send an IPC command ('SHOW' | 'HIDE' | 'STATUS') to the running AI Worklog PyQt5 floating widget.
 * Returns the reply text (e.g. 'VISIBLE' / 'HIDDEN') or null if unreachable.
 */
export async function sendWorklogFloatingIpc(
  command: 'SHOW' | 'HIDE' | 'STATUS'
): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  return new Promise<string | null>((resolve) => {
    const client = net.createConnection(AI_WORKLOG_PIPE);
    let reply = '';
    const timer = setTimeout(() => {
      client.destroy();
      resolve(null);
    }, 800);

    client.on('connect', () => {
      client.write(`${command}\n`);
      if (command !== 'STATUS') {
        clearTimeout(timer);
        client.end();
        resolve('OK');
      }
    });

    client.on('data', (chunk) => {
      reply += chunk.toString('utf-8');
      if (reply.includes('\n')) {
        clearTimeout(timer);
        client.end();
        resolve(reply.trim());
      }
    });

    client.on('end', () => {
      clearTimeout(timer);
      resolve(reply.trim() || 'OK');
    });

    client.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

/**
 * Check whether QuotaFloat currently has a visible top-level window by enumerating its PIDs
 * (avoids fragile Unicode window-title matching).
 */
async function isQuotaFloatWindowVisible(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const ps = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class QfVis {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  public static bool HasVisibleWindow(uint targetPid) {
    bool found = false;
    EnumWindows((h, _) => {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid == targetPid && IsWindowVisible(h) && GetWindowTextLength(h) > 0) {
        found = true;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$procs = Get-Process -Name "QuotaFloat" -ErrorAction SilentlyContinue
$anyVisible = $false
foreach ($p in $procs) {
  if ([QfVis]::HasVisibleWindow([uint32]$p.Id)) {
    $anyVisible = $true
    break
  }
}
Write-Output $anyVisible
`;
  try {
    const stdout = await runPowerShellEncoded(ps, 4000);
    return stdout.trim().toLowerCase() === 'true';
  } catch {
    return false;
  }
}

/**
 * Minimize QuotaFloat to its system tray by posting WM_CLOSE to its visible window
 * (QuotaFloat intercepts Closing when !app.Exiting and calls ToTray()).
 */
async function minimizeQuotaFloatToTray(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class QfMin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public static bool MinimizePid(uint targetPid) {
    bool sent = false;
    EnumWindows((h, _) => {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid == targetPid && IsWindowVisible(h) && GetWindowTextLength(h) > 0) {
        PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero);
        sent = true;
      }
      return true;
    }, IntPtr.Zero);
    return sent;
  }
}
"@
$procs = Get-Process -Name "QuotaFloat" -ErrorAction SilentlyContinue
$ok = $false
foreach ($p in $procs) {
  if ([QfMin]::MinimizePid([uint32]$p.Id)) { $ok = $true }
}
if ($ok) { Write-Output "OK" }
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
  const [floatStat, qfStat, ipcVis, qfVisible] = await Promise.all([
    getFloatingStatus(options.rootDir),
    getQuotaFloatStatus({ exePathOverride: options.quotaFloatExePath }),
    sendWorklogFloatingIpc('STATUS'),
    isQuotaFloatWindowVisible(),
  ]);

  return {
    worklogFloating: {
      running: floatStat.running,
      visible: floatStat.running && ipcVis === 'VISIBLE',
      pid: floatStat.pid,
    },
    quotaFloat: {
      installed: qfStat.installed,
      running: qfStat.running,
      visible: qfStat.running && qfVisible,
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

  // Brief wait so window visibility/process state reflects the transition
  await new Promise((r) => setTimeout(r, 250));
  return getSuiteStatus({ rootDir, quotaFloatExePath });
}
