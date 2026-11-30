/** Display formatting helpers (dates, sizes, relative ages). */

export function formatDateTime(d: Date | undefined): string {
  if (!d) return 'unknown';
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatAge(d: Date | undefined, now = new Date()): string {
  if (!d) return '?';
  const ms = now.getTime() - d.getTime();
  const days = Math.floor(ms / 86_400_000);
  if (days < 0) return 'future';
  if (days === 0) return 'today';
  if (days === 1) return '1 day ago';
  if (days < 31) return `${days} days ago`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months} mo ago`;
  const years = (days / 365.25).toFixed(1);
  return `${years} y ago`;
}

/** KiB -> human readable size. */
export function formatSize(kib: number | undefined): string {
  if (!kib || kib <= 0) return '?';
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = kib;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = value >= 100 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export const TIME_SOURCE_LABEL: Record<string, string> = {
  'apt-log': 'apt log',
  'rpm-db': 'rpm db',
  'file-mtime': 'file mtime~',
  unknown: 'unknown',
};
