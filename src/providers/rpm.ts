import type {
  InstalledPackage,
  PackageKind,
  PackageManager,
} from '../core/types.js';
import { splitVersionAndFlavor } from '../core/version.js';
import { commandExists, privilegePrefix, run } from './exec.js';

/** rpm query format: name, version-release, arch, install time, installed size. */
const QUERY_FORMAT = '%{NAME}\t%{VERSION}-%{RELEASE}\t%{ARCH}\t%{INSTALLTIME}\t%{SIZE}\n';

function kindOf(name: string): PackageKind | null {
  if (name === 'kernel' || /^kernel-(core|kernel|debuginfo-core)$/.test(name)) return 'image';
  if (/^kernel(-core)?-devel/.test(name)) return 'headers';
  if (/^kernel-headers$/.test(name)) return 'other';
  if (/^kernel.*-modules-extra/.test(name)) return 'modules-extra';
  if (/^kernel.*-modules/.test(name)) return 'modules';
  if (/^kernel.*-(doc|source|src)$/.test(name)) return 'source';
  if (name.startsWith('kernel-')) return 'other';
  return null;
}

export class RpmProvider implements PackageManager {
  readonly id = 'rpm' as const;
  readonly label = 'rpm / dnf (Fedora, openSUSE, RHEL)';

  private sudo?: string[];

  async detect(): Promise<boolean> {
    return commandExists('rpm');
  }

  async runningKernelRelease(): Promise<string> {
    const res = await run('uname', ['-r'], { stdinIgnore: true });
    return res.code === 0 ? res.stdout.trim() : '';
  }

  async listKernelPackages(): Promise<InstalledPackage[]> {
    const res = await run('rpm', ['-qa', `--qf=${QUERY_FORMAT}`, 'kernel*'], {
      stdinIgnore: true,
    });
    const packages: InstalledPackage[] = [];
    const seen = new Set<string>();

    for (const line of res.stdout.split('\n')) {
      if (line.trim() === '') continue;
      const [name = '', version = '', arch = '', time = '', size = ''] = line.split('\t');
      const kind = kindOf(name);
      if (!kind) continue;

      // Strip everything up to the first version-looking segment:
      // `kernel-core-6.12.9-200.fc41.x86_64` -> `6.12.9-200.fc41.x86_64`
      const cut = /^(?:.*?)-(?=\d)/.exec(name);
      const rest = cut ? name.slice(cut[0].length) : version;
      const split = splitVersionAndFlavor(rest || version);
      if (!split) continue; // version-less helper packages such as kernel-headers

      const key = `${name}:${arch}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const epoch = Number.parseInt(time, 10);
      const pkg: InstalledPackage = {
        name,
        version,
        architecture: arch,
        kind,
        state: 'installed',
        kernelVersion: split.kernelVersion,
        flavor: split.flavor,
        sizeKiB: Number.parseInt(size, 10) > 0 ? Math.round(Number.parseInt(size, 10) / 1024) : undefined,
      };
      if (kind === 'image') pkg.utsRelease = split.flavor
        ? `${split.kernelVersion}-${split.flavor}`
        : split.kernelVersion;
      if (Number.isFinite(epoch) && epoch > 0) {
        pkg.installedAt = new Date(epoch * 1000);
        pkg.installTimeSource = 'rpm-db';
      } else {
        pkg.installTimeSource = 'unknown';
      }
      packages.push(pkg);
    }
    return packages;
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
    if (names.length === 0) return [];

    if (await commandExists('dnf')) {
      const args = ['dnf', 'remove', '-y'];
      if (options.dryRun) args.splice(2, 0, '--assumeno');
      return [[...sudo, ...args, ...names]];
    }
    const args = ['rpm', '-e'];
    if (options.dryRun) args.push('--test');
    return [[...sudo, ...args, ...names]];
  }
}
