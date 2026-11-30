import { describe, expect, it } from 'vitest';
import { buildKernelEntries, collectRemovalPackages, sortEntries } from '../src/core/model.js';
import { defaultDemoData } from '../src/providers/demo.js';

const RUNNING = '6.12.118+deb13-amd64';

function scan(keepNewest = 1) {
  return buildKernelEntries(defaultDemoData(), RUNNING, { keepNewest, protectRunning: true });
}

describe('buildKernelEntries', () => {
  it('groups image, headers and kbuild of one kernel version together', () => {
    const entries = scan();
    const entry = entries.find((e) => e.id === '6.12.118+deb13');
    expect(entry?.packages.map((p) => p.name)).toEqual([
      'linux-headers-6.12.118+deb13-amd64',
      'linux-headers-6.12.118+deb13-common',
      'linux-image-6.12.118+deb13-amd64',
    ]);
    expect(entry?.images.map((p) => p.utsRelease)).toEqual([RUNNING]);
  });

  it('never treats meta packages as removable kernels', () => {
    const entries = scan();
    expect(entries.some((e) => e.packages.some((p) => p.name === 'linux-image-amd64'))).toBe(false);
  });

  it('protects the running kernel and blocks it from removal', () => {
    const running = scan().find((e) => e.running);
    expect(running?.kernelVersion).toBe('6.12.118+deb13');
    expect(running?.removable).toBe(false);
    expect(running?.blockReason).toMatch(/running/);
  });

  it('protects the newest kernel when it is not the running one', () => {
    const entries = scan(2);
    const newest = entries.find((e) => e.id === '6.12.117+deb13');
    expect(newest?.newest).toBe(false);
    expect(newest?.removable).toBe(false);
    expect(newest?.blockReason).toMatch(/kept/);
  });

  it('lets keep-newest protection be disabled', () => {
    const entries = scan(0);
    expect(entries.find((e) => e.id === '6.12.117+deb13')?.removable).toBe(true);
  });

  it('marks the single newest kernel', () => {
    const entries = scan();
    expect(entries.filter((e) => e.newest).map((e) => e.id)).toEqual(['6.12.118+deb13']);
  });

  it('links series-only source packages to the kernels they belong to', () => {
    const source = scan().find((e) => e.id === '6.12');
    expect(source?.packages.map((p) => p.name)).toEqual(['linux-source-6.12']);
    expect(source?.relatedTo).toEqual(['6.12.118+deb13', '6.12.117+deb13', '6.12.116+deb13']);
  });

  it('keeps residual config files visible and removable', () => {
    const residual = scan().find((e) => e.id === '6.1.0-54');
    expect(residual?.packages[0]?.state).toBe('residual');
    expect(residual?.removable).toBe(true);
  });
});

describe('sortEntries', () => {
  it('orders by installation date, newest first, by default', () => {
    const ids = sortEntries(scan(), 'date-desc').map((e) => e.id);
    expect(ids).toEqual([
      '6.12.118+deb13',
      '6.12.117+deb13',
      '6.12.116+deb13',
      '6.1.0-54',
      '6.12',
      '6.1.0-52',
    ]);
  });

  it('reverses for oldest first', () => {
    const ids = sortEntries(scan(), 'date-asc').map((e) => e.id);
    expect(ids[0]).toBe('6.1.0-52');
    expect(ids[ids.length - 1]).toBe('6.12.118+deb13');
  });

  it('orders by version when asked', () => {
    const ids = sortEntries(scan(), 'version-desc').map((e) => e.id);
    expect(ids).toEqual([
      '6.12.118+deb13',
      '6.12.117+deb13',
      '6.12.116+deb13',
      '6.12',
      '6.1.0-54',
      '6.1.0-52',
    ]);
  });

  it('sinks entries without any install date to the bottom', () => {
    const entries = scan();
    entries.find((e) => e.id === '6.1.0-52')!.installedAt = undefined;
    expect(sortEntries(entries, 'date-desc').at(-1)?.id).toBe('6.1.0-52');
  });
});

describe('collectRemovalPackages', () => {
  it('dedupes packages shared by several selected kernels', () => {
    const entries = scan(0);
    const selected = entries.filter((e) => ['6.12.117+deb13', '6.12.116+deb13', '6.12'].includes(e.id));
    const names = collectRemovalPackages(selected).map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('linux-source-6.12');
    expect(names).toContain('linux-image-6.12.117+deb13-amd64');
    expect(names).not.toContain('linux-image-amd64');
  });
});
