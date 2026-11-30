import { Inventory } from '../core/inventory.js';
import type { ScanResult } from '../core/inventory.js';
import { Remover } from '../core/remover.js';
import type { RemovalLogLine } from '../core/remover.js';
import { collectRemovalPackages, sortEntries, SORT_LABELS, SORT_MODES } from '../core/model.js';
import type { SortMode } from '../core/model.js';
import type { KernelEntry, SafetyOptions } from '../core/types.js';
import { Ansi, Icons } from './ansi.js';
import type { IconSet } from './ansi.js';
import { Renderer } from './render.js';
import { Terminal } from './terminal.js';
import { needsPassword } from '../providers/exec.js';
import type { KeyPress } from './terminal.js';

export interface AppOptions {
  inventory: Inventory;
  remover: Remover;
  terminal: Terminal;
  iconSet: IconSet;
  color: boolean;
  /** Start in dry-run mode (safe default). */
  dryRun: boolean;
  safety: SafetyOptions;
}

type Screen = 'list' | 'confirm' | 'progress' | 'passthrough' | 'result' | 'help';

export class App {
  private readonly ansi: Ansi;
  private readonly icons: Icons;
  private readonly renderer: Renderer;

  private scan: ScanResult | null = null;
  private rows: KernelEntry[] = [];
  private cursor = 0;
  private marked = new Set<string>();
  private purge = false;
  private dryRun: boolean;
  private message = '';
  private screen: Screen = 'list';
  private loading = false;
  private pending: KernelEntry[] = [];
  private pendingPackages = new Set<string>();
  private commands: string[][] = [];
  private confirmInput = '';
  private confirmError = '';
  private log: RemovalLogLine[] = [];
  private sudoNote = '';
  private lastOk = false;
  private lastFreedKiB = 0;
  private helpText = '';
  private redrawTimer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly options: AppOptions) {
    this.ansi = new Ansi(options.color);
    this.icons = new Icons(options.iconSet);
    this.renderer = new Renderer(this.ansi, this.icons);
    this.dryRun = options.dryRun;
    this.helpText = this.renderer.help();
  }

  async start(): Promise<number> {
    await this.rescan('');
    this.options.terminal.enter();
    this.options.terminal.on('key', (key: KeyPress) => void this.onKey(key));
    this.options.terminal.on('resize', () => this.paint());
    this.paint();
    this.running = true;
    return new Promise<number>((resolve) => {
      this.exitResolve = resolve;
    });
  }

  private exitResolve: ((code: number) => void) | null = null;

  private async rescan(message: string): Promise<void> {
    this.loading = true;
    this.paint();
    try {
      this.scan = await this.options.inventory.scan();
      this.rows = this.scan.entries;
      // Drop marks for entries that disappeared after the rescan.
      const alive = new Set(this.rows.map((e) => e.id));
      for (const id of [...this.marked]) if (!alive.has(id)) this.marked.delete(id);
      if (this.cursor >= this.rows.length) this.cursor = Math.max(0, this.rows.length - 1);
      this.message = message;
    } catch (err) {
      this.message = `error: ${(err as Error).message}`;
    } finally {
      this.loading = false;
    }
  }

  private async onKey(key: KeyPress): Promise<void> {
    if (key.ctrl && (key.name === 'c' || key.name === 'C')) {
      this.quit(0);
      return;
    }
    if (this.loading) return;

    switch (this.screen) {
      case 'list':
        await this.onListKey(key);
        break;
      case 'confirm':
        await this.onConfirmKey(key);
        break;
      case 'result':
        await this.onResultKey(key);
        break;
      case 'help':
        this.screen = 'list';
        break;
      case 'progress':
        return; // ignore keys while the package manager works
    }
    this.paint();
  }

  private current(): KernelEntry | undefined {
    return this.rows[this.cursor];
  }

  private async onListKey(key: KeyPress): Promise<void> {
    switch (key.name) {
      case 'q':
      case 'Q':
        this.quit(0);
        return;
      case 'up':
      case 'k':
        this.cursor = Math.max(0, this.cursor - 1);
        return;
      case 'down':
      case 'j':
        this.cursor = Math.min(Math.max(0, this.rows.length - 1), this.cursor + 1);
        return;
      case 'pageup':
        this.cursor = Math.max(0, this.cursor - 10);
        return;
      case 'pagedown':
        this.cursor = Math.min(Math.max(0, this.rows.length - 1), this.cursor + 10);
        return;
      case 'home':
        this.cursor = 0;
        return;
      case 'end':
        this.cursor = Math.max(0, this.rows.length - 1);
        return;
      case 'space': {
        const entry = this.current();
        if (!entry) return;
        if (!entry.removable) {
          this.message = `${this.icons.get('lock')} ${entry.kernelVersion} is protected: ${entry.blockReason ?? 'not removable'}`;
          return;
        }
        if (this.marked.has(entry.id)) {
          this.marked.delete(entry.id);
          this.message = `unmarked ${entry.kernelVersion}`;
        } else {
          this.marked.add(entry.id);
          this.message = `marked ${entry.kernelVersion} (${entry.packages.length} package(s))`;
        }
        return;
      }
      case 'a': {
        const candidates = this.rows.filter((e) => e.removable);
        for (const e of candidates) this.marked.add(e.id);
        this.message = `marked ${candidates.length} old kernel(s); running and newest kernels stay protected`;
        return;
      }
      case 'c':
        this.marked.clear();
        this.message = 'marks cleared';
        return;
      case 'n':
        this.dryRun = !this.dryRun;
        this.message = this.dryRun
          ? 'dry run ON: the package manager is called with --dry-run only'
          : 'dry run OFF: removals really change the system';
        return;
      case 'p':
        this.purge = !this.purge;
        this.message = this.purge
          ? 'mode: PURGE — packages and their configuration files'
          : 'mode: REMOVE — packages only, config files are kept';
        return;
      case 's':
        await this.cycleSort();
        return;
      case 'r':
        await this.rescan('package database rescanned');
        return;
      case 'd': {
        const targets = this.rows.filter((e) => this.marked.has(e.id));
        if (targets.length === 0) {
          this.message = `${this.icons.get('warn')} nothing marked — press space on a kernel first`;
          return;
        }
        await this.prepareRemoval(targets);
        return;
      }
      case 'e': {
        const entry = this.current();
        if (!entry) return;
        if (!entry.removable) {
          this.message = `${this.icons.get('lock')} ${entry.kernelVersion} is protected: ${entry.blockReason ?? 'not removable'}`;
          return;
        }
        await this.prepareRemoval([entry]);
        return;
      }
      case 'enter': {
        const entry = this.current();
        if (entry && this.marked.has(entry.id)) await this.prepareRemoval([entry]);
        else this.message = `${this.icons.get('warn')} press space to mark, then d to remove`;
        return;
      }
      case '?':
      case '/':
        this.helpText = this.renderer.help();
        this.screen = 'help';
        return;
    }
  }

  private async cycleSort(): Promise<void> {
    const modes: SortMode[] = [...SORT_MODES];
    const idx = modes.indexOf(this.options.inventory.sortMode);
    const next = modes[(idx + 1) % modes.length] as SortMode;
    this.options.inventory.sortMode = next;
    this.rows = sortEntries(this.rows, next);
    this.message = `ordering changed: ${SORT_LABELS[next]}`;
  }

  /** Warn when the package manager will interrupt with a password prompt. */
  private async sudoHint(): Promise<string> {
    const usesSudo = this.commands.some((command) => command[0] === 'sudo');
    if (!usesSudo) return '';
    if (await needsPassword('sudo')) {
      return 'sudo will ask for your password on the next screen, in the normal terminal';
    }
    return 'sudo credentials are already cached, no password will be asked';
  }

  /** Build the warning screen: exactly which packages and commands will run. */
  private async prepareRemoval(targets: KernelEntry[]): Promise<void> {
    this.pending = targets;
    const packages = collectRemovalPackages(targets);
    this.pendingPackages = new Set(packages.map((p) => `${p.name}:${p.architecture}`));
    this.commands = await this.options.remover.previewCommands(packages, {
      purge: this.purge,
      dryRun: this.dryRun,
    });
    this.sudoNote = await this.sudoHint();
    this.confirmInput = '';
    this.confirmError = '';
    this.screen = 'confirm';
  }

  private async onConfirmKey(key: KeyPress): Promise<void> {
    if (key.name === 'escape') {
      this.screen = 'list';
      this.message = 'removal aborted, nothing was changed';
      return;
    }
    if (key.name === 'p') {
      this.purge = !this.purge;
      await this.refreshCommands();
      return;
    }
    if (key.name === 'r') {
      this.dryRun = !this.dryRun;
      await this.refreshCommands();
      this.message = this.dryRun ? 'dry run ON' : 'dry run OFF';
      return;
    }
    if (key.name === 'backspace') {
      this.confirmInput = this.confirmInput.slice(0, -1);
      return;
    }
    if (key.name === 'enter') {
      const answer = this.confirmInput.trim().toLowerCase();
      if (answer !== 'yes') {
        this.screen = 'list';
        this.message = 'removal aborted, nothing was changed';
        return;
      }
      await this.executeRemoval();
      return;
    }
    if (key.char && key.char.length === 1 && !key.ctrl && !key.meta) {
      if (this.confirmInput.length < 16) this.confirmInput += key.char;
    }
  }

  private async refreshCommands(): Promise<void> {
    const packages = collectRemovalPackages(this.pending);
    this.commands = await this.options.remover.previewCommands(packages, {
      purge: this.purge,
      dryRun: this.dryRun,
    });
  }

  private async executeRemoval(): Promise<void> {
    this.screen = 'progress';
    this.log = [];
    this.paint();

    const packages = collectRemovalPackages(this.pending);
    const options = { purge: this.purge, dryRun: this.dryRun };
    const interactive = this.options.terminal.input.isTTY === true;

    // With a real terminal the package manager takes over the screen: you see its
    // own output (and the sudo password prompt) exactly like in a plain shell.
    const result = interactive
      ? await this.options.remover.removeInForeground(packages, options, {
          suspend: () => {
            this.screen = 'passthrough';
            this.options.terminal.suspend();
          },
          resume: () => {
            this.options.terminal.resume();
          },
        })
      : await this.options.remover.remove(packages, options, (line) => {
          this.log = [...this.log, line];
          this.schedulePaint();
        });
    this.log = result.log;
    this.lastOk = result.ok;
    this.lastFreedKiB = result.ok && !this.dryRun
      ? this.pending.reduce((sum, e) => sum + e.totalSizeKiB, 0)
      : 0;
    if (result.ok && !this.dryRun) this.marked.clear();
    this.screen = 'result';
  }

  private async onResultKey(key: KeyPress): Promise<void> {
    switch (key.name) {
      case 'a': {
        if (this.dryRun) {
          this.message = 'autoremove skipped in dry run';
        } else {
          this.screen = 'progress';
          this.paint();
          const res = await this.options.remover.autoremove(
            { purge: this.purge, dryRun: false },
            this.options.terminal.input.isTTY === true
              ? {
                  suspend: () => {
                    this.screen = 'passthrough';
                    this.options.terminal.suspend();
                  },
                  resume: () => this.options.terminal.resume(),
                }
              : undefined,
          );
          this.log = res.log;
          this.screen = 'result';
          this.lastOk = res.ok;
        }
        return;
      }
      case 'q':
      case 'Q':
        this.quit(this.lastOk ? 0 : 1);
        return;
      case 'r':
      case 'enter':
      default:
        this.screen = 'list';
        await this.rescan(this.lastOk ? 'list refreshed after removal' : 'list refreshed');
    }
  }

  private schedulePaint(): void {
    if (this.redrawTimer) return;
    this.redrawTimer = setTimeout(() => {
      this.redrawTimer = null;
      this.paint();
    }, 60);
  }

  private paint(): void {
    if (this.screen === 'passthrough') return;
    const t = this.options.terminal;
    const width = t.columns;
    const height = t.rows;
    let frame = '';
    let cursor: { row: number; col: number } | undefined;

    if (!this.scan) {
      frame = this.ansi.wrap(['fgBrightRed'], '  no data yet');
    } else if (this.screen === 'confirm') {
      frame = this.renderer.confirm({
        targets: this.pending,
        packages: collectRemovalPackages(this.pending).filter((p) =>
          this.pendingPackages.has(`${p.name}:${p.architecture}`),
        ),
        remaining: this.rows
          .filter((e) => !this.pending.some((t) => t.id === e.id) && e.images.length > 0)
          .map((e) => e.kernelVersion),
        purge: this.purge,
        dryRun: this.dryRun,
        commands: this.commands,
        sudoNote: this.sudoNote,
        input: this.confirmInput,
        error: this.confirmError || undefined,
        width,
      });
      const lines = frame.split('\n');
      const idx = lines.findIndex((l) => l.includes('confirm>'));
      if (idx >= 0) {
        cursor = { row: idx, col: lines[idx]!.replace(/\x1b\[[0-9;]*m/g, '').length };
      }
    } else if (this.screen === 'progress') {
      frame = this.renderer.progress(this.log, width, height);
    } else if (this.screen === 'result') {
      frame = this.renderer.result({
        ok: this.lastOk,
        dryRun: this.dryRun,
        purge: this.purge,
        log: this.log,
        freedKiB: this.lastFreedKiB,
        width,
        height,
      });
    } else if (this.screen === 'help') {
      frame = this.helpText;
    } else {
      frame = this.renderer.list({
        scan: this.scan,
        rows: this.rows,
        cursor: this.cursor,
        marked: this.marked,
        purge: this.purge,
        dryRun: this.dryRun,
        sortMode: this.options.inventory.sortMode,
        message: this.message,
        width,
        height,
        loading: this.loading,
      });
    }

    if (this.dryRun && this.screen !== 'list') {
      frame = this.ansi.wrap(['bold', 'fgBrightYellow'], '  DRY RUN — no changes will be made') + '\n' + frame;
    }
    t.draw(frame, cursor);
  }

  private quit(code: number): void {
    if (!this.running) return;
    this.running = false;
    if (this.redrawTimer) clearTimeout(this.redrawTimer);
    this.options.terminal.exit();
    this.exitResolve?.(code);
  }

  get state(): { rows: KernelEntry[]; marked: Set<string> } {
    return { rows: this.rows, marked: this.marked };
  }
}
