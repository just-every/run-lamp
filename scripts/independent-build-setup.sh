#!/usr/bin/env bash
set -euo pipefail
# Delivery runs each command in a new shell with the same Node installation.
if [[ "$(node --version)" != v22.20.0 ]]; then
  echo 'Lamp requires Node 22.20.0 in the trusted project build.' >&2
  exit 1
fi
npm install --global --ignore-scripts --no-audit --no-fund pnpm@10.12.4
if [[ "$(pnpm --version)" != 10.12.4 ]]; then
  echo 'Lamp requires pnpm 10.12.4 on the project build PATH.' >&2
  exit 1
fi
pnpm install --frozen-lockfile
