/**
 * Minimal ANSI layer: colours, styles and the icon set.
 * Honours NO_COLOR / TERM=dumb / non-TTY output.
 */

export type IconSet = 'unicode' | 'ascii';

const CODES = {
  reset: 0,
  bold: 1,
  dim: 2,
  italic: 3,
  underline: 4,
  reverse: 7,
  fgBlack: 30,
  fgRed: 31,
  fgGreen: 32,
  fgYellow: 33,
  fgBlue: 34,
  fgMagenta: 35,
  fgCyan: 36,
  fgWhite: 37,
  fgGray: 90,
  fgBrightRed: 91,
  fgBrightGreen: 92,
  fgBrightYellow: 93,
  fgBrightBlue: 94,
  fgBrightMagenta: 95,
  fgBrightCyan: 96,
  bgRed: 41,
  bgGreen: 42,
  bgYellow: 43,
  bgBlue: 44,
  bgGray: 100,
} as const;

export type ColorName = keyof typeof CODES;

export class Ansi {
  enabled: boolean;

  constructor(enabled?: boolean) {
    this.enabled =
      enabled ??
      (process.stdout.isTTY === true &&
        process.env.NO_COLOR === undefined &&
        process.env.TERM !== 'dumb');
  }

  wrap(code: ColorName | ColorName[], text: string): string {
    if (!this.enabled || text === '') return text;
    const names = Array.isArray(code) ? code : [code];
    const seq = names.map((n) => CODES[n]).join(';');
    return `\x1b[${seq}m${text}\x1b[0m`;
  }

  /** Literal escape sequence (no wrapping), empty when colour is off. */
  seq(...names: ColorName[]): string {
    if (!this.enabled) return '';
    return `\x1b[${names.map((n) => CODES[n]).join(';')}m`;
  }

  reset(): string {
    return this.enabled ? '\x1b[0m' : '';
  }
}

const UNICODE_ICONS: Record<string, string> = {
  penguin: '❄', // kernel snowflake: font-safe, single width
  running: '◉', // in use right now
  newest: '★', // newest installed kernel
  old: '○', // installed, not in use
  residual: '✗', // removed package, config files left behind
  selected: '▶', // cursor
  checked: '☑', // marked for removal
  unchecked: '☐', // not marked
  protected: '⊘', // cannot be removed
  lock: '⊘', // alias
  headers: '⚙',
  source: '❖',
  modules: '⬡',
  image: '◈',
  clock: '◷',
  trash: '⌫',
  warn: '▲',
  ok: '✔',
  arrowUp: '↑',
  arrowDown: '↓',
  bullet: '·',
  branch: '└',
};

const ASCII_ICONS: Record<string, string> = {
  penguin: '*',
  running: '@',
  newest: '^',
  old: 'o',
  residual: 'x',
  selected: '>',
  checked: '[x]',
  unchecked: '[ ]',
  protected: '!',
  lock: '!',
  headers: '#',
  source: 's',
  modules: 'm',
  image: 'i',
  clock: 't',
  trash: 'X',
  warn: '!',
  ok: '+',
  arrowUp: '/',
  arrowDown: '\\',
  bullet: '-',
  branch: '`',
};

export class Icons {
  private readonly map: Record<string, string>;
  readonly set: IconSet;

  constructor(set: IconSet) {
    this.set = set;
    this.map = set === 'unicode' ? UNICODE_ICONS : ASCII_ICONS;
  }

  get(name: string): string {
    return this.map[name] ?? '?';
  }
}

/** Pick an icon set from the environment when not given explicitly. */
export function autoIconSet(forced?: string): IconSet {
  if (forced === 'unicode' || forced === 'ascii') return forced;
  const lang = `${process.env.LC_ALL ?? process.env.LC_CTYPE ?? process.env.LANG ?? ''}`.toUpperCase();
  return lang.includes('UTF-8') ? 'unicode' : 'ascii';
}

/** Visible width of a string, ignoring ANSI escapes. */
export function visibleWidth(text: string): number {
  const stripped = text.replace(/\x1b\[[0-9;]*m/g, '');
  let width = 0;
  for (const ch of stripped) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 32) continue;
    width += isWide(cp) ? 2 : 1;
  }
  return width;
}

function isWide(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f9ff)
  );
}

/** Pad/truncate to a fixed visible width. */
export function pad(text: string, width: number, align: 'left' | 'right' = 'left'): string {
  const w = visibleWidth(text);
  if (w === width) return text;
  if (w < width) {
    const gap = ' '.repeat(width - w);
    return align === 'left' ? text + gap : gap + text;
  }
  // Truncate on visible cells.
  let out = '';
  let used = 0;
  for (const ch of text.replace(/\x1b\[[0-9;]*m/g, '')) {
    const cw = isWide(ch.codePointAt(0) ?? 0) ? 2 : 1;
    if (used + cw > width - 1) break;
    out += ch;
    used += cw;
  }
  return out + '…';
}
