/**
 * Kernel version helpers. Kernel "version keys" are not semver
 * (`6.12.118+deb13`, `6.11.0-14`, `6.12.9-200.fc41.x86_64`), so we compare the
 * numeric segments first and fall back to a locale-aware string compare.
 */

export interface ParsedVersion {
  /** Numeric segments in document order. */
  numbers: number[];
  /** Non-numeric markers (`deb13`, `fc41`, `generic`) for tie breaking. */
  markers: string[];
  raw: string;
}

export function parseVersion(raw: string): ParsedVersion {
  const numbers: number[] = [];
  const markers: string[] = [];
  for (const part of raw.split(/[^0-9A-Za-z]+/)) {
    if (part === '') continue;
    if (/^\d+$/.test(part)) numbers.push(Number(part));
    else markers.push(part.toLowerCase());
  }
  return { numbers, markers, raw };
}

/** Negative when a < b, 0 when they compare equal, positive when a > b. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.numbers.length, pb.numbers.length);
  for (let i = 0; i < len; i++) {
    const na = pa.numbers[i] ?? -1;
    const nb = pb.numbers[i] ?? -1;
    if (na !== nb) return na < nb ? -1 : 1;
  }
  const ml = Math.max(pa.markers.length, pb.markers.length);
  for (let i = 0; i < ml; i++) {
    const ma = pa.markers[i] ?? '';
    const mb = pb.markers[i] ?? '';
    if (ma !== mb) return ma < mb ? -1 : 1;
  }
  return a.localeCompare(b);
}

/**
 * Split the "rest" of a kernel package name (name without its role prefix)
 * into a kernel version key and a flavour. The flavour, when present, is the
 * trailing `-word` segment (a word that starts with a letter):
 *
 *   `6.12.118+deb13-amd64`  -> 6.12.118+deb13       / amd64
 *   `6.12.118+deb13-common` -> 6.12.118+deb13       / common
 *   `6.11.0-14-generic`     -> 6.11.0-14            / generic
 *   `6.12.118+deb13`        -> 6.12.118+deb13       / (none)
 *   `6.12.9-200.fc41.x86_64`-> 6.12.9-200.fc41.x86_64/ (none: arch segment starts with a digit)
 *   `6.12`                  -> 6.12                 / (source series)
 *   `amd64`                 -> null                 / (meta package)
 */
export function splitVersionAndFlavor(rest: string): { kernelVersion: string; flavor: string } | null {
  if (!/\d/.test(rest)) return null;

  let version = rest;
  let flavor = '';

  const dash = rest.lastIndexOf('-');
  if (dash > 0) {
    const head = rest.slice(0, dash);
    const tail = rest.slice(dash + 1);
    if (/^[A-Za-z]/.test(tail) && /^\d+\.\d+/.test(head)) {
      version = head;
      flavor = tail;
    }
  }

  if (!/^\d+\.\d+/.test(version)) {
    const series = /^(\d+\.\d+)/.exec(version);
    if (!series) return null;
    version = series[1] as string;
  }
  return { kernelVersion: version, flavor };
}

/** Sort newest-first by version, deterministic for equal versions. */
export function byVersionDesc(a: string, b: string): number {
  const c = compareVersions(a, b);
  return c !== 0 ? -c : a.localeCompare(b);
}
