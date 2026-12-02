import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'AIWorklog';

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  openFloating: boolean;
  command: string | null;
}

export interface RegExecutor {
  query(key: string, valueName: string): Promise<string | null>;
  set(key: string, valueName: string, data: string): Promise<void>;
  remove(key: string, valueName: string): Promise<void>;
}

const windowsRegExecutor: RegExecutor = {
  async query(key, valueName) {
    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        ['query', key, '/v', valueName],
        { windowsHide: true, timeout: 4000 }
      );
      const line = stdout
        .split(/\r?\n/)
        .find((l) => l.trim().startsWith(valueName));
      if (!line) return null;
      const match = line.match(/REG_\w+\s+(.+)$/);
      return match ? match[1].trim() : null;
    } catch {
      return null;
    }
  },
  async set(key, valueName, data) {
    await execFileAsync(
      'reg.exe',
      ['add', key, '/v', valueName, '/t', 'REG_SZ', '/d', data, '/f'],
      { windowsHide: true, timeout: 4000 }
    );
  },
  async remove(key, valueName) {
    try {
      await execFileAsync(
        'reg.exe',
        ['delete', key, '/v', valueName, '/f'],
        { windowsHide: true, timeout: 4000 }
      );
    } catch {
      // ignore if value already absent
    }
  },
};

export function buildAutostartCommand(rootDir: string, openFloating: boolean): string {
  const vbsPath = path.join(rootDir, 'Start-Hidden.vbs');
  return openFloating
    ? `wscript.exe "${vbsPath}" /floating`
    : `wscript.exe "${vbsPath}"`;
}

/**
 * Query whether AI Worklog is registered in Windows user Run startup registry.
 */
export async function getAutostartStatus(
  rootDir: string,
  executor: RegExecutor = windowsRegExecutor,
  platform: NodeJS.Platform = process.platform
): Promise<AutostartStatus> {
  if (platform !== 'win32') {
    return { supported: false, enabled: false, openFloating: false, command: null };
  }
  const cmd = await executor.query(RUN_KEY, VALUE_NAME);
  return {
    supported: true,
    enabled: Boolean(cmd),
    openFloating: Boolean(cmd && cmd.toLowerCase().includes('/floating')),
    command: cmd,
  };
}

/**
 * Enable or disable Windows user Run startup entry for AI Worklog.
 */
export async function setAutostartStatus(
  rootDir: string,
  options: { enabled: boolean; openFloating?: boolean },
  executor: RegExecutor = windowsRegExecutor,
  platform: NodeJS.Platform = process.platform
): Promise<AutostartStatus> {
  if (platform !== 'win32') {
    return { supported: false, enabled: false, openFloating: false, command: null };
  }

  if (!options.enabled) {
    await executor.remove(RUN_KEY, VALUE_NAME);
    return { supported: true, enabled: false, openFloating: false, command: null };
  }

  const openFloating = options.openFloating ?? true;
  const cmd = buildAutostartCommand(rootDir, openFloating);
  await executor.set(RUN_KEY, VALUE_NAME, cmd);
  return {
    supported: true,
    enabled: true,
    openFloating,
    command: cmd,
  };
}
