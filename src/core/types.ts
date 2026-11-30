/**
 * Domain model shared by package providers, the removal engine and the TUI.
 */

/** What role a package plays for a given kernel. */
export type PackageKind =
  | 'image'
  | 'headers'
  | 'source'
  | 'modules'
  | 'modules-extra'
  | 'tools'
  | 'kbuild'
  | 'other';

/** Install state as reported by the package manager. */
export type InstallState = 'installed' | 'residual' | 'half-installed' | 'other';

export interface InstalledPackage {
  /** Package name exactly as the package manager knows it. */
  name: string;
  /** Package version (the package manager's own version string). */
  version: string;
  architecture: string;
  kind: PackageKind;
  state: InstallState;
  /**
   * Kernel "version key" this package belongs to, e.g. `6.12.118+deb13` or
   * `6.11.0-14`. Packages with the same key are removed together.
   */
  kernelVersion: string;
  /**
   * Kernel flavour/build variant, e.g. `amd64`, `generic`, `common`.
   * Empty string when the packaging has no explicit flavour.
   */
  flavor: string;
  /**
   * For image packages: the `uname -r` string this package boots
   * (e.g. `6.12.118+deb13-amd64`). Used to detect the running kernel.
   */
  utsRelease?: string;
  /** Installed-Size in KiB as recorded by the package manager (if known). */
  sizeKiB?: number;
  /** When this package got installed (best known source wins). */
  installedAt?: Date;
  installTimeSource?: InstallTimeSource;
  /** True for meta/virtual packages such as `linux-image-amd64`. */
  meta?: boolean;
}

/** Where an install timestamp was taken from. */
export type InstallTimeSource = 'apt-log' | 'rpm-db' | 'file-mtime' | 'unknown';

/** One kernel: every package that belongs to the same kernel version. */
export interface KernelEntry {
  /** Stable identity used for selection: `<kernelVersion>` (unique per entry). */
  id: string;
  kernelVersion: string;
  /** Flavour of the bootable image, empty when there is none. */
  flavor: string;
  packages: InstalledPackage[];
  /** Bootable image packages belonging to this kernel. */
  images: InstalledPackage[];
  /** Best-known installation moment for the whole entry. */
  installedAt?: Date;
  installTimeSource: InstallTimeSource;
  /** True when one of the images is the kernel this system booted from. */
  running: boolean;
  /** True for the newest kernel by version comparison. */
  newest: boolean;
  /** False when removal is refused (running kernel, no image, meta-only). */
  removable: boolean;
  /** Human readable reason why removal is blocked, when not removable. */
  blockReason?: string;
  /** Sum of Installed-Size of all packages in the entry (KiB). */
  totalSizeKiB: number;
  /** `uname -r` strings owned by this entry. */
  utsReleases: string[];
  /** Kernel versions this entry only provides sources/headers for. */
  relatedTo: string[];
}

/** A package manager backend (dpkg/apt, rpm/dnf, ...). */
export interface PackageManager {
  readonly id: 'deb' | 'rpm';
  /** Human readable name for the header line. */
  readonly label: string;
  /** Whether this backend can be used on the current system. */
  detect(): Promise<boolean>;
  /** All kernel related packages currently known to the system. */
  listKernelPackages(): Promise<InstalledPackage[]>;
  /** `uname -r` of the running kernel. */
  runningKernelRelease(): Promise<string>;
  /**
   * Commands to run (in order) to remove the given packages. Backends may need
   * more than one command, e.g. `apt-get remove` for installed packages and
   * `dpkg --purge` for leftover config files.
   */
  removalCommands(
    packages: InstalledPackage[],
    options: { purge: boolean; dryRun: boolean },
  ): Promise<string[][]>;
  /** Optional follow-up command that drops orphaned dependencies. */
  autoremoveCommand?(options: { purge: boolean; dryRun: boolean }): Promise<string[]>;
}

/** Options that shape which kernels the user is allowed to remove. */
export interface SafetyOptions {
  /** Keep the N newest kernels unselectable (default 1). */
  keepNewest: number;
  /** Never allow removing the kernel the system is currently running. */
  protectRunning: boolean;
}
