import { spawn } from 'node:child_process';

/**
 * Run a command with the terminal handed over to it: stdin, stdout and stderr
 * are inherited, so the program's own output - and password prompts written to
 * /dev/tty, like sudo's - are visible and interactive.
 */
export function runInteractive(command: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, { stdio: 'inherit' });
    } catch (err) {
      resolve(127);
      return;
    }
    child.on('error', (err) => {
      process.stderr.write(`${err.message}\n`);
      resolve(127);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/** True when the given command can run without asking for a password. */
export async function needsPassword(command = 'sudo'): Promise<boolean> {
  const res = await run(command, ['-n', 'true'], { stdinIgnore: true });
  return res.code !== 0;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run a command without a shell; never throws, returns the captured output. */
export function run(
  command: string,
  args: string[],
  options: { stdinIgnore?: boolean } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: [options.stdinIgnore ? 'ignore' : 'inherit', 'pipe', 'pipe'],
      env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive', LC_ALL: 'C' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', (err) => resolve({ code: 127, stdout, stderr: err.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/** Spawn a command whose output is streamed line by line to the caller. */
export function stream(
  command: string,
  args: string[],
  onLine: (line: string, stream: 'stdout' | 'stderr') => void,
): Promise<number> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, { stdio: ['inherit', 'pipe', 'pipe'] });
    } catch (err) {
      resolve(127);
      return;
    }
    const pump = (chunk: Buffer, streamName: 'stdout' | 'stderr') => {
      for (const line of chunk.toString().split('\n')) {
        if (line.trim() !== '') onLine(line.replace(/\s+$/, ''), streamName);
      }
    };
    child.stdout?.on('data', (d: Buffer) => pump(d, 'stdout'));
    child.stderr?.on('data', (d: Buffer) => pump(d, 'stderr'));
    child.on('error', (err) => {
      onLine(err.message, 'stderr');
      resolve(127);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

export async function commandExists(command: string): Promise<boolean> {
  const res = await run('command', ['-v', command], { stdinIgnore: true });
  if (res.code === 0) return true;
  // `command` is a shell builtin: fall back to a shell probe.
  const probe = await runShellProbe(command);
  return probe;
}

async function runShellProbe(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', `command -v ${JSON.stringify(command)} >/dev/null 2>&1`], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

/** Privilege prefix used for package manager mutations. */
export async function privilegePrefix(): Promise<string[]> {
  if (typeof process.getuid === 'function' && process.getuid() === 0) return [];
  if (await commandExists('sudo')) return ['sudo'];
  return [];
}
