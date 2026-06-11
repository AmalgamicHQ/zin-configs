#!/usr/bin/env bash
# notion-run-step.sh — Run a command and auto-log before/after with timing
# Usage: bash notion-run-step.sh <log_file> <step_name> <command...>
#
# Example:
#   bash notion-run-step.sh /path/to/task.log "git commit" git commit -m "fix: foo"
#
# Exits with the command's exit code.

LOG_FILE="$1"
STEP_NAME="$2"
shift 2

mkdir -p "$(dirname "$LOG_FILE")"

ts() { date -u '+%Y-%m-%d %H:%M:%S UTC'; }

echo "[$(ts)] ▶ START: $STEP_NAME" >> "$LOG_FILE"
echo "[$(ts)]   CMD: $*" >> "$LOG_FILE"

START_MS=$(date +%s%3N)

# Run the command, tee stdout+stderr to log
OUTPUT=$("$@" 2>&1)
EXIT_CODE=$?

END_MS=$(date +%s%3N)
DURATION=$(( END_MS - START_MS ))

if [[ $EXIT_CODE -eq 0 ]]; then
    echo "[$(ts)] ✅ DONE: $STEP_NAME (${DURATION}ms)" >> "$LOG_FILE"
else
    echo "[$(ts)] ❌ FAILED: $STEP_NAME (exit=$EXIT_CODE, ${DURATION}ms)" >> "$LOG_FILE"
fi

if [[ -n "$OUTPUT" ]]; then
    echo "$OUTPUT" | while IFS= read -r line; do
        echo "[$(ts)]   | $line" >> "$LOG_FILE"
    done
fi

echo "$OUTPUT"
exit $EXIT_CODE
