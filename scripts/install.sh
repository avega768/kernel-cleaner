#!/usr/bin/env bash
#
# Install kernel-cleaner for the current user, so that `kernel-cleaner` (and the
# shorter alias `kclean`) work from any terminal.
#
#   files    -> $HOME/.local/share/kernel-cleaner      (override: --prefix DIR)
#   commands -> $HOME/.local/bin/kernel-cleaner, kclean (override: --bin-dir DIR)
#
# No root rights are needed. See --help for all options.

set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
APP="kernel-cleaner"

DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
BIN_HOME="${XDG_BIN_HOME:-$HOME/.local/bin}"

prefix="$DATA_HOME/$APP"
bin_dir="$BIN_HOME"
build=auto
do_uninstall=0

usage() {
  cat <<EOF
$APP installer

usage: scripts/install.sh [options]

  (no option)     build and install for the current user
  --uninstall     remove the installed files and the symlinks
  --prefix DIR    where the program itself is installed (default: $DATA_HOME/$APP)
  --bin-dir DIR   where the kernel-cleaner / kclean symlinks are created
                  (default: $BIN_HOME)
  --build         always run the build first
  --no-build      use the existing dist/ as it is
  -h, --help      this help

Environment overrides: XDG_DATA_HOME, XDG_BIN_HOME.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall) do_uninstall=1 ;;
    --prefix)    prefix="${2:?--prefix needs a directory}"; shift ;;
    --bin-dir)   bin_dir="${2:?--bin-dir needs a directory}"; shift ;;
    --build)     build=yes ;;
    --no-build)  build=no ;;
    -h|--help)   usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

# The commands created in the bin directory.
links=("$bin_dir/$APP" "$bin_dir/kclean")

unlink_all() {
  for link in "${links[@]}"; do
    if [ -L "$link" ]; then
      rm -f "$link"
      echo "removed  $link"
    elif [ -e "$link" ]; then
      echo "skipped  $link (not a symlink, left in place)" >&2
    fi
  done
}

if [ "$do_uninstall" -eq 1 ]; then
  unlink_all
  if [ -d "$prefix" ]; then
    rm -rf -- "$prefix"
    echo "removed  $prefix"
  else
    echo "nothing to remove in $prefix"
  fi
  echo
  echo "$APP uninstalled."
  exit 0
fi

needs_build() {
  [ "$build" = yes ] && return 0
  [ "$build" = no ] && return 1
  [ ! -f "$ROOT/dist/index.js" ] && return 0
  [ -n "$(find "$ROOT/src" -name '*.ts' -newer "$ROOT/dist/index.js" -print -quit)" ]
}

if needs_build; then
  if [ ! -d "$ROOT/node_modules" ]; then
    echo "installing dependencies..."
    if command -v pnpm >/dev/null 2>&1; then pnpm --dir "$ROOT" install
    elif command -v corepack >/dev/null 2>&1; then corepack pnpm --dir "$ROOT" install
    elif command -v npm >/dev/null 2>&1; then npm --prefix "$ROOT" install
    else
      echo "no pnpm or npm found on PATH. Run 'pnpm install && pnpm build' yourself, then re-run with --no-build." >&2
      exit 1
    fi
  fi
  echo "building..."
  if [ -x "$ROOT/node_modules/.bin/tsc" ]; then
    # The dependencies are already installed, so no package manager is needed.
    ( cd "$ROOT" && "$ROOT/node_modules/.bin/tsc" -p tsconfig.json )
  elif command -v pnpm >/dev/null 2>&1; then pnpm --dir "$ROOT" build
  elif command -v npm >/dev/null 2>&1; then npm --prefix "$ROOT" run build
  elif command -v corepack >/dev/null 2>&1; then corepack pnpm --dir "$ROOT" build
  else
    echo "no pnpm or npm found on PATH. Run 'pnpm build' yourself, then re-run with --no-build." >&2
    exit 1
  fi
fi

if [ ! -f "$ROOT/dist/index.js" ]; then
  echo "dist/index.js is missing and could not be built." >&2
  exit 1
fi

mkdir -p -- "$prefix" "$bin_dir"

# Copy the build, not the source tree: no devDependencies, no src/.
cp -a "$ROOT/dist" "$prefix/"
for f in package.json LICENSE README.md; do
  if [ -f "$ROOT/$f" ]; then cp -a "$ROOT/$f" "$prefix/"; fi
done
chmod +x "$prefix/dist/index.js"

for link in "${links[@]}"; do
  if [ -e "$link" ] && [ ! -L "$link" ]; then
    echo "refusing to overwrite $link: a real file is already there." >&2
    echo "Remove it yourself or install with --bin-dir DIR." >&2
    exit 1
  fi
  ln -sfn "$prefix/dist/index.js" "$link"
  echo "linked   $link -> $prefix/dist/index.js"
done

echo
"$bin_dir/$APP" --version

case ":$PATH:" in
  *":$bin_dir:"*) echo "Done. Open a new terminal (or rehash) and run: $APP" ;;
  *)
    echo "Note: $bin_dir is not in your PATH. Add this to your shell rc:"
    echo
    echo "  export PATH=\"$bin_dir:\$PATH\""
    ;;
esac
