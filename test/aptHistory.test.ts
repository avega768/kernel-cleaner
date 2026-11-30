import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseAptHistory } from '../src/providers/aptHistory.js';

const dir = join(tmpdir(), `kc-apt-history-${process.pid}`);

beforeAll(() => {
  mkdirSync(dir, { recursive: true });

  const rotated = [
    'Start-Date: 2026-09-01  08:00:00',
    "Commandline: apt install linux-image-6.12.116+deb13-amd64",
    'Install: linux-image-6.12.116+deb13-amd64:amd64 (6.12.116-1), linux-kbuild-6.12.116+deb13:amd64 (6.12.116-1, automatic)',
    'End-Date: 2026-09-01  08:01:12',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'history.log.1.gz'), gzipSync(Buffer.from(rotated)));

  const current = [
    'Start-Date: 2026-11-26  10:48:10',
    "Commandline: packagekit role='update-packages'",
    'Install: linux-image-6.12.118+deb13-amd64:amd64 (6.12.118-1, automatic)',
    'Upgrade: dpkg:amd64 (1.22.19)',
    'End-Date: 2026-11-26  10:48:40',
    '',
    'Start-Date: 2026-11-26  10:58:14',
    'Commandline: apt install linux-headers-6.12.118+deb13-amd64',
    'Install: linux-headers-6.12.118+deb13-amd64:amd64 (6.12.118-1),',
    ' linux-headers-6.12.118+deb13-common:amd64 (6.12.118-1, automatic)',
    'End-Date: 2026-11-26  10:58:31',
    '',
    'Start-Date: 2026-11-27  09:00:00',
    'Commandline: apt remove linux-image-6.12.115+deb13.1-amd64',
    'Remove: linux-image-6.12.115+deb13.1-amd64:amd64 (6.12.115-2)',
    'End-Date: 2026-11-27  09:00:20',
    '',
    'Start-Date: 2026-11-28  12:00:00',
    'Commandline: apt install --reinstall linux-kbuild-6.12.116+deb13',
    'Install: linux-kbuild-6.12.116+deb13:amd64 (6.12.116-1)',
    'End-Date: 2026-11-28  12:00:05',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'history.log'), current);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('parseAptHistory', () => {
  it('reads rotated gzip logs and the plain log', () => {
    const stamps = parseAptHistory(dir);
    expect(stamps.get('linux-image-6.12.116+deb13-amd64')?.first).toEqual(new Date(2026, 8, 1, 8, 0, 0));
    expect(stamps.get('linux-image-6.12.118+deb13-amd64')?.last).toEqual(new Date(2026, 10, 26, 10, 48, 10));
  });

  it('follows wrapped Install lines', () => {
    const stamps = parseAptHistory(dir);
    const common = stamps.get('linux-headers-6.12.118+deb13-common');
    expect(common?.last).toEqual(new Date(2026, 10, 26, 10, 58, 14));
  });

  it('ignores Remove and Upgrade lines', () => {
    const stamps = parseAptHistory(dir);
    expect(stamps.has('linux-image-6.12.115+deb13.1-amd64')).toBe(false);
    expect(stamps.has('dpkg')).toBe(false);
  });

  it('keeps both the first and the most recent install', () => {
    const stamps = parseAptHistory(dir);
    const kbuild = stamps.get('linux-kbuild-6.12.116+deb13');
    expect(kbuild?.first).toEqual(new Date(2026, 8, 1, 8, 0, 0));
    expect(kbuild?.last).toEqual(new Date(2026, 10, 28, 12, 0, 0));
  });

  it('returns an empty map for a missing directory', () => {
    expect(parseAptHistory(join(dir, 'does-not-exist')).size).toBe(0);
  });
});
