import { statSync } from 'node:fs';
import type {
  InstalledPackage,
  InstallState,
  PackageKind,
  PackageManager,
} from '../core/types.js';
import { splitVersionAndFlavor } from '../core/version.js';
import { parseAptHistory } from './aptHistory.js';
import { commandExists, privilegePrefix, run } from './exec.js';

/** Role prefixes, longest first so `linux-modules-extra-` wins over `linux-modules-`. */
const PREFIXES: Array<[string, PackageKind]> = [
  ['linux-image-unsigned-', 'image'],
  ['linux-modules-extra-', 'modules-extra'],
  ['linux-cloud-tools-', 'other'],
  ['linux-headers-', 'headers'],
  ['linux-image-', 'image'],
  ['linux-modules-', 'modules'],
  ['linux-source-', 'source'],
  ['linux-tools-', 'tools'],
  ['linux-kbuild-', 'kbuild'],
  ['linux-perf-', 'other'],
];

const STATUS_MAP: Record<string, InstallState> = {
  installed: 'installed',
  'config-files': 'residual',
  'half-installed': 'half-installed',
  'not-installed': 'other',
  'config-pending': 'other',
  'half-configured': 'other',
};

export interface DebProviderOptions {
  /** Directory holding `history.log*` (overridable for tests). */
  aptLogDir?: string;
  /** dpkg info dir used for the mtime fallback (overridable for tests). */
  dpkgInfoDir?: string;
}

export class DebProvider implements PackageManager {
  readonly id = 'deb' as const;
  readonly label = 'dpkg / apt (Debian, Ubuntu)';

  private readonly aptLogDir: string;
  private readonly dpkgInfoDir: string;
  private sudo?: string[];

  constructor(options: DebProviderOptions = {}) {
    this.aptLogDir = options.aptLogDir ?? '/var/log/apt';
    this.dpkgInfoDir = options.dpkgInfoDir ?? '/var/lib/dpkg/info';
  }

  async detect(): Promise<boolean> {
    return (await commandExists('dpkg-query')) && (await commandExists('apt-get'));
  }

  async runningKernelRelease(): Promise<string> {
    const res = await run('uname', ['-r'], { stdinIgnore: true });
    return res.code === 0 ? res.stdout.trim() : '';
  }

  async listKernelPackages(): Promise<InstalledPackage[]> {
    const format = '${Package}\t${Version}\t${Architecture}\t${db:Status-Status}\t${Installed-Size}\n';
    const res = await run('dpkg-query', ['-W', `-f=${format}`], { stdinIgnore: true });
    const stamps = parseAptHistory(this.aptLogDir);

    const packages: InstalledPackage[] = [];
    const seen = new Set<string>();

    for (const line of res.stdout.split('\n')) {
      if (line.trim() === '') continue;
      const fields = line.split('\t');
      const name = fields[0] ?? '';
      const version = fields[1] ?? '';
      const arch = fields[2] ?? '';
      const status = fields[3] ?? '';
      const sizeRaw = fields[4] ?? '';

      if (!name.startsWith('linux-')) continue;
      const pkg = this.classify(name, version, arch, status, sizeRaw);
      if (!pkg) continue;

      const key = `${name}:${arch}`;
      if (seen.has(key)) continue;
      seen.add(key);

      pkg.installedAt = this.resolveInstallDate(pkg, stamps.get(name));
      pkg.installTimeSource = pkg.installedAt
        ? stamps.has(name)
          ? 'apt-log'
          : 'file-mtime'
        : 'unknown';
      packages.push(pkg);
    }
    return packages;
  }

  /** Turn a dpkg row into a kernel package, or null when it is not kernel-related. */
  private classify(
    name: string,
    version: string,
    arch: string,
    status: string,
    sizeRaw: string,
  ): InstalledPackage | null {
    const prefix = PREFIXES.find(([p]) => name.startsWith(p));
    if (!prefix) return null;

    const rest = name.slice(prefix[0].length);
    const split = splitVersionAndFlavor(rest);

    // `linux-image-amd64`, `linux-headers-all`, ... are dependency pointers.
    if (!split) {
      return {
        name,
        version,
        architecture: arch,
        kind: prefix[1],
        state: mapStatus(status),
        kernelVersion: '',
        flavor: rest,
        meta: true,
        sizeKiB: parseSize(sizeRaw),
      };
    }

    const pkg: InstalledPackage = {
      name,
      version,
      architecture: arch,
      kind: prefix[1],
      state: mapStatus(status),
      kernelVersion: split.kernelVersion,
      flavor: split.flavor,
      sizeKiB: parseSize(sizeRaw),
    };
    if (prefix[1] === 'image') pkg.utsRelease = rest;
    return pkg;
  }

  private resolveInstallDate(
    pkg: InstalledPackage,
    stamp?: { first: Date; last: Date },
  ): Date | undefined {
    if (stamp) return stamp.last;
    // Fallback: dpkg writes `<package>.list` (or `.md5sums`) at install time;
    // its mtime is a close approximation of the installation moment.
    for (const suffix of ['.list', '.md5sums']) {
      try {
        const st = statSync(`${this.dpkgInfoDir}/${pkg.name}_${pkg.architecture}${suffix}`);
        if (st.isFile()) return st.mtime;
      } catch {
        /* try next */
      }
    }
    return undefined;
  }

  private async sudoPrefix(): Promise<string[]> {
    this.sudo ??= await privilegePrefix();
    return this.sudo;
  }

  async removalCommands(
    packages: InstalledPackage[],
    options: { purge: boolean; dryRun: boolean },
  ): Promise<string[][]> {
    const sudo = await this.sudoPrefix();
    const names = [...new Set(packages.map((p) => p.name))].sort();
    const commands: string[][] = [];

    const installed = names.filter((n) =>
      packages.some((p) => p.name === n && p.state !== 'residual'),
    );
    const residual = names.filter(
      (n) => packages.some((p) => p.name === n && p.state === 'residual') && !installed.includes(n),
    );

    if (installed.length > 0) {
      const args = ['apt-get', options.purge ? 'purge' : 'remove', '-y'];
      if (options.dryRun) args.splice(2, 0, '--dry-run');
      commands.push([...sudo, ...args, ...installed]);
    }
    if (residual.length > 0) {
      // Leftover config files are not "installed" for apt, dpkg handles them.
      const args = ['dpkg', '--purge'];
      if (options.dryRun) args.push('--dry-run');
      commands.push([...sudo, ...args, ...residual]);
    }
    return commands;
  }

  async autoremoveCommand(options: { purge: boolean; dryRun: boolean }): Promise<string[]> {
    const sudo = await this.sudoPrefix();
    const args = ['apt-get', 'autoremove', '-y'];
    if (options.purge) args.push('--purge');
    if (options.dryRun) args.splice(2, 0, '--dry-run');
    return [...sudo, ...args];
  }
}

function mapStatus(status: string): InstallState {
  return STATUS_MAP[status] ?? 'other';
}

function parseSize(raw: string): number | undefined {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
