#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo "Install Node.js 22.15 or newer and npm first." >&2
  exit 1
fi
node -e 'const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 15)) {
    console.error("Node.js 22.15 or newer is required.");
    process.exit(1);
  }'

npm ci --include=dev
npm run build
chmod +x install.sh start.sh

if [[ -e .env || -L .env ]]; then
  echo "Existing .env preserved."
else
  (umask 077; set -C; cat .env.example > .env)
  echo "Created .env. Set PANEL_URL and PANEL_API_KEY, then configure email reports and Discord alerts as needed."
fi
echo "Run bash start.sh --dry-run to check server access."
