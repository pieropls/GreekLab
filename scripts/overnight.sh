#!/bin/zsh
# GreekLab overnight runner. Runs one batch spec unattended with Claude Code.
#
# Starts a fresh Claude Code session in a loop until docs/batch-NN.DONE (or .BLOCKED)
# exists. Each session resumes from docs/batch-NN-progress.md and the git log, so a stop
# (usage limit, crash, network) only costs the step in progress. After a failed run it
# waits WAIT_FAIL seconds and tries again: when the usage limit resets, the next try works.
#
# Run from the repo root, Mac plugged in, lid open:
#   zsh scripts/overnight.sh 03          # runs docs/batch-03-*.md
# Watch it:   tail -f ~/greeklab-batch-03.log
# Stop it:    Ctrl-C in its terminal

set -u
cd "$(dirname "$0")/.." || exit 1

N=${1:?usage: zsh scripts/overnight.sh <batch number, e.g. 03>}
SPEC=$(ls docs/batch-$N-*.md 2>/dev/null | grep -v -e progress -e report | head -n 1)
DONE=docs/batch-$N.DONE
BLOCKED=docs/batch-$N.BLOCKED
LOG="$HOME/greeklab-batch-$N.log"   # outside the repo, so it is never committed
MODEL=claude-opus-5-5
WAIT_FAIL=900                       # 15 min after a failed run (usage limit, network)
WAIT_OK=30                          # between two runs that ended normally
MAX_RUNS=150                        # safety stop (about 37 h of retries)

[[ -n $SPEC && -f $SPEC ]] || { print "No spec docs/batch-$N-*.md"; exit 1; }
command -v claude >/dev/null || { print "claude CLI not found in PATH"; exit 1; }

PROMPT="Execute $SPEC unattended. Follow its Section 0 (run protocol) exactly: read \
docs/batch-$N-progress.md (create it from the template if missing), run git status and \
git log, resume at the first unchecked step, commit after each step, and never ask a \
question. Keep going step after step until $DONE exists."

caffeinate -ims -w $$ &   # keep the Mac awake while this script runs

run=0
while [[ ! -f $DONE && ! -f $BLOCKED && $run -lt $MAX_RUNS ]]; do
  run=$((run + 1))
  print "\n===== run $run · start $(date '+%F %T')" >> "$LOG"
  claude -p "$PROMPT" --model $MODEL \
    --permission-mode acceptEdits \
    --allowedTools "Read" "Edit" "Write" "Glob" "Grep" "TodoWrite" \
      "Bash(git *)" "Bash(node *)" "Bash(npm *)" "Bash(npx *)" "Bash(python3 *)" \
      "Bash(ls *)" "Bash(mkdir *)" "Bash(mv *)" "Bash(cp *)" "Bash(touch *)" \
      "Bash(cat *)" "Bash(head *)" "Bash(tail *)" "Bash(wc *)" "Bash(grep *)" \
      "Bash(sed *)" "Bash(diff *)" "Bash(sleep *)" "Bash(kill *)" "Bash(pkill *)" \
      "Bash(lsof *)" "Bash(curl -s http://localhost*)" \
    >> "$LOG" 2>&1
  code=$?
  print "===== run $run · exit $code · end $(date '+%F %T')" >> "$LOG"
  [[ -f $DONE || -f $BLOCKED ]] && break
  if (( code != 0 )) || tail -n 30 "$LOG" | grep -qiE "usage limit|rate limit|limit reached|overloaded|credit balance"; then
    print "===== waiting ${WAIT_FAIL}s (limit or error)" >> "$LOG"
    sleep $WAIT_FAIL
  else
    sleep $WAIT_OK
  fi
done

if [[ -f $DONE ]]; then msg="Batch $N done: see docs/batch-$N-report.md"
elif [[ -f $BLOCKED ]]; then msg="Batch $N blocked: see $BLOCKED"
else msg="Batch $N stopped after $run runs: see $LOG"; fi
print "===== $msg" >> "$LOG"
osascript -e "display notification \"$msg\" with title \"GreekLab\"" 2>/dev/null
print "$msg"
