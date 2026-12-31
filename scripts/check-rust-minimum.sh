#!/usr/bin/env bash
# CI uses stable for the actual builds. Check the declared minimum independently
# on each native host, including build scripts, proc macros and test targets.
set -euo pipefail
cd src-tauri
minimum=$(sed -n 's/^rust-version = "\([0-9.]*\)"$/\1/p' Cargo.toml)
test -n "$minimum"
rustup toolchain install "$minimum" --profile minimal --no-self-update
rustc "+$minimum" -vV
cargo "+$minimum" tree --locked --edges normal,build,dev --prefix none --format '{p}' | sort -u
cargo "+$minimum" check --locked --all-targets
