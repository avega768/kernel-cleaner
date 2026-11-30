import { EventEmitter } from 'node:events';
import readline from 'node:readline';

export interface KeyPress {
  /** Normalized name: up/down/left/right/enter/escape/space/tab/backspace/home/end or a single char. */
  name: string;
  /** Printable character, if any. */
  char: string;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
}

/**
 * Thin terminal driver: alternate screen, raw mode, key events, resize.
 * Everything is restored on exit(), including on crashes.
 */
export class Terminal extends EventEmitter {
  readonly input: NodeJS.ReadStream;
  readonly output: NodeJS.WritableStream;
  private raw = false;
  private altScreen = false;
  private hidden = false;

  constructor(input: NodeJS.ReadStream = process.stdin, output: NodeJS.WritableStream = process.stdout) {
    super();
    this.input = input;
    this.output = output;
  }

  get columns(): number {
    return (this.output as NodeJS.WriteStream).columns || 80;
  }

  get rows(): number {
    return (this.output as NodeJS.WriteStream).rows || 24;
  }

  enter(): void {
    this.write('\x1b[?1049h'); // alternate screen buffer
    this.altScreen = true;
    this.hideCursor();
    if (this.input.isTTY) {
      this.input.setRawMode(true);
      this.raw = true;
      this.input.resume();
      readline.emitKeypressEvents(this.input);
      this.input.on('keypress', (str: string, key: Partial<readline.Key> | undefined) => {
        const k = key ?? {};
        this.emit('key', {
          name: normalizeName(k, str),
          char: str ?? '',
          ctrl: k.ctrl === true,
          shift: k.shift === true,
          meta: k.meta === true,
        } satisfies KeyPress);
      });
    }
    (this.output as NodeJS.WriteStream).on?.('resize', () => {
      this.write('\x1b[2J\x1b[H');
      this.emit('resize');
    });
  }

  exit(): void {
    if (this.raw && this.input.isTTY) {
      this.input.setRawMode(false);
      this.raw = false;
      this.input.pause();
    }
    this.showCursor();
    if (this.altScreen) {
      this.write('\x1b[?1049l');
      this.altScreen = false;
    } else {
      this.write('\x1b[0m\n');
    }
  }

  hideCursor(): void {
    if (!this.hidden) {
      this.write('\x1b[?25l');
      this.hidden = true;
    }
  }

  showCursor(): void {
    if (this.hidden) {
      this.write('\x1b[?25h');
      this.hidden = false;
    }
  }

  /**
   * Hand the terminal over to a child process: leave the alternate screen, show
   * the cursor and stop raw mode so things like the sudo password prompt and the
   * package manager's own progress output are visible and interactive.
   */
  suspend(): void {
    if (this.raw && this.input.isTTY) {
      this.input.setRawMode(false);
      this.raw = false;
      this.input.pause();
    }
    this.showCursor();
    if (this.altScreen) {
      this.write('\x1b[?1049l');
      this.altScreen = false;
    }
    this.write('\x1b[0m\n');
  }

  /** Take the terminal back after suspend(). */
  resume(): void {
    this.write('\x1b[?1049h');
    this.altScreen = true;
    this.hideCursor();
    if (this.input.isTTY && !this.raw) {
      this.input.setRawMode(true);
      this.raw = true;
      this.input.resume();
    }
    this.write('\x1b[2J\x1b[H');
  }

  /** Replace the whole screen with a frame, moving the cursor to (row, col). */
  draw(frame: string, cursor?: { row: number; col: number }): void {
    this.write('\x1b[H\x1b[2J' + frame);
    if (cursor) this.write(`\x1b[${cursor.row + 1};${cursor.col + 1}H`);
    else this.write('\x1b[?25l');
  }

  write(text: string): void {
    this.output.write(text);
  }
}

function normalizeName(key: Partial<readline.Key>, str: string): string {
  if (key.name === 'space') return 'space';
  if (key.name === 'return' || str === '\r') return 'enter';
  if (key.name === 'linefeed') return 'enter';
  if (key.name === 'escape' || str === '\x1b') return 'escape';
  if (key.name === 'backspace' || str === '\x7f') return 'backspace';
  if (key.name === 'delete') return 'delete';
  if (key.name === 'left' || key.name === 'right' || key.name === 'up' || key.name === 'down') {
    return key.name;
  }
  if (key.name === 'home') return 'home';
  if (key.name === 'end') return 'end';
  if (key.name === 'pageup') return 'pageup';
  if (key.name === 'pagedown') return 'pagedown';
  if (key.name) return key.name;
  return str;
}
