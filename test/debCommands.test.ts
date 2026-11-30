import { describe, expect, it } from 'vitest';
import { DebProvider } from '../src/providers/deb.js';
import type { InstalledPackage } from '../src/core/types.js';

const installed: InstalledPackage = {
  name: 'linux-image-6.12.117+deb13-amd64',
  version: '6.12.117-1',
  architecture: 'amd64',
  kind: 'image',
  state: 'installed',
  kernelVersion: '6.12.117+deb13',
  flavor: 'amd64',
  utsRelease: '6.12.117+deb13-amd64',
};

const residual: InstalledPackage = {
  name: 'linux-image-6.1.0-54-amd64',
  version: '6.1.190-1',
  architecture: 'amd64',
  kind: 'image',
  state: 'residual',
  kernelVersion: '6.1.0-54',
  flavor: 'amd64',
};

describe('DebProvider command building', () => {
  it('splits installed packages and leftover config files', async () => {
    const provider = new DebProvider();
    const commands = await provider.removalCommands([installed, residual], {
      purge: false,
      dryRun: false,
    });
    expect(commands).toHaveLength(2);
    expect(commands[0]!.join(' ')).toMatch(/apt-get remove -y linux-image-6\.12\.117\+deb13-amd64/);
    expect(commands[1]!.join(' ')).toMatch(/dpkg --purge linux-image-6\.1\.0-54-amd64/);
  });

  it('adds --dry-run to every command in dry-run mode', async () => {
    const provider = new DebProvider();
    const commands = await provider.removalCommands([installed, residual], {
      purge: false,
      dryRun: true,
    });
    for (const command of commands) expect(command.join(' ')).toContain('--dry-run');
  });

  it('uses purge when the user chose purge mode', async () => {
    const provider = new DebProvider();
    const commands = await provider.removalCommands([installed], { purge: true, dryRun: false });
    expect(commands[0]!.join(' ')).toMatch(/apt-get purge -y/);
  });

  it('builds an autoremove command', async () => {
    const provider = new DebProvider();
    const command = await provider.autoremoveCommand!({ purge: true, dryRun: true });
    expect(command.join(' ')).toMatch(/apt-get autoremove -y --purge --dry-run|apt-get autoremove --dry-run -y --purge/);
  });
});
