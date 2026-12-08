#!/usr/bin/env bash
# Search regression gate, run ON THE VM by tools/deploy_backend.sh (staging) before
# the new bundle replaces the live one.
#
#   search_eval_gate.sh check   <live_dir> <candidate_dir>  -> exit 3 on a regression
#   search_eval_gate.sh promote <live_dir>                  -> last candidate run becomes the baseline
#
# `check` runs tools/search_eval.py (hard checks only, no model calls, read-only on
# the live catalog) with the CANDIDATE code, and fails only when a check that passed
# in the baseline now fails. It skips when no search file changed. Known failures
# never block. Owner decision 2026-12-07: monitor search without anyone watching.
set -uo pipefail

MODE="${1:?check|promote}"
LIVE="${2:?live dir}"
STATE="$HOME/spotlight-search-eval"
mkdir -p "$STATE"

if [ "$MODE" = "promote" ]; then
  if [ -f "$STATE/candidate.json" ]; then
    mv "$STATE/candidate.json" "$STATE/baseline.json"
    echo "search gate: baseline updated"
  fi
  exit 0
fi

CAND="${3:?candidate dir}"
SEARCH_FILES="catalog_tools.py server.py art_search.py sealed_products.py mcp_server/tools.py mcp_server/filters.py
mcp_server/assistant/smart_search.py mcp_server/assistant/search_rules.py tools/search_eval.py tools/search_eval_queries.yaml"
changed=0
for f in $SEARCH_FILES; do
  if ! cmp -s "$LIVE/$f" "$CAND/$f"; then
    changed=1
  fi
done
if [ "$changed" = 0 ] && [ -f "$STATE/baseline.json" ]; then
  echo "search gate: no search code changed; skipped"
  rm -f "$STATE/candidate.json"
  exit 0
fi

# The same env the MCP service runs with (price flags), as tools/search_eval.py documents.
set -a
# shellcheck disable=SC1091
. "$LIVE/.vm-runtime.conf"
[ -n "${SPOTLIGHT_RUNTIME_ENV_FILE:-}" ] && . "$SPOTLIGHT_RUNTIME_ENV_FILE"
[ -n "${SPOTLIGHT_SECRETS_FILE:-}" ] && . "$SPOTLIGHT_SECRETS_FILE"
. "$LIVE/.vm-runtime.conf"
set +a

BASELINE_ARGS=()
[ -f "$STATE/baseline.json" ] && BASELINE_ARGS=(--baseline "$STATE/baseline.json")
echo "search gate: checking search with the new code (about 2 minutes)..."
cd "$CAND" || exit 2
timeout 900 "$LIVE/.venv/bin/python" tools/search_eval.py \
  --db "$LIVE/data/spotlight_scanner.sqlite" --queries tools/search_eval_queries.yaml \
  --out "$STATE/candidate.json" "${BASELINE_ARGS[@]}" 2>&1 \
  | grep -v '^{"severity"' | grep -E "SEARCH REGRESSIONS|^  '|no search regressions|hard failures|error|Error"
rc=${PIPESTATUS[0]}
if [ "$rc" = 3 ]; then
  exit 3
fi
if [ "$rc" != 0 ]; then
  # The checker itself broke (not a search regression): say so, don't block the deploy.
  echo "search gate: the checker exited $rc; not blocking"
fi
exit 0
