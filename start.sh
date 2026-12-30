#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if [[ ! -f dist/index.js || ! -d node_modules/croner ]]; then
  echo "Missing build or dependencies. Run bash install.sh first." >&2
  exit 1
fi
exec node dist/index.js "$@"
