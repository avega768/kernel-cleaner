import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export interface InstallStamp {
  /** First installation recorded in the logs. */
  first: Date;
  /** Most recent installation recorded in the logs. */
  last: Date;
}

const START_DATE = /^Start-Date:\s*(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/;
const FIELD = /^(Install|Remove|Upgrade):\s*(.*)$/;
/** Split only in front of a fresh `name:arch` token. */
const TOKEN_BOUNDARY =
  /,\s+(?=[A-Za-z0-9][A-Za-z0-9._+~-]*:[A-Za-z0-9._+~-]*(?:\s|\(|$))/;
const TOKEN = /^([A-Za-z0-9][A-Za-z0-9._+~-]*):([A-Za-z0-9._+~-]+)(?:\s*\(([^)]*)\))?/;

/**
 * Parse apt's `/var/log/apt/history.log*` to recover per-package install
 * date-time. dpkg itself does not store install timestamps, so this log is the
 * most accurate source available on Debian/Ubuntu.
 */
export function parseAptHistory(logDir = '/var/log/apt'): Map<string, InstallStamp> {
  const out = new Map<string, InstallStamp>();
  if (!existsSync(logDir)) return out;

  let files: string[];
  try {
    files = readdirSync(logDir);
  } catch {
    return out;
  }

  const history = files
    .filter((f) => /^history\.log(\.\d+)?(\.gz)?$/.test(f))
    // Newest rotation number is the oldest log; read oldest -> newest so the
    // last write wins for `last`.
    .sort((a, b) => rotationOf(b) - rotationOf(a));

  for (const file of history) {
    const text = readFileMaybe(join(logDir, file));
    if (text === null) continue;
    applyLog(text, out);
  }
  return out;
}

function rotationOf(file: string): number {
  const m = /\.log(?:\.(\d+))?(?:\.gz)?$/.exec(file);
  return m?.[1] ? Number(m[1]) : 0;
}

function readFileMaybe(path: string): string | null {
  try {
    if (!statSync(path).isFile()) return null;
    const buf = readFileSync(path);
    if (path.endsWith('.gz')) {
      try {
        return gunzipSync(buf).toString('utf8');
      } catch {
        return null;
      }
    }
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

function applyLog(text: string, out: Map<string, InstallStamp>): void {
  let stamp: Date | null = null;
  let pending: string[] = [];

  const flush = () => {
    if (!pending.length || !stamp) {
      pending = [];
      return;
    }
    // Only the last field of a block matters when both Install and Upgrade
    // appear; Install lines are collected, everything else resets.
    for (const line of pending) recordLine(line, stamp, out);
    pending = [];
  };

  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const start = START_DATE.exec(line);
    if (start) {
      flush();
      stamp = new Date(
        Number(start[1]),
        Number(start[2]) - 1,
        Number(start[3]),
        Number(start[4]),
        Number(start[5]),
        Number(start[6]),
      );
      continue;
    }
    if (line === '') {
      flush();
      continue;
    }
    const field = FIELD.exec(line);
    if (field) {
      flush();
      if (field[1] === 'Install') pending.push(field[2] ?? '');
      continue;
    }
    // Continuation of a wrapped Install line.
    if (pending.length && /^\s/.test(line)) pending.push(line.trim());
  }
  flush();
}

function recordLine(line: string, stamp: Date, out: Map<string, InstallStamp>): void {
  for (const token of line.split(TOKEN_BOUNDARY)) {
    const m = TOKEN.exec(token.trim());
    if (!m?.[1]) continue;
    const name = m[1];
    const prev = out.get(name);
    if (prev) {
      if (stamp < prev.first) prev.first = stamp;
      if (stamp > prev.last) prev.last = stamp;
    } else {
      out.set(name, { first: stamp, last: stamp });
    }
  }
}
