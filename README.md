# kernel-cleaner

A fully terminal based tool that lists every installed Linux kernel on your machine —
with its image, headers, sources and modules — and lets you remove the old ones you no
longer boot, safely, without ever guessing which package names to type.

Written in TypeScript for Node.js, with a hand built TUI: colours, icons, keyboard
driven, no runtime dependencies.

```
❄ kernel-cleaner  dpkg / apt (Debian, Ubuntu)                          running: 6.12.118+deb13-amd64
order: installed date (newest first) (s)   mode: remove (p)   dry run: off (n)   scanned 2026-11-30 11:50
marked for removal: 2 kernel(s) · 6 package(s) · 352 MiB

     KERNEL VERSION           STATUS                         INSTALLED         AGE          SRC        SIZE PACKAGES
  ▶   6.12.118+deb13 · amd64   ◉ running ★ newest ⊘ blocked   2026-11-26 10:48  4 days ago   apt log   176 MiB ◈image×1 ⚙headers×2
      6.12.117+deb13 · amd64   ○ not in use                   2026-11-16 13:10  13 days ago  apt log   176 MiB ◈image×1 ⚙headers×2
      6.1.0-54 · amd64         ✗ residual config ○ not in use 2026-10-27 10:27  1 mo ago     apt log   391 MiB ◈image×1
```

## What it does

1. **Detects the package manager** — `dpkg`/`apt` on Debian & Ubuntu, `rpm`/`dnf` on Fedora,
   openSUSE and RHEL clones.
2. **Loads the kernel inventory**: `linux-image-*`, `linux-headers-*`, `linux-source-*`,
   `linux-modules-*`, `linux-kbuild-*` (and the rpm equivalents). Packages belonging to the
   same kernel version are grouped into one row, so you always see the image together with
   its related headers and sources.
3. **Sorts by installation date and time** (newest first by default) and labels every row:
   `◉ running` (the kernel you booted, from `uname -r`), `★ newest`, `○ not in use`,
   `✗ residual config` (package already gone, config files left behind).
4. **Lets you mark any list item** for removal with `space`, or mark everything old with `a`.
5. **Warns before every removal**: a full screen listing every package name, version,
   architecture, size and state that will be removed on that step, the exact commands that
   will run, which kernels stay installed, and notes about residual config files. You have
   to type `yes` to continue.

## Install

### 1. Build from the source tree

```sh
pnpm install     # or: npm install
pnpm build       # or: npm run build  -> dist/index.js
node dist/index.js
```

### 2. Install it as a command

```sh
pnpm run install:global      # or: bash scripts/install.sh
```

The installer builds if `src/` is newer than `dist/`, copies the build (no sources, no
`node_modules`) into your home directory and creates the two commands as symlinks. It
installs **for the current user only** and never needs root:

| what                    | where                                             |
| ----------------------- | ------------------------------------------------- |
| the program             | `~/.local/share/kernel-cleaner/`                   |
| `kernel-cleaner`, `kclean` | `~/.local/bin/` (symlinks to `dist/index.js`)  |

```sh
kernel-cleaner           # the TUI
kernel-cleaner --list    # or: kclean --list
```

To update after a `git pull`, run the same command again. To remove everything:

```sh
pnpm run uninstall:global   # or: bash scripts/install.sh --uninstall
```

Other installer options:

| Option | Meaning |
| --- | --- |
| `--uninstall` | remove the symlinks and the installed files |
| `--prefix DIR` | install the program somewhere else (default `~/.local/share/kernel-cleaner`) |
| `--bin-dir DIR` | put the commands in another directory (default `~/.local/bin`) |
| `--build` / `--no-build` | force a rebuild / use the existing `dist/` as it is |

`XDG_DATA_HOME` and `XDG_BIN_HOME` are honoured, so a system wide install is possible too:

```sh
sudo env XDG_DATA_HOME=/usr/local/share XDG_BIN_HOME=/usr/local/bin bash scripts/install.sh
```

If `~/.local/bin` is not on your `PATH`, the installer says so and prints the line to add
to your shell rc:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

If you prefer Node's own linking, the package declares `bin` entries, so
`pnpm link --global` (or `npm install -g .`) also creates `kernel-cleaner` and `kclean` —
in that case updates need `pnpm link --global` again after each build.

Development (no build step):

```sh
pnpm dev            # tsx src/index.ts
pnpm test           # vitest
pnpm typecheck
```

This machine has no `npm` on PATH; `corepack pnpm install` works, or enable the corepack
shims with `corepack enable pnpm`. If the corepack shim fails with
`Cannot find module .../pnpm/…/bin/pnpm.cjs` (corepack 0.24 against pnpm 12), you can still
build with `node_modules/.bin/tsc -p tsconfig.json` and install with
`bash scripts/install.sh` — the installer uses the local `tsc` and needs no package manager
as long as `node_modules` is present.

pnpm 12 and newer refuse to run dependency build scripts until you approve them. The
decision is committed in `pnpm-workspace.yaml`:

```yaml
allowBuilds:
  esbuild: true   # postinstall of esbuild, used by tsx and vitest
```

If you remove that file and see `ERR_PNPM_IGNORED_BUILDS`, run `pnpm approve-builds esbuild`
(non-interactive) or `pnpm approve-builds` (interactive). Everything still works without the
build script — `tsx`/`vitest` fall back to the prebuilt platform package — but pnpm will keep
failing the install until the choice is recorded.

## Usage

```
kernel-cleaner [options]
kernel-cleaner --list [--json]                  print the inventory, no TUI
kernel-cleaner --remove <ver>[,<ver>...] --yes  scripted removal (warns first)
```

`kclean` is the same program under a shorter name; both are created by the installer.

| Option | Meaning |
| --- | --- |
| `-l, --list` | print the kernel table and exit (works without a TTY) |
| `-J, --json` | machine readable inventory, combine with `--list` |
| `-r, --remove <ids>` | kernel version keys to remove, comma separated (prefix match) |
| `-y, --yes` | skip the typed confirmation (the warning is still printed) |
| `-p, --purge` | remove packages together with their configuration files |
| `-n, --dry-run` | call the package manager with `--dry-run` only |
| `-A, --autoremove` | also run the backend autoremove (scripted mode) |
| `--provider deb\|rpm\|demo\|auto` | force a backend; `demo` uses synthetic data |
| `--keep <N>` | keep the N newest kernels protected (default 1, `0` disables) |
| `--sort <mode>` | `date-desc` (default), `date-asc`, `version-desc`, `version-asc` |
| `--no-color`, `--icons ascii\|unicode` | presentation overrides |

### TUI keys

| Key | Action |
| --- | --- |
| `↑` `↓` / `k` `j` | move between kernels |
| `space` | mark / unmark the kernel under the cursor for removal |
| `a` | mark every kernel that is old and removable |
| `c` | clear all marks |
| `d` | remove all marked kernels (warning screen first) |
| `e` | remove only the kernel under the cursor (warning screen first) |
| `p` | toggle remove ↔ purge |
| `n` | toggle dry run |
| `s` | change ordering |
| `r` | rescan the package database |
| `?` | help, `q` / `Ctrl+C` | quit without removing anything |

## How the install date is found

`dpkg` does not store when a package was installed, so the tool reconstructs it in layers:

1. `/var/log/apt/history.log*` (including rotated `.gz`) — exact date and time of the
   `Install:` entry. Column label `apt log`.
2. `rpm`'s `%{INSTALLTIME}` when the rpm backend is used. Column label `rpm db`.
3. Fallback: mtime of `/var/lib/dpkg/info/<package>.<arch>.list`. Column label
   `file mtime~` (approximate).
4. If nothing is available the row says `unknown` and sinks to the bottom of the list.

## What the removal actually looks like

When you type `yes`, the app **hands the terminal over to the package manager**: it leaves the
alternate screen, shows the cursor and turns off raw mode, then runs the command with inherited
stdio. So you see `apt-get` / `dpkg` output exactly as in a plain shell - progress, package
count, everything - including the `[sudo] password for you:` prompt. sudo writes that prompt to
`/dev/tty`, which an alternate-screen TUI would hide, so the password was requested invisibly and
the tool looked frozen. Afterwards the app takes the alternate screen back and shows the result;
the package manager output stays in your terminal scrollback.

On non-TTY runs (`--remove ... --yes` in a script, redirected output) the same commands run with
their output captured line by line instead.

The warning screen also tells you upfront whether sudo will ask for a password:

```
  Commands that will run (in order):
    sudo apt-get remove -y linux-image-6.12.117+deb13-amd64 ...
    sudo dpkg --purge linux-image-6.1.0-54-amd64

  This changes your system.
  (o) sudo will ask for your password on the next screen, in the normal terminal

  Type yes to continue, Enter on an empty line or Esc aborts.
```

## Safety model

* The kernel reported by `uname -r` can never be removed (marked `⊘ blocked`).
* The newest kernel is protected too, unless you pass `--keep 0`.
* Meta packages (`linux-image-amd64`, `linux-headers-amd64`, …) are never part of a removal.
* Nothing runs before you read the package list and type `yes`.
* `--dry-run` builds the real command line and shows it, without touching the system.
* Residual (`config-files`) leftovers are handled with `dpkg --purge`, because apt refuses
  to remove packages that are no longer installed.
* Commands are spawned without a shell; `sudo` is added automatically when you are not root
  and can prompt for a password in the terminal.

## Project layout

```
src/
  index.ts            CLI, non-interactive modes (--list, --json, --remove)
  core/
    types.ts          domain model + package manager interface
    version.ts        kernel version parsing & comparison
    model.ts          grouping into kernels, sorting, protection rules
    inventory.ts      scan orchestration
    remover.ts        command execution + streaming log
  providers/
    deb.ts            dpkg/apt backend (+ install dates)
    rpm.ts            rpm/dnf backend
    aptHistory.ts     /var/log/apt/history.log* parser
    demo.ts           synthetic backend for demos and tests
    exec.ts           spawn helpers
  ui/
    ansi.ts           colours, icons, width handling (NO_COLOR aware)
    terminal.ts       alternate screen, raw mode, keys, resize
    render.ts         screens: list, warning, progress, result, help
    app.ts            state machine and key handling
test/                 vitest suites (version, apt log, model, providers, remover)
```

## Limitations

* Install timestamps from apt logs only cover installs that were logged; installs from
  before the rotated logs existed fall back to file mtimes.
* Kernel packages that the distribution does not name after their version
  (for example vendor specific `linux-image-foo`) are skipped rather than guessed.
* The tool removes packages; it never edits your bootloader. Grub keeps its own entries
  and regenerates them on the next kernel package operation.

## License

MIT
