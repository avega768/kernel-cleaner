import { describe, expect, it } from 'vitest';
import { Remover } from '../src/core/remover.js';
import { DemoProvider, defaultDemoData } from '../src/providers/demo.js';
import { buildKernelEntries } from '../src/core/model.js';
import type { InstalledPackage, PackageManager } from '../src/core/types.js';

function kernelPackages(id: string): InstalledPackage[] {
  const entries = buildKernelEntries(defaultDemoData(), '6.12.118+deb13-amd64', {
    keepNewest: 0,
    protectRunning: false,
  });
  return entries.find((e) => e.id === id)!.packages;
}

describe('Remover foreground mode', () => {
  it('hands the terminal over and back around each command', async () => {
    const events: string[] = [];
    const bridge = {
      suspend: () => events.push('suspend'),
      resume: () => events.push('resume'),
    };
    const remover = new Remover(new DemoProvider());
    const result = await remover.removeInForeground(
      kernelPackages('6.1.0-54'),
      { purge: true, dryRun: false },
      bridge,
    );
    expect(result.ok).toBe(true);
    expect(events).toEqual(['suspend', 'resume']);
    expect(result.commands[0]).toContain('purge');
    expect(result.log.at(-1)?.text).toBe('all commands finished successfully');
  });

  it('resumes the terminal even when the command fails', async () => {
    const events: string[] = [];
    const bridge = {
      suspend: () => events.push('suspend'),
      resume: () => events.push('resume'),
    };
    const remover = new Remover(new FailingProvider());
    const result = await remover.removeInForeground(
      kernelPackages('6.12.117+deb13'),
      { purge: false, dryRun: false },
      bridge,
    );
    expect(result.ok).toBe(false);
    expect(events).toEqual(['suspend', 'resume']);
    expect(result.log.at(-1)?.text).toMatch(/exit code 1/);
  });

  it('runs autoremove in the foreground too', async () => {
    const events: string[] = [];
    const remover = new Remover(new DemoProvider());
    const result = await remover.autoremove(
      { purge: false, dryRun: false },
      { suspend: () => events.push('suspend'), resume: () => events.push('resume') },
    );
    expect(result.ok).toBe(true);
    expect(events).toEqual(['suspend', 'resume']);
  });
});

class FailingProvider extends DemoProvider {
  override async removalCommands(): Promise<string[][]> {
    return [['/bin/false']];
  }
}

describe('Remover', () => {
  it('builds and runs the backend commands, streaming the output', async () => {
    const remover = new Remover(new DemoProvider());
    const result = await remover.remove(kernelPackages('6.12.117+deb13'), { purge: false, dryRun: true });
    expect(result.ok).toBe(true);
    const joined = result.log.map((l) => l.text).join('\n');
    expect(joined).toContain('/bin/echo remove (dry-run)');
    expect(joined).toContain('linux-image-6.12.117+deb13-amd64');
    expect(result.commands[0]?.[0]).toBe('/bin/echo');
  });

  it('reports failure without pretending success', async () => {
    const remover = new Remover(new FailingProvider());
    const result = await remover.remove(kernelPackages('6.12.117+deb13'), { purge: false, dryRun: false });
    expect(result.ok).toBe(false);
    expect(result.log.at(-1)?.text).toMatch(/exit code 1/);
  });

  it('refuses to run when nothing is selected', async () => {
    const remover = new Remover(new DemoProvider());
    const result = await remover.remove([], { purge: false, dryRun: false });
    expect(result.ok).toBe(false);
    expect(result.log[0]?.text).toMatch(/no packages selected/);
  });

  it('offers autoremove through the backend', async () => {
    const remover = new Remover(new DemoProvider());
    const result = await remover.autoremove({ purge: false, dryRun: true });
    expect(result.ok).toBe(true);
    expect(result.commands[0]).toEqual(['/bin/echo', 'autoremove']);
  });
});
