import { SORT_LABELS } from '../core/model.js';
import type { SortMode } from '../core/model.js';
import type { InstalledPackage, KernelEntry } from '../core/types.js';
import type { ScanResult } from '../core/inventory.js';
import type { RemovalLogLine } from '../core/remover.js';
import { Ansi, Icons, pad, visibleWidth } from './ansi.js';
import { TIME_SOURCE_LABEL, formatAge, formatDateTime, formatSize } from './format.js';

const KIND_ICON: Record<string, string> = {
  image: 'image',
  headers: 'headers',
  source: 'source',
  modules: 'modules',
  'modules-extra': 'modules',
  tools: 'bullet',
  kbuild: 'bullet',
  other: 'bullet',
};

export class Renderer {
  constructor(
    private readonly ansi: Ansi,
    private readonly icons: Icons,
  ) {}

  /** Build the main list screen. */
  list(options: {
    scan: ScanResult;
    rows: KernelEntry[];
    cursor: number;
    marked: Set<string>;
    purge: boolean;
    dryRun: boolean;
    sortMode: SortMode;
    message: string;
    width: number;
    height: number;
    loading: boolean;
  }): string {
    const { scan, width } = options;
    const { icons } = this;
    const out: string[] = [];
    const mark = (e: KernelEntry): string =>
      options.marked.has(e.id) ? icons.get('checked') : options.marked.size > 0 ? icons.get('unchecked') : ' ';

    out.push(
      this.ansi.wrap(
        ['bold', 'fgBrightCyan'],
        `${icons.get('penguin')} kernel-cleaner`,
      ) +
        this.ansi.wrap('fgGray', `  ${scan.providerLabel}`) +
        pad('', Math.max(1, width - visibleWidth(`${icons.get('penguin')} kernel-cleaner  ${scan.providerLabel}`)), 'left') +
        this.ansi.wrap('fgGray', `running: ${scan.runningRelease}`),
    );

    const markedEntries = options.rows.filter((e) => options.marked.has(e.id));
    const markedSize = markedEntries.reduce((s, e) => s + e.totalSizeKiB, 0);
    const markedPackages = markedEntries.reduce((s, e) => s + e.packages.length, 0);
    out.push(
      [
        this.ansi.wrap('fgGray', `order: ${SORT_LABELS[options.sortMode]} (s)`),
        this.ansi.wrap('fgGray', `   mode: ${options.purge ? 'purge (p)' : 'remove (p)'}`),
        options.dryRun
          ? this.ansi.wrap(['bold', 'fgBrightYellow'], '   dry run: ON (n)')
          : this.ansi.wrap('fgGray', '   dry run: off (n)'),
        this.ansi.wrap('fgGray', `   scanned ${formatDateTime(scan.scannedAt)}`),
        scan.undatedCount > 0
          ? this.ansi.wrap('fgYellow', `   ${scan.undatedCount} entry/entries without a date`)
          : '',
      ].join(''),
    );

    if (markedPackages > 0) {
      out.push(
        this.ansi.wrap(
          ['bold', 'fgBrightYellow'],
          `marked for ${options.purge ? 'purge' : 'removal'}: ${markedEntries.length} kernel(s) · ${markedPackages} package(s) · ${formatSize(markedSize)}`,
        ),
      );
    } else {
      out.push(
        this.ansi.wrap(
          'dim',
          `nothing marked · ${options.rows.length} kernel(s) found`,
        ),
      );
    }

    out.push('');
    out.push(
      this.ansi.wrap(
        ['bold', 'fgWhite'],
        [
          pad('', 4),
          pad('KERNEL VERSION', 24),
          pad('STATUS', 30),
          pad('INSTALLED', 17, 'left'),
          pad('AGE', 12),
          pad('SRC', 10),
          pad('SIZE', 9, 'right'),
          'PACKAGES',
        ].join(' '),
      ),
    );

    const listHeight = Math.max(3, options.height - this.chromeHeight(options.message));
    const start = clampStart(options.cursor, listHeight, options.rows.length);
    const end = Math.min(options.rows.length, start + listHeight);

    for (let i = start; i < end; i++) {
      const e = options.rows[i] as KernelEntry;
      out.push(this.row(e, i === options.cursor, mark(e), width));
    }
    if (options.rows.length === 0) {
      out.push(this.ansi.wrap('fgGray', '  no kernel packages found for this package manager'));
    }
    if (end < options.rows.length) {
      out.push(this.ansi.wrap('fgGray', `  ${icons.get('arrowDown')} ${options.rows.length - end} more (scroll with ↓)`));
    }

    out.push('');
    const cursorEntry = options.rows[options.cursor];
    if (cursorEntry) out.push(...this.detail(cursorEntry, width));

    if (scan.metaPackages.length > 0) {
      out.push(
        this.ansi.wrap(
          'fgGray',
          `  ${this.icons.get('lock')} never touched (meta): ${scan.metaPackages.map((m) => m.name).join(', ')}`,
        ),
      );
    }

    out.push('');
    out.push(this.messageLine(options.message));
    out.push('');
    out.push(this.helpLine());
    if (options.loading) {
      out.push(this.ansi.wrap(['bold', 'fgBrightBlue'], '  rescanning package database …'));
    }
    return out.join('\n');
  }

  /** How many lines the list screen spends on everything except the rows. */
  private chromeHeight(message: string): number {
    return (
      3 + // title, ordering, marked summary
      1 + // blank
      1 + // column header
      1 + // blank
      1 + // meta-package line
      1 + // blank
      (message ? 1 : 0) + // status line
      1 + // blank
      1 // key help
    );
  }

  private row(e: KernelEntry, focused: boolean, markGlyph: string, _width: number): string {
    const icons = this.icons;
    const tags: string[] = [];
    if (e.running) tags.push(this.ansi.wrap(['bold', 'fgBrightGreen'], `${icons.get('running')} running`));
    if (e.newest) tags.push(this.ansi.wrap(['bold', 'fgBrightBlue'], `${icons.get('newest')} newest`));
    if (e.packages.some((p) => p.state === 'residual')) {
      tags.push(this.ansi.wrap(['bold', 'fgBrightRed'], `${icons.get('residual')} residual config`));
    }
    if (!e.running && !e.newest) tags.push(this.ansi.wrap('fgYellow', `${icons.get('old')} not in use`));
    if (!e.removable) tags.push(this.ansi.wrap(['bold', 'fgMagenta'], `${icons.get('lock')} blocked`));

    const cursor = focused ? icons.get('selected') : ' ';
    const versionColor: 'fgBrightGreen' | 'fgBrightBlue' | 'fgWhite' = e.running
      ? 'fgBrightGreen'
      : e.newest
        ? 'fgBrightBlue'
        : 'fgWhite';

    const cells = [
      this.ansi.wrap(['bold', 'fgBrightCyan'], cursor),
      this.ansi.wrap('fgBrightYellow', markGlyph),
      this.ansi.wrap([versionColor, 'bold'], pad(e.kernelVersion + (e.flavor ? ` · ${e.flavor}` : ''), 24)),
      pad(tags.join(' '), 30),
      this.ansi.wrap('fgWhite', pad(formatDateTime(e.installedAt), 17)),
      this.ansi.wrap('fgGray', pad(formatAge(e.installedAt), 12)),
      this.ansi.wrap('fgGray', pad(TIME_SOURCE_LABEL[e.installTimeSource] ?? '?', 10)),
      this.ansi.wrap('fgCyan', pad(formatSize(e.totalSizeKiB), 9, 'right')),
      this.packagesSummary(e),
    ];
    return '  ' + cells.join(' ');
  }

  private packagesSummary(e: KernelEntry): string {
    const counts = new Map<string, number>();
    for (const pkg of e.packages) counts.set(pkg.kind, (counts.get(pkg.kind) ?? 0) + 1);
    const parts: string[] = [];
    for (const kind of ['image', 'headers', 'modules', 'modules-extra', 'source', 'kbuild', 'tools', 'other']) {
      const n = counts.get(kind);
      if (n) parts.push(`${this.icons.get(KIND_ICON[kind] ?? 'bullet')}${kind}×${n}`);
    }
    return this.ansi.wrap('fgGray', parts.join(' '));
  }

  /** Detail block for the entry under the cursor. */
  detail(e: KernelEntry, _width: number): string[] {
    const lines: string[] = [];
    lines.push(
      this.ansi.wrap(
        ['bold', 'fgWhite'],
        `  ${this.icons.get('branch')} ${e.kernelVersion}${e.flavor ? ` (${e.flavor})` : ''}`,
      ),
    );
    if (e.utsReleases.length > 0) {
      lines.push(this.ansi.wrap('fgGray', `      boots as: ${e.utsReleases.join(', ')}`));
    }
    if (e.relatedTo.length > 0) {
      lines.push(
        this.ansi.wrap('fgGray', `      sources/headers shared with: ${e.relatedTo.join(', ')}`),
      );
    }
    for (const pkg of e.packages) {
      lines.push(this.packageLine(pkg));
    }
    if (!e.removable && e.blockReason) {
      lines.push(this.ansi.wrap(['fgBrightMagenta'], `      blocked: ${e.blockReason}`));
    }
    return lines;
  }

  private packageLine(pkg: InstalledPackage): string {
    const stateTag =
      pkg.state === 'residual'
        ? this.ansi.wrap(['fgBrightRed'], 'residual')
        : pkg.state === 'installed'
          ? this.ansi.wrap('fgGray', 'installed')
          : this.ansi.wrap('fgYellow', pkg.state);
    return [
      '      ',
      this.ansi.wrap('fgCyan', pad(this.icons.get(KIND_ICON[pkg.kind] ?? 'bullet') + ' ' + pkg.kind, 18)),
      this.ansi.wrap('fgWhite', pad(pkg.name, 42)),
      this.ansi.wrap('fgCyan', pad(pkg.version, 20)),
      this.ansi.wrap('fgGray', pad(pkg.architecture, 7)),
      this.ansi.wrap('fgGray', pad(formatSize(pkg.sizeKiB), 9, 'right')),
      stateTag,
    ].join(' ');
  }

  /** Warning screen shown before anything is removed. */
  confirm(options: {
    targets: KernelEntry[];
    packages: InstalledPackage[];
    /** Bootable kernels that will still be installed after this step. */
    remaining: string[];
    purge: boolean;
    dryRun: boolean;
    commands: string[][];
    /** Explains the sudo password prompt that will follow, when relevant. */
    sudoNote?: string;
    input: string;
    error?: string;
    width: number;
  }): string {
    const { ansi, icons } = this;
    const out: string[] = [];
    const totalKiB = options.packages.reduce((s, p) => s + (p.sizeKiB ?? 0), 0);
    const verb = options.purge ? 'PURGE' : 'REMOVE';

    out.push('');
    out.push(
      ansi.wrap(
        ['bold', 'fgBrightRed', 'bgGray'],
        ` ${icons.get('warn')} CONFIRM ${verb}: ${options.targets.length} kernel(s) · ${options.packages.length} package(s) · ${formatSize(totalKiB)} `,
      ),
    );
    out.push('');
    out.push(ansi.wrap(['bold', 'fgWhite'], '  Packages that will be removed on this step:'));
    for (const pkg of options.packages) out.push(this.packageLine(pkg));
    out.push('');

    out.push(ansi.wrap(['bold', 'fgYellow'], '  What is not touched:'));
    out.push(
      ansi.wrap(
        'fgGray',
        `  · every kernel you did not mark, and meta packages such as linux-image-amd64`,
      ),
    );
    if (options.remaining.length > 0) {
      out.push(
        ansi.wrap('fgGray', `  · bootable kernels that stay installed: ${options.remaining.join(', ')}`),
      );
    } else {
      out.push(
        ansi.wrap(['bold', 'fgBrightRed'], `  ${icons.get('warn')} NO bootable kernel would remain after this step!`),
      );
    }
    const notes: string[] = [];
    const residual = options.packages.filter((p) => p.state === 'residual');
    if (residual.length > 0) {
      notes.push(
        `${residual.length} package(s) are leftover config files only; they are dropped with dpkg --purge`,
      );
    }
    if (options.targets.some((t) => t.running)) {
      notes.push(`${icons.get('warn')} the RUNNING kernel is part of this selection`);
    }
    if (options.targets.length > 3) {
      notes.push(`this is a big step: ${options.targets.length} kernels at once`);
    }
    if (notes.length > 0) {
      out.push('');
      out.push(ansi.wrap(['bold', 'fgYellow'], '  Notes:'));
      for (const n of notes) out.push(ansi.wrap('fgGray', `  · ${n}`));
    }
    out.push('');

    out.push(ansi.wrap(['bold', 'fgWhite'], '  Commands that will run (in order):'));
    for (const cmd of options.commands) {
      out.push(ansi.wrap(['fgBrightBlue'], `    ${cmd.join(' ')}`));
    }
    out.push('');
    out.push(
      ansi.wrap(
        'fgGray',
        `  ${options.dryRun ? 'DRY RUN: nothing will actually change' : 'This changes your system.'}`,
      ),
    );
    if (options.sudoNote) {
      out.push(ansi.wrap(['fgBrightYellow'], `  ${icons.get('clock')} ${options.sudoNote}`));
    }
    out.push('');
    out.push(
      ansi.wrap(['bold', 'fgWhite'], `  Type ${ansi.wrap(['bold', 'fgBrightGreen'], 'yes')} to continue, Enter on an empty line or Esc aborts.`),
    );
    out.push(`  ${ansi.wrap('fgWhite', 'confirm>')} ${options.input}▏`);
    if (options.error) out.push(ansi.wrap(['bold', 'fgBrightRed'], `  ${icons.get('warn')} ${options.error}`));
    out.push('');
    out.push(ansi.wrap('fgGray', '  (p) switch remove/purge   (r) dry run on/off   (Esc) back to the list'));
    return out.join('\n');
  }

  /** Live output of the package manager. */
  progress(log: RemovalLogLine[], _width: number, height: number): string {
    const out: string[] = [];
    out.push(this.ansi.wrap(['bold', 'fgBrightBlue'], `  ${this.icons.get('clock')} running package manager commands …`));
    out.push('');
    const visible = log.slice(-(Math.max(4, height - 6)));
    for (const line of visible) {
      if (line.stream === 'system') out.push(this.ansi.wrap(['bold', 'fgBrightBlue'], `  ${line.text}`));
      else if (line.stream === 'stderr') out.push(this.ansi.wrap('fgYellow', `  ${line.text}`));
      else out.push(this.ansi.wrap('fgWhite', `  ${line.text}`));
    }
    out.push('');
    out.push(this.ansi.wrap('fgGray', '  please wait, do not interrupt the package manager'));
    return out.join('\n');
  }

  /** Result screen after a removal. */
  result(options: {
    ok: boolean;
    dryRun: boolean;
    purge: boolean;
    log: RemovalLogLine[];
    freedKiB: number;
    width: number;
    height: number;
  }): string {
    const { ansi, icons } = this;
    const out: string[] = [];
    const head = options.ok
      ? `${icons.get('ok')} ${options.dryRun ? 'dry run finished' : options.purge ? 'purged' : 'removed'} · freed ${formatSize(options.freedKiB)}`
      : `${icons.get('warn')} package manager reported a problem — nothing was partially trusted, check the log`;
    out.push(ansi.wrap(options.ok ? ['bold', 'fgBrightGreen'] : ['bold', 'fgBrightRed'], `  ${head}`));
    out.push('');
    const visible = options.log.slice(-(Math.max(4, options.height - 8)));
    for (const line of visible) {
      if (line.stream === 'system') out.push(ansi.wrap(['bold', 'fgBrightBlue'], `  ${line.text}`));
      else if (line.stream === 'stderr') out.push(ansi.wrap('fgYellow', `  ${line.text}`));
      else out.push(ansi.wrap('fgGray', `  ${line.text}`));
    }
    out.push('');
    out.push(ansi.wrap('fgGray', '  (a) run autoremove for orphaned dependencies   (r) rescan list   (q) quit'));
    out.push(
      ansi.wrap(
        'fgGray',
        '  the package manager ran in your normal terminal: its full output is still in the scrollback',
      ),
    );
    return out.join('\n');
  }

  help(): string {
    const rows: Array<[string, string]> = [
      ['↑ / k, ↓ / j', 'move between kernels'],
      ['space', 'mark / unmark the kernel under the cursor for removal'],
      ['a', 'mark every kernel that is old and removable'],
      ['c', 'clear all marks'],
      ['d', 'remove all marked kernels (with a warning first)'],
      ['e', 'remove only the kernel under the cursor (with a warning first)'],
      ['p', 'toggle remove <-> purge (purge also drops config files)'],
      ['s', 'change the ordering (install date / version)'],
      ['r', 'rescan the package database'],
      ['?', 'this help'],
      ['q, Ctrl+C', 'quit (never removes anything)'],
    ];
    const out = [this.ansi.wrap(['bold', 'fgBrightCyan'], '  kernel-cleaner — keys'), ''];
    for (const [key, text] of rows) {
      out.push(`  ${this.ansi.wrap(['bold', 'fgWhite'], pad(key, 14))}${this.ansi.wrap('fgGray', text)}`);
    }
    out.push('');
    out.push(
      this.ansi.wrap(
        'fgGray',
        '  The kernel you booted from (uname -r) and the newest kernel are always protected.',
      ),
    );
    out.push(this.ansi.wrap('fgGray', '  Press any key to return to the list.'));
    return out.join('\n');
  }

  private messageLine(message: string): string {
    if (message === '') return '';
    const isError = /^(error|✗|!)/.test(message);
    return this.ansi.wrap(isError ? ['bold', 'fgBrightRed'] : ['fgBrightCyan'], `  ${message}`);
  }

  private helpLine(): string {
    const i = this.icons;
    return this.ansi.wrap(
      'fgGray',
      `  ${i.get('selected')} move  space mark  a mark-old  d remove marked  e remove here  ` +
        `p ${this.purgeHint()}  n dry-run  s order  r rescan  ? help  q quit`,
    );
  }

  private purgeHint(): string {
    return 'purge';
  }
}

function clampStart(cursor: number, height: number, total: number): number {
  if (total <= height) return 0;
  if (cursor < height - 1) return 0;
  return Math.min(cursor - height + 1, total - height);
}
