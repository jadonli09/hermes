#!/bin/zsh
# Hermes nightly scheduler entry point (launched by the com.hermes.nightly-agent
# LaunchAgent, Sunday–Thursday 21:03 America/Los_Angeles).
#
# It starts ONE headless Claude Code agent turn that follows
# automation/CONNECTOR-RUNBOOK.md. Delivery needs the claude.ai Gmail connector,
# which only a Claude session can call, so this script never runs the pipeline
# or sends mail itself. All send/replay safety lives in connector-delivery.js
# (claim/acknowledge/verify) and the runbook.
#
# HERMES_AGENT_TEST=1 runs a read-only smoke test instead (identity preflight +
# `prepare` only when it is outside the delivery window; never claims or sends).
set -u
# The repo root is wherever this script lives (automation/..), so the same file
# works on any Mac and under any user name.
ROOT=${0:A:h:h}
CLAUDE=${HERMES_CLAUDE:-$HOME/.local/bin/claude}
NODE=/usr/local/bin/node   # the runbook's commands use this exact path
cd "$ROOT" || exit 1
export PATH=/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin
export TZ=America/Los_Angeles
umask 077

LOGDIR="$ROOT/.hermes/agent-runs"
mkdir -p "$LOGDIR"
STAMP=$(date +%Y-%m-%dT%H%M%S)
OUT="$LOGDIR/$STAMP.json"
ERR="$LOGDIR/$STAMP.err"

# Missing tools would otherwise surface as an unreadable agent error.
for tool in "$NODE" "$CLAUDE"; do
  if [[ ! -x "$tool" ]]; then
    echo "$STAMP rc=1 STOPPED missing $tool" >> "$LOGDIR/history.log"
    osascript -e "display notification \"Missing $tool. Not starting.\" with title \"Hermes: STOPPED\"" 2>/dev/null
    exit 1
  fi
done

# One run at a time. mkdir is atomic; a stale lock is reported, never removed.
LOCK="$ROOT/.hermes/agent-run.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  osascript -e 'display notification "Previous run still active or a stale .hermes/agent-run.lock exists. Not starting." with title "Hermes: STOPPED"' 2>/dev/null
  echo "lock held: $LOCK" > "$ERR"
  exit 1
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

# The ai.jadonli09@gmail.com connector. Its ID is per claude.ai account; if a
# machine shows a different one, change this line only.
GMAIL=mcp__claude_ai_Gmail_e22fb171

# Hook settings are committed with __HERMES_ROOT__ / __GMAIL__ placeholders;
# render this machine's values on every run.
HOOKS="$ROOT/.hermes/nightly-hook-settings.json"
sed -e "s|__HERMES_ROOT__|$ROOT|g" -e "s|__GMAIL__|${GMAIL}__|g" "$ROOT/automation/nightly-hook-settings.json" > "$HOOKS" || exit 1

if [[ "${HERMES_AGENT_TEST:-}" == 1 ]]; then
  PROMPT="Hermes LaunchAgent SMOKE TEST. You are running headless with no human present; never ask questions. Work in $ROOT. Do ONLY this: (1) run the identity preflight exactly as described in automation/CONNECTOR-RUNBOOK.md using ${GMAIL}__search_threads; (2) run: $NODE -e 'import(\"./automation/nightly.js\").then(m=>console.log(JSON.stringify(m.slotFor(new Date()))))' and if it prints null, run the runbook's prepare command with the real preflight UTC timestamp and report its status (expected outside-window). If the slot is NOT null, do not run prepare. Never run claim, never send mail, never edit files. End your reply with one final line: HERMES-RESULT: TEST-OK <summary> or HERMES-RESULT: TEST-FAIL <reason>."
else
  PROMPT="Hermes nightly scheduled run, started by the com.hermes.nightly-agent LaunchAgent. You are running headless with no human present: never ask questions or wait for confirmation; when the runbook says to report or stop, put it in your final reply. Work in $ROOT. Open automation/CONNECTOR-RUNBOOK.md and follow the section 'Self-contained instructions for each scheduled agent turn' exactly, top to bottom; use its recovery section if a job is already in a sending state. This is a scheduled run (not manual). Use ONLY the Gmail connector whose description says 'Account address: ai.jadonli09@gmail.com' (currently ${GMAIL}__*); never use any other Gmail connector. Run the identity preflight first and STOP before any paid work if it fails. Send at most one email; never resend a slot already claimed or sent. End your reply with one final line, exactly one of: 'HERMES-RESULT: SENT <targetDate> <pages> pages <gmail id> <verified|submitted>', 'HERMES-RESULT: NOTHING <reason, e.g. outside-window, empty, already sent>', or 'HERMES-RESULT: STOPPED <reason>'."
fi

# caffeinate keeps the Mac from idle-sleeping while the agent works.
# dontAsk denies every tool not listed here, including the other (jadonli2020)
# Gmail connector and all other connectors.
# The hooks in nightly-hook-settings.json move attachment bytes between disk and
# the Gmail connector; see automation/gmail-hook.js.
/usr/bin/caffeinate -i "$CLAUDE" -p "$PROMPT" \
  --permission-mode dontAsk \
  --settings "$HOOKS" \
  --allowedTools "Bash" "Read" "Write" "Edit" "Glob" "Grep" "ToolSearch" \
    "${GMAIL}__search_threads" "${GMAIL}__get_message" "${GMAIL}__get_thread" "${GMAIL}__send_message" \
  --disallowedTools "Agent" "Workflow" "CronCreate" \
  --max-budget-usd 15 \
  --output-format json < /dev/null > "$OUT" 2> "$ERR"
RC=$?

LINE=$("$NODE" -e '
  try { const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        const m = String(d.result || "").match(/HERMES-RESULT:\s*(.+)\s*$/m);
        console.log(m ? m[1].trim() : (d.is_error ? "STOPPED agent error: " + (d.subtype || "unknown") : "STOPPED no result line"));
  } catch { console.log("STOPPED agent produced no readable output"); }' "$OUT" 2>/dev/null)
[[ -z "$LINE" ]] && LINE="STOPPED exit $RC"
echo "$STAMP rc=$RC $LINE" >> "$LOGDIR/history.log"

STATUS=${LINE%% *}; DETAIL=${LINE#* }
DETAIL=${DETAIL//\"/\'}
osascript -e "display notification \"${DETAIL:0:200}\" with title \"Hermes: $STATUS\"" 2>/dev/null
exit $RC
