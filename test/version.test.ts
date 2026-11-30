import { describe, expect, it } from 'vitest';
import { compareVersions, splitVersionAndFlavor } from '../src/core/version.js';

describe('splitVersionAndFlavor', () => {
  it('splits Debian unstable kernel names', () => {
    expect(splitVersionAndFlavor('6.12.118+deb13-amd64')).toEqual({
      kernelVersion: '6.12.118+deb13',
      flavor: 'amd64',
    });
    expect(splitVersionAndFlavor('6.12.118+deb13-common')).toEqual({
      kernelVersion: '6.12.118+deb13',
      flavor: 'common',
    });
    expect(splitVersionAndFlavor('6.12.118+deb13')).toEqual({
      kernelVersion: '6.12.118+deb13',
      flavor: '',
    });
  });

  it('splits Ubuntu/Debian LTS kernel names', () => {
    expect(splitVersionAndFlavor('6.11.0-14-generic')).toEqual({
      kernelVersion: '6.11.0-14',
      flavor: 'generic',
    });
    expect(splitVersionAndFlavor('6.1.0-50-amd64')).toEqual({
      kernelVersion: '6.1.0-50',
      flavor: 'amd64',
    });
    expect(splitVersionAndFlavor('6.5.0-14-lowlatency')).toEqual({
      kernelVersion: '6.5.0-14',
      flavor: 'lowlatency',
    });
  });

  it('keeps rpm release strings together (arch is not a flavour)', () => {
    expect(splitVersionAndFlavor('6.12.9-200.fc41.x86_64')).toEqual({
      kernelVersion: '6.12.9-200.fc41.x86_64',
      flavor: '',
    });
  });

  it('handles source series and rejects meta packages', () => {
    expect(splitVersionAndFlavor('6.12')).toEqual({ kernelVersion: '6.12', flavor: '' });
    expect(splitVersionAndFlavor('amd64')).toBeNull();
    expect(splitVersionAndFlavor('unsigned-amd64')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('orders kernel versions numerically', () => {
    expect(compareVersions('6.12.118+deb13', '6.12.9+deb13')).toBeGreaterThan(0);
    expect(compareVersions('6.12.117+deb13', '6.12.118+deb13')).toBeLessThan(0);
    expect(compareVersions('6.1.0-54', '6.12.118+deb13')).toBeLessThan(0);
    expect(compareVersions('6.12', '6.12.118+deb13')).toBeLessThan(0);
    expect(compareVersions('6.12.118+deb13', '6.12.118+deb13')).toBe(0);
  });

  it('is transitive over a real-world set', () => {
    const versions = [
      '6.1.0-50',
      '6.1.0-54',
      '6.12.115+deb13.1',
      '6.12.116+deb13',
      '6.12.118+deb13',
    ];
    const sorted = [...versions].sort(compareVersions);
    expect(sorted[sorted.length - 1]).toBe('6.12.118+deb13');
    expect(sorted[0]).toBe('6.1.0-50');
  });
});
