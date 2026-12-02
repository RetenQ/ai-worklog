import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAutostartCommand,
  getAutostartStatus,
  setAutostartStatus,
  type RegExecutor,
} from '../src/system/autostart.ts';

class MemoryRegExecutor implements RegExecutor {
  public store = new Map<string, string>();

  async query(key: string, valueName: string): Promise<string | null> {
    return this.store.get(`${key}::${valueName}`) ?? null;
  }

  async set(key: string, valueName: string, data: string): Promise<void> {
    this.store.set(`${key}::${valueName}`, data);
  }

  async remove(key: string, valueName: string): Promise<void> {
    this.store.delete(`${key}::${valueName}`);
  }
}

describe('Windows Autostart Registry Manager', () => {
  it('writes, reads, and removes the Run registry entry cleanly', async () => {
    const reg = new MemoryRegExecutor();
    const root = 'C:\\Workspace\\ai-worklog';

    const initial = await getAutostartStatus(root, reg, 'win32');
    assert.equal(initial.supported, true);
    assert.equal(initial.enabled, false);

    const enabledWithFloat = await setAutostartStatus(
      root,
      { enabled: true, openFloating: true },
      reg,
      'win32'
    );
    assert.equal(enabledWithFloat.enabled, true);
    assert.equal(enabledWithFloat.openFloating, true);
    assert.equal(enabledWithFloat.command, buildAutostartCommand(root, true));

    const queried = await getAutostartStatus(root, reg, 'win32');
    assert.equal(queried.enabled, true);
    assert.equal(queried.openFloating, true);

    const backgroundOnly = await setAutostartStatus(
      root,
      { enabled: true, openFloating: false },
      reg,
      'win32'
    );
    assert.equal(backgroundOnly.openFloating, false);

    const disabled = await setAutostartStatus(root, { enabled: false }, reg, 'win32');
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.command, null);
  });
});
