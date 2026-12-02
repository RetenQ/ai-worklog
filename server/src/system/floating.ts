import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function isProcessAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readFloatingPid(pidFile: string): Promise<number | null> {
  try {
    const raw = await fs.readFile(pidFile, 'utf-8');
    const pid = Number(raw.trim());
    return isProcessAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

async function resolvePythonGuiExecutable(): Promise<{ exe: string; extraPath?: string }> {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('where.exe', ['python'], {
        windowsHide: true,
        timeout: 3000,
      });
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.includes('WindowsApps') && !candidates.includes(trimmed)) {
          candidates.push(trimmed);
        }
      }
    } catch {
      // ignore
    }
    const common = [
      path.join(os.homedir(), 'anaconda3', 'python.exe'),
      path.join(os.homedir(), 'miniconda3', 'python.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'anaconda3', 'python.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'miniconda3', 'python.exe'),
      'C:\\ProgramData\\anaconda3\\python.exe',
    ];
    for (const c of common) {
      if (!candidates.includes(c)) candidates.push(c);
    }
  } else {
    candidates.push('python3', 'python');
  }

  for (const py of candidates) {
    const pyDir = path.dirname(py);
    const libBin = path.join(pyDir, 'Library', 'bin');
    const env = {
      ...process.env,
      PATH: `${pyDir}${path.delimiter}${libBin}${path.delimiter}${process.env.PATH || ''}`,
    };
    try {
      await execFileAsync(py, ['-c', 'import PyQt5.QtWidgets'], {
        windowsHide: true,
        timeout: 4000,
        env,
      });
      const pyw = path.join(pyDir, 'pythonw.exe');
      const hasPyw = await fs
        .stat(pyw)
        .then(() => true)
        .catch(() => false);
      return {
        exe: hasPyw ? pyw : py,
        extraPath: `${pyDir}${path.delimiter}${libBin}`,
      };
    } catch {
      // try next candidate
    }
  }

  return { exe: 'python' };
}

export async function getFloatingStatus(rootDir: string): Promise<{ running: boolean; pid: number | null }> {
  const pid = await readFloatingPid(path.join(rootDir, 'data', 'floating.pid'));
  return { running: pid !== null, pid };
}

export async function launchFloatingWidget(
  rootDir: string,
  port: number
): Promise<{ running: boolean; pid: number | null; started: boolean }> {
  const pidFile = path.join(rootDir, 'data', 'floating.pid');
  const existingPid = await readFloatingPid(pidFile);
  if (existingPid !== null) {
    // Still run floating_widget.py briefly so IPC notifies the existing instance to show/raise
    const scriptPath = path.join(rootDir, 'desktop', 'floating_widget.py');
    const resolved = await resolvePythonGuiExecutable();
    const env = resolved.extraPath
      ? { ...process.env, PATH: `${resolved.extraPath}${path.delimiter}${process.env.PATH || ''}` }
      : process.env;
    const ping = spawn(resolved.exe, [scriptPath, '--port', String(port)], {
      cwd: rootDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env,
    });
    ping.unref();
    return { running: true, pid: existingPid, started: false };
  }

  const scriptPath = path.join(rootDir, 'desktop', 'floating_widget.py');
  const resolved = await resolvePythonGuiExecutable();
  const env = resolved.extraPath
    ? { ...process.env, PATH: `${resolved.extraPath}${path.delimiter}${process.env.PATH || ''}` }
    : process.env;

  const child = spawn(resolved.exe, [scriptPath, '--port', String(port)], {
    cwd: rootDir,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env,
  });
  child.unref();

  return { running: true, pid: child.pid ?? null, started: true };
}

export async function closeFloatingWidget(rootDir: string): Promise<{ running: boolean }> {
  const pidFile = path.join(rootDir, 'data', 'floating.pid');
  const pid = await readFloatingPid(pidFile);
  if (pid !== null) {
    try {
      if (process.platform === 'win32') {
        await execFileAsync('taskkill', ['/PID', String(pid), '/F'], {
          windowsHide: true,
          timeout: 4000,
        });
      } else {
        process.kill(pid, 'SIGTERM');
      }
    } catch {
      // ignore if already exited
    }
  }
  await fs.rm(pidFile, { force: true }).catch(() => {});
  return { running: false };
}
