import type {
  InstalledPackage,
  InstallState,
  PackageKind,
  PackageManager,
} from '../core/types.js';

/**
 * Synthetic backend used by `--demo` and by the tests: exercises the UI and the
 * grouping/removal logic on any machine, with no system access at all.
 */
export class DemoProvider implements PackageManager {
  readonly id = 'deb' as const;
  readonly label = 'demo data (nothing is touched)';

  constructor(private readonly data: InstalledPackage[] = defaultDemoData()) {}

  async detect(): Promise<boolean> {
    return true;
  }

  async runningKernelRelease(): Promise<string> {
    return '6.12.118+deb13-amd64';
  }

  async listKernelPackages(): Promise<InstalledPackage[]> {
    return this.data.map((p) => ({ ...p }));
  }

  async removalCommands(
    packages: InstalledPackage[],
    options: { purge: boolean; dryRun: boolean },
  ): Promise<string[][]> {
    const names = [...new Set(packages.map((p) => p.name))].sort();
    const args = ['/bin/echo', options.purge ? 'purge' : 'remove'];
    if (options.dryRun) args.push('(dry-run)');
    return [[...args, ...names]];
  }

  async autoremoveCommand(): Promise<string[]> {
    return ['/bin/echo', 'autoremove'];
  }
}

/** Demo inventory: current kernel, older kernels, residual config, shared sources. */
export function defaultDemoData(): InstalledPackage[] {
  type Row = [
    name: string,
    version: string,
    when: string,
    kind: PackageKind,
    state: InstallState,
    sizeKiB: number,
  ];
  const row = (
    name: string,
    version: string,
    when: string,
    kind: PackageKind,
    sizeKiB: number,
    state: InstallState = 'installed',
  ): Row => [name, version, when, kind, state, sizeKiB];

  const specs: Row[] = [
    row('linux-image-6.12.118+deb13-amd64', '6.12.118-1', '2026-11-26T10:48:00', 'image', 108_900),
    row('linux-headers-6.12.118+deb13-amd64', '6.12.118-1', '2026-11-26T10:58:00', 'headers', 10_300),
    row('linux-headers-6.12.118+deb13-common', '6.12.118-1', '2026-11-26T10:58:00', 'headers', 61_500),
    row('linux-image-6.12.117+deb13-amd64', '6.12.117-1', '2026-11-16T13:10:00', 'image', 108_900),
    row('linux-headers-6.12.117+deb13-amd64', '6.12.117-1', '2026-11-16T22:03:00', 'headers', 10_300),
    row('linux-headers-6.12.117+deb13-common', '6.12.117-1', '2026-11-16T22:03:00', 'headers', 61_500),
    row('linux-image-6.12.116+deb13-amd64', '6.12.116-1', '2026-11-09T09:42:00', 'image', 108_900),
    row('linux-headers-6.12.116+deb13-amd64', '6.12.116-1', '2026-11-09T09:49:00', 'headers', 10_300),
    row('linux-headers-6.12.116+deb13-common', '6.12.116-1', '2026-11-09T09:49:00', 'headers', 61_500),
    row('linux-image-6.1.0-54-amd64', '6.1.190-1', '2026-10-27T10:27:00', 'image', 400_354, 'residual'),
    row('linux-image-6.1.0-52-amd64', '6.1.180-1', '2026-08-12T16:53:00', 'image', 400_047, 'residual'),
    row('linux-source-6.12', '6.12.9-1', '2026-09-01T08:00:00', 'source', 140_000),
    row('linux-image-amd64', '6.12.118-1', '2026-11-26T10:48:00', 'image', 13),
  ];

  const packages: InstalledPackage[] = [];
  for (const [name, version, when, kind, state, sizeKiB] of specs) {
    const pkg = classifyDemoName(name, version, kind, state, sizeKiB);
    if (!pkg) continue;
    pkg.installedAt = new Date(when);
    pkg.installTimeSource = 'apt-log';
    packages.push(pkg);
  }
  return packages;
}

/** Mirror of the dpkg classification so demo rows behave like real ones. */
function classifyDemoName(
  name: string,
  version: string,
  kind: PackageKind,
  state: InstallState,
  sizeKiB: number,
): InstalledPackage | null {
  const prefixes = [
    'linux-image-unsigned-',
    'linux-modules-extra-',
    'linux-headers-',
    'linux-image-',
    'linux-modules-',
    'linux-source-',
    'linux-kbuild-',
  ];
  const prefix = prefixes.find((p) => name.startsWith(p));
  if (!prefix) return null;
  const rest = name.slice(prefix.length);
  const dash = rest.lastIndexOf('-');
  const head = dash > 0 && /^[A-Za-z]/.test(rest.slice(dash + 1)) ? rest.slice(0, dash) : rest;
  const flavor = head === rest ? '' : rest.slice(dash + 1);

  const pkg: InstalledPackage = {
    name,
    version,
    architecture: 'amd64',
    kind,
    state,
    kernelVersion: /^\d+\.\d+/.test(head) ? head : '',
    flavor,
    sizeKiB,
  };
  if (pkg.kernelVersion === '') pkg.meta = true;
  if (kind === 'image' && !pkg.meta) {
    pkg.utsRelease = flavor ? `${pkg.kernelVersion}-${flavor}` : pkg.kernelVersion;
  }
  return pkg;
}
