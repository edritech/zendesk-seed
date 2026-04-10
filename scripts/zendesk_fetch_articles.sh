#!/usr/bin/env bash
set -euo pipefail

# Fetch all Help Center articles and save to OUTPUT_PATH (default ./articles.json).
# Usage:
#   cp .env.example .env
#   ./scripts/zendesk_fetch_articles.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

node "${ROOT_DIR}/scripts/zendesk_fetch_articles.js"

