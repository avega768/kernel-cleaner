import type { KernelEntry, InstalledPackage, SafetyOptions } from './types.js';
import { byVersionDesc, compareVersions } from './version.js';

/**
 * Group flat package lists into kernel entries, resolve which kernel is
 * running, which one is the newest and which ones the user may remove.
 */
export function buildKernelEntries(
  packages: InstalledPackage[],
  runningRelease: string,
  safety: SafetyOptions,
): KernelEntry[] {
  const groups = new Map<string, InstalledPackage[]>();
  for (const pkg of packages) {
    if (pkg.meta) continue;
    const list = groups.get(pkg.kernelVersion);
    if (list) list.push(pkg);
    else groups.set(pkg.kernelVersion, [pkg]);
  }

  const entries: KernelEntry[] = [];
  for (const [kernelVersion, pkgs] of groups) {
    pkgs.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    const images = pkgs.filter((p) => p.kind === 'image');
    const utsReleases = images.map((p) => p.utsRelease ?? p.kernelVersion);
    const flavor =
      images[0]?.flavor || pkgs.find((p) => p.flavor)?.flavor || '';
    const running =
      runningRelease !== '' &&
      (utsReleases.includes(runningRelease) ||
        pkgs.some((p) => p.utsRelease === runningRelease));
    const installedAt = pickInstallDate(pkgs);
    const installTimeSource = pkgs.some((p) => p.installTimeSource === 'apt-log')
      ? 'apt-log'
      : pkgs.some((p) => p.installTimeSource === 'rpm-db')
        ? 'rpm-db'
        : pkgs.some((p) => p.installTimeSource === 'file-mtime')
          ? 'file-mtime'
          : 'unknown';

    entries.push({
      id: kernelVersion,
      kernelVersion,
      flavor,
      packages: pkgs,
      images,
      installedAt,
      installTimeSource,
      running,
      newest: false,
      removable: true,
      totalSizeKiB: pkgs.reduce((sum, p) => sum + (p.sizeKiB ?? 0), 0),
      utsReleases,
      relatedTo: [],
    });
  }

  linkRelatedEntries(entries);
  markNewest(entries);
  applySafetyRules(entries, safety);
  return entries;
}

/**
 * Source/series packages (`linux-source-6.12`) are shipped per series rather
 * than per kernel build, so they form their own entry. Annotate them with the
 * concrete kernels they belong to so the UI can show the relation.
 */
function linkRelatedEntries(entries: KernelEntry[]): void {
  for (const entry of entries) {
    if (entry.images.length > 0) continue;
    const series = entry.kernelVersion.match(/^(\d+\.\d+)/)?.[1];
    if (!series) continue;
    entry.relatedTo = entries
      .filter(
        (other) =>
          other.id !== entry.id &&
          other.images.length > 0 &&
          other.kernelVersion.startsWith(`${series}.`),
      )
      .map((other) => other.kernelVersion)
      .sort(byVersionDesc);
  }
}

/**
 * The moment the kernel itself appeared on the system. The bootable image wins
 * over headers/sources; when no image has a date we use the earliest known date.
 */
function pickInstallDate(pkgs: InstalledPackage[]): Date | undefined {
  const dated = pkgs.filter((p) => p.installedAt);
  if (dated.length === 0) return undefined;
  const images = dated.filter((p) => p.kind === 'image');
  const pool = images.length > 0 ? images : dated;
  return pool.reduce(
    (best, p) => (p.installedAt! < best ? p.installedAt! : best),
    pool[0]!.installedAt as Date,
  );
}

function markNewest(entries: KernelEntry[]): void {
  for (const e of entries) e.newest = false;
  if (entries.length === 0) return;
  const ordered = [...entries].sort((a, b) =>
    byVersionDesc(a.kernelVersion, b.kernelVersion),
  );
  for (let i = 0; i < ordered.length; i++) {
    const e = ordered[i]!;
    if (i === 0) e.newest = true;
  }
}

function applySafetyRules(entries: KernelEntry[], safety: SafetyOptions): void {
  const protectedByRank = new Set(
    [...entries]
      .sort((a, b) => byVersionDesc(a.kernelVersion, b.kernelVersion))
      .slice(0, Math.max(0, safety.keepNewest))
      .map((e) => e.id),
  );

  for (const e of entries) {
    e.removable = true;
    e.blockReason = undefined;

    if (e.running && safety.protectRunning) {
      e.removable = false;
      e.blockReason = 'currently running kernel (uname -r matches)';
      continue;
    }
    if (protectedByRank.has(e.id) && !e.running) {
      e.removable = false;
      e.blockReason = `kept: one of the ${safety.keepNewest} newest kernel(s)`;
    }
  }
}

export type SortMode = 'date-desc' | 'date-asc' | 'version-desc' | 'version-asc';

export const SORT_MODES: SortMode[] = ['date-desc', 'date-asc', 'version-desc', 'version-asc'];

export const SORT_LABELS: Record<SortMode, string> = {
  'date-desc': 'installed date (newest first)',
  'date-asc': 'installed date (oldest first)',
  'version-desc': 'version (highest first)',
  'version-asc': 'version (lowest first)',
};

/**
 * Requirement: the default order is by installation date & time, newest first.
 * Entries without any known install date sink to the bottom of the list.
 */
export function sortEntries(entries: KernelEntry[], mode: SortMode): KernelEntry[] {
  const copy = [...entries];
  copy.sort((a, b) => {
    switch (mode) {
      case 'date-desc':
      case 'date-asc': {
        // Entries with no known install date always sink to the bottom.
        const missing = compareMissing(a.installedAt, b.installedAt);
        if (missing !== 0) return missing;
        const dir = mode === 'date-desc' ? -1 : 1;
        const cmp = compareDates(a.installedAt, b.installedAt);
        if (cmp !== 0) return cmp * dir;
        return byVersionDesc(a.kernelVersion, b.kernelVersion);
      }
      case 'version-desc':
        return byVersionDesc(a.kernelVersion, b.kernelVersion);
      case 'version-asc':
        return -byVersionDesc(a.kernelVersion, b.kernelVersion) ||
          compareDates(a.installedAt, b.installedAt);
    }
  });
  return copy;
}

/** Undated entries always sort last, whatever the direction. */
function compareMissing(a?: Date, b?: Date): number {
  if (a && b) return 0;
  if (a) return -1;
  if (b) return 1;
  return 0;
}

function compareDates(a?: Date, b?: Date): number {
  if (a && b) return a.getTime() === b.getTime() ? 0 : a.getTime() < b.getTime() ? -1 : 1;
  if (a && !b) return -1;
  if (b && !a) return 1;
  return 0;
}

/** Every package that would really be removed for the given entries. */
export function collectRemovalPackages(entries: KernelEntry[]): InstalledPackage[] {
  const seen = new Set<string>();
  const out: InstalledPackage[] = [];
  for (const e of entries) {
    for (const p of e.packages) {
      if (seen.has(p.name)) continue;
      seen.add(p.name);
      out.push(p);
    }
  }
  out.sort((a, b) => compareVersions(a.kernelVersion, b.kernelVersion) || a.name.localeCompare(b.name));
  return out;
}
