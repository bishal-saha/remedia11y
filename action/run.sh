#!/usr/bin/env bash
# The Action's check step: build the remedia11y ci command from R11Y_* variables (set from the
# Action's inputs), run it, and report pass / fail / error as the step output "result".
set -euo pipefail

args=(ci --baseline "${R11Y_BASELINE:-remedia11y.baseline.json}")
if [[ -n "${R11Y_START:-}" ]]; then args+=(--start "$R11Y_START"); fi
if [[ -n "${R11Y_CONFIG:-}" ]]; then args+=(--config "$R11Y_CONFIG"); fi
if [[ "${R11Y_COMMENT:-true}" == "true" ]]; then args+=(--comment); fi
# The URL last, after "--", so a value starting with "-" cannot become an option.
if [[ -n "${R11Y_URL:-}" ]]; then args+=(-- "$R11Y_URL"); fi

set +e
node "${GITHUB_ACTION_PATH:?}/src/cli.ts" "${args[@]}"
code=$?
set -e

case "$code" in
  0) result=pass ;;
  1) result=fail ;;
  2) result=incomplete ;;
  *) result=error ;;
esac
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "result=$result" >> "$GITHUB_OUTPUT"; fi
exit "$code"
