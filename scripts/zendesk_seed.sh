#!/usr/bin/env bash
set -euo pipefail

# Simple wrapper to run the Node seeding script.
# Usage:
#   cp .env.example .env
#   ./scripts/zendesk_seed.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -f "${ROOT_DIR}/.env" ]]; then
  # Export variables loaded from .env so child processes (node) can see them.
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

node "${ROOT_DIR}/scripts/zendesk_seed.js"

