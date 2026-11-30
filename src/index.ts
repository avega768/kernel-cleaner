#!/usr/bin/env node
import { Inventory } from './core/inventory.js';
import { Remover } from './core/remover.js';
import { collectRemovalPackages } from './core/model.js';
import type { SortMode } from './core/model.js';
import type { PackageManager, SafetyOptions } from './core/types.js';
import { DebProvider } from './providers/deb.js';
import { RpmProvider } from './providers/rpm.js';
import { DemoProvider } from './providers/demo.js';
import { commandExists, stream } from './providers/exec.js';
import { App } from './ui/app.js';
import { Terminal } from './ui/terminal.js';
import { Ansi, autoIconSet } from './ui/ansi.js';
import { TIME_SOURCE_LABEL, formatDateTime, formatSize } from './ui/format.js';

const VERSION = '1.0.0';

interface CliOptions {
  help: boolean;
  version: boolean;
  json: boolean;
  list: boolean;
  remove: string[];
  yes: boolean;
  purge: boolean;
  dryRun: boolean;
  autoremove: boolean;
  provider: 'auto' | 'deb' | 'rpm' | 'demo';
  keepNewest: number;
  color: boolean;
  icons: string;
  sort: SortMode;
}

const HELP = `kernel-cleaner ${VERSION} — inspect and remove old Linux kernels from the terminal

USAGE
  kernel-cleaner [options]
  kernel-cleaner --list [--json]                print the kernel inventory, no TUI
  kernel-cleaner --remove <ver>[,<ver>...] --yes   scripted removal (warns first)

OPTIONS
  -l, --list               print the kernel table and exit (works without a TTY)
  -J, --json               machine readable output with --list
  -r, --remove <ids>       kernel version keys to remove (comma separated)
  -y, --yes                skip the interactive "type yes" confirmation (use with care)
  -p, --purge              remove packages together with their configuration files
  -n, --dry-run            show what the package manager would do (default in the TUI)
  -A, --autoremove         run the backend autoremove afterwards (scripted mode)
      --provider <name>    deb | rpm | demo | auto (default auto)
      --keep <N>           keep the N newest kernels protected (default 1, 0 disables)
      --sort <mode>        date-desc | date-asc | version-desc | version-asc
      --no-color           disable ANSI colours
      --icons <set>        unicode | ascii (default: detected from locale)
  -h, --help               this help
  -v, --version            version

TUI KEYS
  ↑/↓ move · space mark · a mark all old · d remove marked · e remove here
  p purge toggle · s ordering · r rescan · ? help · q quit
`;

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    help: false,
    version: false,
    json: false,
    list: false,
    remove: [],
    yes: false,
    purge: false,
    dryRun: false,
    autoremove: false,
    provider: 'auto',
    keepNewest: 1,
    color: true,
    icons: 'auto',
    sort: 'date-desc',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`missing value for ${arg}`);
      i++;
      return v;
    };
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '-V':
      case '--version':
        opts.version = true;
        break;
      case '-l':
      case '--list':
        opts.list = true;
        break;
      case '-J':
      case '--json':
        opts.json = true;
        break;
      case '-r':
      case '--remove':
        opts.remove = next()
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s !== '');
        break;
      case '-y':
      case '--yes':
        opts.yes = true;
        break;
      case '-p':
      case '--purge':
        opts.purge = true;
        break;
      case '-n':
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '-A':
      case '--autoremove':
        opts.autoremove = true;
        break;
      case '--provider': {
        const v = next();
        if (v !== 'deb' && v !== 'rpm' && v !== 'auto' && v !== 'demo') throw new Error(`unknown provider: ${v}`);
        opts.provider = v;
        break;
      }
      case '--keep': {
        const v = Number.parseInt(next(), 10);
        if (!Number.isFinite(v) || v < 0) throw new Error('--keep expects a non-negative number');
        opts.keepNewest = v;
        break;
      }
      case '--sort': {
        const v = next();
        if (!['date-desc', 'date-asc', 'version-desc', 'version-asc'].includes(v)) {
          throw new Error(`unknown sort mode: ${v}`);
        }
        opts.sort = v as SortMode;
        break;
      }
      case '--no-color':
        opts.color = false;
        break;
      case '--icons':
        opts.icons = next();
        break;
      default:
        throw new Error(`unknown option: ${arg}`);
    }
  }
  return opts;
}

async function selectProvider(choice: CliOptions['provider']): Promise<PackageManager> {
  if (choice === 'deb') return new DebProvider();
  if (choice === 'rpm') return new RpmProvider();
  if (choice === 'demo') return new DemoProvider();
  const deb = new DebProvider();
  if (await deb.detect()) return deb;
  const rpm = new RpmProvider();
  if (await rpm.detect()) return rpm;
  throw new Error('no supported package manager found (looked for dpkg/apt and rpm)');
}

async function main(): Promise<number> {
  let cli: CliOptions;
  try {
    cli = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`kernel-cleaner: ${(err as Error).message}\n\n${HELP}`);
    return 2;
  }

  if (cli.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (cli.version) {
    process.stdout.write(`kernel-cleaner ${VERSION}\n`);
    return 0;
  }

  if (!(await commandExists('uname'))) {
    process.stderr.write('kernel-cleaner: `uname` is required to detect the running kernel\n');
    return 1;
  }

  let provider: PackageManager;
  try {
    provider = await selectProvider(cli.provider);
  } catch (err) {
    process.stderr.write(`kernel-cleaner: ${(err as Error).message}\n`);
    return 1;
  }

  const safety: SafetyOptions = { keepNewest: cli.keepNewest, protectRunning: true };
  const inventory = new Inventory(provider, safety, cli.sort);
  const remover = new Remover(provider);
  const scan = await inventory.scan();

  if (scan.entries.length === 0) {
    process.stderr.write('kernel-cleaner: no kernel packages found\n');
    return 1;
  }

  if (cli.json) {
    process.stdout.write(
      JSON.stringify(
        {
          provider: provider.id,
          running: scan.runningRelease,
          scannedAt: scan.scannedAt.toISOString(),
          kernels: scan.entries.map((e) => ({
            id: e.id,
            version: e.kernelVersion,
            flavor: e.flavor,
            installedAt: e.installedAt?.toISOString() ?? null,
            installTimeSource: e.installTimeSource,
            running: e.running,
            newest: e.newest,
            removable: e.removable,
            blockReason: e.blockReason ?? null,
            totalSizeKiB: e.totalSizeKiB,
            packages: e.packages.map((p) => ({
              name: p.name,
              version: p.version,
              arch: p.architecture,
              kind: p.kind,
              state: p.state,
              sizeKiB: p.sizeKiB ?? null,
              installedAt: p.installedAt?.toISOString() ?? null,
            })),
          })),
        },
        null,
        2,
      ) + '\n',
    );
    return 0;
  }

  if (cli.remove.length > 0) {
    return scriptedRemove(scan, remover, provider, cli);
  }

  if (cli.list || !process.stdin.isTTY || !process.stdout.isTTY) {
    printTable(scan, cli.color);
    if (!cli.list) {
      process.stderr.write('\nkernel-cleaner: interactive mode needs a TTY; use --list or --remove\n');
    }
    return 0;
  }

  const app = new App({
    inventory,
    remover,
    terminal: new Terminal(),
    iconSet: autoIconSet(cli.icons),
    color: cli.color,
    dryRun: cli.dryRun,
    safety,
  });
  return app.start();
}

/** Print the warning first, only then run the removal (non-interactive mode). */
async function scriptedRemove(
  scan: Awaited<ReturnType<Inventory['scan']>>,
  remover: Remover,
  provider: PackageManager,
  cli: CliOptions,
): Promise<number> {
  const targets = scan.entries.filter((e) =>
    cli.remove.some((id) => e.id === id || e.kernelVersion.startsWith(id)),
  );
  const unknown = cli.remove.filter((id) => !targets.some((e) => e.id.startsWith(id)));
  if (unknown.length > 0) {
    process.stderr.write(`kernel-cleaner: unknown kernel id(s): ${unknown.join(', ')}\n`);
    return 2;
  }

  const blocked = targets.filter((e) => !e.removable);
  if (blocked.length > 0) {
    process.stderr.write(
      `kernel-cleaner: refusing to remove protected kernel(s): ${blocked
        .map((e) => `${e.id} (${e.blockReason})`)
        .join(', ')}\n`,
    );
    return 2;
  }

  const packages = collectRemovalPackages(targets);
  process.stderr.write(
    [
      '',
      `WARNING: about to ${cli.purge ? 'purge' : 'remove'} ${targets.length} kernel(s), ${packages.length} package(s), ${formatSize(
        packages.reduce((s, p) => s + (p.sizeKiB ?? 0), 0),
      )}:`,
      ...packages.map((p) => `  - ${p.name}  ${p.version}  ${p.architecture}  ${p.kind}`),
      '',
    ].join('\n') + '\n',
  );

  if (!cli.yes) {
    process.stderr.write('kernel-cleaner: add --yes to confirm the removal above\n');
    return 2;
  }

  const result = await remover.remove(packages, { purge: cli.purge, dryRun: cli.dryRun }, (line) => {
    if (line.stream === 'system') process.stdout.write(`# ${line.text}\n`);
    else process.stdout.write(`${line.text}\n`);
  });

  if (result.ok && cli.autoremove && !cli.dryRun) {
    const command = await provider.autoremoveCommand?.({ purge: cli.purge, dryRun: false });
    if (command) {
      process.stdout.write(`# ${command.join(' ')}\n`);
      await stream(command[0] as string, command.slice(1), (text) => process.stdout.write(`${text}\n`));
    }
  }
  return result.ok ? 0 : 1;
}

function printTable(scan: Awaited<ReturnType<Inventory['scan']>>, color: boolean): void {
  const ansi = new Ansi(color);
  const rows = scan.entries;
  const lines: string[] = [];
  lines.push(ansi.wrap(['bold', 'fgBrightCyan'], `running kernel: ${scan.runningRelease}`));
  lines.push(ansi.wrap('fgGray', `provider: ${scan.providerLabel}`));
  lines.push('');
  lines.push(
    ansi.wrap(
      'bold',
      ['KERNEL', 'INSTALLED', 'AGE', 'SRC', 'SIZE', 'STATUS', 'PACKAGES'].join('\t'),
    ),
  );
  for (const e of rows) {
    const status = e.running
      ? 'RUNNING'
      : e.newest
        ? 'newest'
        : e.packages.every((p) => p.state === 'residual')
          ? 'residual'
          : 'old';
    lines.push(
      [
        ansi.wrap(e.running ? ['fgBrightGreen', 'bold'] : 'fgWhite', e.kernelVersion),
        formatDateTime(e.installedAt),
        e.installedAt ? `${Math.round((Date.now() - e.installedAt.getTime()) / 86_400_000)}d` : '?',
        TIME_SOURCE_LABEL[e.installTimeSource] ?? '?',
        formatSize(e.totalSizeKiB),
        status,
        e.packages.map((p) => p.name).join(' '),
      ].join('\t'),
    );
  }
  if (scan.metaPackages.length > 0) {
    lines.push('');
    lines.push(ansi.wrap('fgGray', `never removed (meta): ${scan.metaPackages.map((m) => m.name).join(', ')}`));
  }
  process.stdout.write(lines.join('\n') + '\n');
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    process.stderr.write(`kernel-cleaner: ${(err as Error).stack ?? String(err)}\n`);
    process.exitCode = 1;
  });
