import type { InstalledPackage, PackageManager } from './types.js';
import { run, runInteractive, stream } from '../providers/exec.js';

export interface RemovalLogLine {
  text: string;
  stream: 'stdout' | 'stderr' | 'system';
}

export interface RemovalResult {
  ok: boolean;
  log: RemovalLogLine[];
  /** Commands that were executed (for the audit trail). */
  commands: string[][];
}

/** Lets the TUI hand the terminal over to the package manager and take it back. */
export interface TerminalBridge {
  suspend(): void;
  resume(): void;
}

export class Remover {
  constructor(private readonly provider: PackageManager) {}

  /** The exact commands a removal would run, without running them. */
  async previewCommands(
    packages: InstalledPackage[],
    options: { purge: boolean; dryRun: boolean },
  ): Promise<string[][]> {
    return this.provider.removalCommands(packages, options);
  }

  async remove(
    packages: InstalledPackage[],
    options: { purge: boolean; dryRun: boolean },
    onLine?: (line: RemovalLogLine) => void,
  ): Promise<RemovalResult> {
    const log: RemovalLogLine[] = [];
    const push = (line: RemovalLogLine): void => {
      log.push(line);
      onLine?.(line);
    };

    if (packages.length === 0) {
      push({ text: 'nothing to do: no packages selected', stream: 'system' });
      return { ok: false, log, commands: [] };
    }
    const commands = await this.provider.removalCommands(packages, options);

    if (commands.length === 0) {
      push({ text: 'nothing to do: the backend produced no command', stream: 'system' });
      return { ok: false, log, commands };
    }

    for (const command of commands) {
      push({ text: `$ ${command.join(' ')}`, stream: 'system' });
      const code = await stream(command[0] as string, command.slice(1), (text, streamName) =>
        push({ text, stream: streamName }),
      );
      if (code !== 0) {
        push({ text: `command failed with exit code ${code}`, stream: 'system' });
        return { ok: false, log, commands };
      }
    }
    push({ text: 'all commands finished successfully', stream: 'system' });
    return { ok: true, log, commands };
  }

  /**
   * Run the removal with the terminal handed over to the package manager, so its
   * own output and any password prompt are shown exactly as in a plain shell.
   */
  async removeInForeground(
    packages: InstalledPackage[],
    options: { purge: boolean; dryRun: boolean },
    bridge: TerminalBridge,
  ): Promise<RemovalResult> {
    const log: RemovalLogLine[] = [];
    if (packages.length === 0) {
      log.push({ text: 'nothing to do: no packages selected', stream: 'system' });
      return { ok: false, log, commands: [] };
    }

    const commands = await this.provider.removalCommands(packages, options);
    if (commands.length === 0) {
      log.push({ text: 'nothing to do: the backend produced no command', stream: 'system' });
      return { ok: false, log, commands };
    }

    for (const command of commands) {
      const result = await this.runInForeground(command, bridge);
      log.push(...result.log);
      if (!result.ok) return { ok: false, log, commands };
    }
    log.push({ text: 'all commands finished successfully', stream: 'system' });
    return { ok: true, log, commands };
  }

  async autoremove(
    options: { purge: boolean; dryRun: boolean },
    bridge?: TerminalBridge,
  ): Promise<RemovalResult> {
    const command = await this.provider.autoremoveCommand?.(options);
    if (!command) {
      return {
        ok: false,
        log: [{ text: 'backend has no autoremove', stream: 'system' }],
        commands: [],
      };
    }
    if (bridge) return this.runInForeground(command, bridge);
    return this.removeCommand(command, options.dryRun);
  }

  /** Give the terminal to one command, then take it back. */
  private async runInForeground(command: string[], bridge: TerminalBridge): Promise<RemovalResult> {
    bridge.suspend();
    process.stdout.write(`\n$ ${command.join(' ')}\n`);
    const code = await runInteractive(command[0] as string, command.slice(1));
    bridge.resume();
    const log: RemovalLogLine[] = [{ text: `$ ${command.join(' ')}`, stream: 'system' }];
    log.push({
      text: code === 0 ? 'finished with exit code 0' : `finished with exit code ${code}`,
      stream: code === 0 ? 'system' : 'stderr',
    });
    return { ok: code === 0, log, commands: [command] };
  }

  private async removeCommand(command: string[], dryRun: boolean): Promise<RemovalResult> {
    const log: RemovalLogLine[] = [{ text: `$ ${command.join(' ')}`, stream: 'system' }];
    const code = dryRun
      ? (await run(command[0] as string, command.slice(1), { stdinIgnore: true })).code
      : await stream(command[0] as string, command.slice(1), (text, streamName) =>
          log.push({ text, stream: streamName }),
        );
    if (code !== 0) log.push({ text: `exit code ${code}`, stream: 'system' });
    return { ok: code === 0, log, commands: [command] };
  }
}
