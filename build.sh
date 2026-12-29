#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
rustc -O -o hermes-ui src/main.rs
echo "built ./hermes-ui"
