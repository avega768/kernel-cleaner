import { buildKernelEntries, sortEntries } from './model.js';
import type { SortMode } from './model.js';
import type { InstalledPackage, KernelEntry, PackageManager, SafetyOptions } from './types.js';

export interface ScanResult {
  providerLabel: string;
  runningRelease: string;
  entries: KernelEntry[];
  /** Meta/virtual packages that are never part of a removal (e.g. `linux-image-amd64`). */
  metaPackages: InstalledPackage[];
  scannedAt: Date;
  /** Kernels without any resolvable install date. */
  undatedCount: number;
}

/** Loads and normalises the kernel inventory for one package manager backend. */
export class Inventory {
  sortMode: SortMode;

  constructor(
    readonly provider: PackageManager,
    private readonly safety: SafetyOptions,
    sortMode: SortMode = 'date-desc',
  ) {
    this.sortMode = sortMode;
  }

  async scan(): Promise<ScanResult> {
    const [packages, runningRelease] = await Promise.all([
      this.provider.listKernelPackages(),
      this.provider.runningKernelRelease(),
    ]);

    const entries = sortEntries(
      buildKernelEntries(packages, runningRelease, this.safety),
      this.sortMode,
    );

    return {
      providerLabel: this.provider.label,
      runningRelease,
      entries,
      metaPackages: packages
        .filter((p) => p.meta === true)
        .sort((a, b) => a.name.localeCompare(b.name)),
      scannedAt: new Date(),
      undatedCount: entries.filter((e) => !e.installedAt).length,
    };
  }
}
