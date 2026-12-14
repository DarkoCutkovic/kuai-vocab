#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

cleanup() {
  kill 0 2>/dev/null || true
}
trap cleanup EXIT

echo "Starting backend on http://127.0.0.1:8000 ..."
(
  cd "$ROOT_DIR/backend"
  .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
) &

echo "Starting frontend on http://localhost:5173 ..."
(
  cd "$ROOT_DIR/frontend"
  npm run dev -- --host 127.0.0.1 --port 5173
) &

wait
