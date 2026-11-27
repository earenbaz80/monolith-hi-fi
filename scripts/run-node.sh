#!/bin/sh
# Runs a Node CLI with a runtime that can load this project's tooling.
#
# package.json asks for node >=20.19, but the system node on this machine is v10:
# it cannot even parse TypeScript 5's ESM entry, so `tsc` dies and the verify
# chain stopped at lint before tests and the asset check could run.
#
# The command and its arguments are passed through untouched, so every script
# keeps verifying exactly what it verified before; only the runtime changes.
# Resolution order: an explicit MODERN_NODE_RUNTIME, a Node >= MIN_MAJOR on
# PATH, and only then bun (Freebuff's FREEBUFF_BUN, then PATH). Node always wins
# when it is installed: bun is here so the project can be verified without one,
# not to shadow the Node that `engines` asks for.
set -eu

MIN_MAJOR=20

is_modern_node() {
  # `-p` prints the major version; anything unparsable counts as too old.
  major=$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
  [ -n "$major" ] && [ "$major" -ge "$MIN_MAJOR" ] 2>/dev/null
}

if [ -n "${MODERN_NODE_RUNTIME:-}" ] && command -v "$MODERN_NODE_RUNTIME" >/dev/null 2>&1; then
  exec "$MODERN_NODE_RUNTIME" "$@"
fi

if command -v node >/dev/null 2>&1 && is_modern_node "$(command -v node)"; then
  exec node "$@"
fi

if [ -n "${FREEBUFF_BUN:-}" ] && [ -x "$FREEBUFF_BUN" ]; then
  exec "$FREEBUFF_BUN" "$@"
fi

if command -v bun >/dev/null 2>&1; then
  exec bun "$@"
fi

echo "run-node: no runtime can load this project's tooling." >&2
echo "  needs node >= $MIN_MAJOR (see engines) or bun; found node $(node --version 2>/dev/null || echo 'none')." >&2
echo "  set MODERN_NODE_RUNTIME=/path/to/node or install bun." >&2
exit 1
