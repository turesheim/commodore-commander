#!/usr/bin/env bash
set -euo pipefail

vice_tag="${COMMODORE_COMMANDER_VICE_CI_TAG:-v3.10}"
vice_svn_url="${COMMODORE_COMMANDER_VICE_CI_SVN_URL:-https://svn.code.sf.net/p/vice-emu/code/tags/${vice_tag}/vice}"
data_dir="${COMMODORE_COMMANDER_VICE_CI_DATA_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/commodore-commander-vice-${vice_tag}-data}"

has_resources() {
  [[ -s "$1/C64/basic-901226-01.bin" &&
     -s "$1/C64/kernal-901227-03.bin" &&
     -s "$1/C64/chargen-901225-01.bin" &&
     -s "$1/C64/c64mem.sym" &&
     -s "$1/DRIVES/dos1541ii-251968-03.bin" ]]
}

if command -v dpkg >/dev/null 2>&1; then
  packaged_basic="$(
    dpkg -L vice 2>/dev/null |
      grep '/C64/basic-901226-01\.bin$' |
      head -n 1 ||
      true
  )"
  if [[ -n "$packaged_basic" ]]; then
    packaged_dir="$(dirname "$(dirname "$packaged_basic")")"
    if has_resources "$packaged_dir"; then
      printf '%s\n' "$packaged_dir"
      exit 0
    fi
  fi
fi

if ! has_resources "$data_dir"; then
  command -v svn >/dev/null 2>&1 || {
    echo "svn is required to export VICE resource data." >&2
    exit 1
  }
  mkdir -p "$data_dir"
  # x64sc needs no other machine's palettes or ROMs. Retry only the failed subtree.
  for subtree in C64 DRIVES; do
    for attempt in 1 2 3; do
      if svn export --quiet --force "$vice_svn_url/data/$subtree" "$data_dir/$subtree"; then
        break
      fi
      if [[ "$attempt" == 3 ]]; then
        exit 1
      fi
      sleep "$((attempt * 2))"
    done
  done
  has_resources "$data_dir" || {
    echo "Incomplete VICE resources in $data_dir" >&2
    exit 1
  }
fi
printf '%s\n' "$data_dir"
