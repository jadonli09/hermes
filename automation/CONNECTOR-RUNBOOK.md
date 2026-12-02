# Hermes connector run protocol

One parent-owned schedule: Sunday–Thursday at 21:03 America/Los_Angeles, run by
the LaunchAgent com.hermes.nightly-agent (automation/com.hermes.nightly-agent.plist,
installed in ~/Library/LaunchAgents; parent-approved November 7, 2026). It runs
automation/scheduled-agent.sh, which starts ONE headless Claude Code turn
(`claude -p`, permission mode dontAsk, only the ai.jadonli09 Gmail tools allowed)
that follows the per-turn instructions below. No open Claude terminal is needed.
Logs: .hermes/agent-runs/ (history.log has one line per run); a macOS
notification shows each run's HERMES-RESULT line. Do not create a second
schedule (no session cron alongside it), Mail account, credentials, or a second
sender. Mac must be logged in, awake (or woken) and online; launchd runs a missed
21:03 once on wake. Uninstall: launchctl bootout gui/$(id -u)/com.hermes.nightly-agent.
Missing connectivity/tools means report failure, not a guarantee of catch-up.
The wrapper accepts catch-up only until 06:00 Pacific the following morning.

## Activation (parent only after validation)

Copy automation/nightly-config.example.json to .hermes/nightly-config.json;
set enabled=true, deliveryMode="connector", deliveryEnabled=false, coverageMode="best-effort", budgetUsd=2,
recipient=fromAddress="ai.jadonli09@gmail.com". Keep file mode 0600.
Live configuration was enabled on October 13, 2026 at the parent's explicit request;
no run was started. Schedule creation belongs to the parent. The legacy nightly CLI
refuses execution in connector mode. No scheduled shell process may run it directly;
the LaunchAgent only launches a Claude agent turn.

## Self-contained instructions for each scheduled agent turn

Work in the Hermes repo root (the working directory scheduled-agent.sh starts
you in) with /usr/local/bin/node. First load the
claude.ai Gmail connector tools (updated November 7, 2026; the older get_profile,
send_email, read_email, read_attachment and link-scoped tools no longer exist).
Several Gmail connectors may be attached. Use ONLY the one whose server
instructions/tool descriptions say "Account address: ai.jadonli09@gmail.com"
(on November 7, 2026 that was mcp__claude_ai_Gmail_e22fb171__*; the plain
mcp__claude_ai_Gmail__* connector is jadonli2020@gmail.com and must never be used).
Load its search_threads, get_message and send_message tools.

Identity preflight (replaces get_profile), two calls:
1. search_threads with query "in:sent", pageSize 1, view
   THREAD_VIEW_METADATA_ONLY, only to find the newest sent message ID. Do NOT
   judge identity from this result: since late November 2026 its metadata view
   reports the sender without the dot ("aijadonli09@gmail.com") and omits
   viewUrl and labelIds.
2. get_message on that message ID with messageFormat PLAIN_TEXT. Require ALL of:
   its viewUrl's authuser= value is exactly ai.jadonli09@gmail.com, its sender is
   exactly ai.jadonli09@gmail.com, and its labelIds include SENT.
If tools/access are absent, reconnection is requested, there is no sent message,
or any of those checks fails on the get_message result, STOP before paid work and
report the problem. Do not retrieve credentials or use another account. Record
UTC time of that successful get_message read. The CLI's --link-id value is a fixed
legacy token (LINK in connector-delivery.js); pass it unchanged, it no longer
names a connector argument.

Run (substitute the real read completion timestamp):

    /usr/local/bin/node automation/connector-delivery.js prepare --profile-email ai.jadonli09@gmail.com --link-id link_6ac224b8c2208191b3e218955d418956 --checked-at <UTC-ISO>

The CLI requires preflight evidence less than five minutes old before refresh.
This is agent-supplied evidence of the tool read, not independent connector auth.
Never fabricate it. prepare uses existing healthy refresh/render checkpoints,
$2 maximum Apify actor budget, separate Claude spend, cache/deduplication, and
inactivity catch-up rules. No Mail or Gmail send occurs in the command.

- fallback-existing: stop; that night already has an approved fallback claim/receipt; never send again.
- outside-window: stop and report missed window if this was a scheduled run.
- empty: report no images; do not send an empty email.
- sent: inspect status for the slot; verify/reconcile its receipt if needed; never resend.
- awaiting-delivery: claim once using manifest.jobId:

    /usr/local/bin/node automation/connector-delivery.js claim --job <YYYY-MM-DD>

The atomic claim returns claimToken and a manifest: targetDate, unique subject,
exact sender/recipient/link, ordered file paths, MIME types, byte sizes, SHA-256
of raw PNG bytes, and manifestHash. Preserve these. Claim saves sending BEFORE
calling Gmail. A competing/repeated claim fails. Never delete a claim to retry.
Check current Pacific slot/cutoff again immediately before sending.

The claim also returns an attachments array of placeholders. Never read, encode or
print the image bytes yourself: pass that array unchanged. The PreToolUse hook
automation/gmail-hook.js (loaded by scheduled-agent.sh through
automation/nightly-hook-settings.json) checks the message against the claim, swaps
each placeholder for the verified file bytes, and allows only one send per claim.
A denied send was not sent: fix the reason it gives and call send_message again,
unless the reason says to reconcile, then use the recovery section. Without the
hook loaded, stop; a placeholder must never be delivered as content.
Send exactly one message with send_message: to=[manifest.to], subject=manifest.subject,
plain-text body containing the targetDate, and attachments=the claim's attachments
array (send_message has no from/link field; the preflight identity is the sender). Include manifest.requiredBodyText verbatim when nonempty and
include manifest.coverageLine verbatim as its own line (it says how many clubs had new posts,
how many returned none, which Instagram blocked and any handle that no longer exists; the hook
rejects a body without it). Do not claim specific events are missing. requiredBodyText is empty on healthy nights; do not add a coverage warning then. Text body identifies
targetDate, with all image/png attachments
in manifest order and exact filenames. Do not add other recipients or files.
Do not send if any manifest check fails. Do not call the Apple Mail adapter.

On a successful Gmail result containing message ID, IMMEDIATELY persist it:

    /usr/local/bin/node automation/connector-delivery.js acknowledge --job <JOB> --claim <TOKEN> --message-id <GMAIL-ID>

Then call get_message on that exact ID twice: messageFormat PLAIN_TEXT, then RAW.
The PostToolUse hook saves both Gmail results as 0600 files under
.hermes/nightly/<night>/ and replaces the RAW reply with a short stub, so the
stub is expected. Then run:

    /usr/local/bin/node automation/connector-delivery.js verify-received --job <JOB> --claim <TOKEN>

It builds the evidence from those saved results, decoding and hashing the received
attachments itself, and checks sender, sole recipient, exact subject, SENT and INBOX
labels, required warning text, and attachment order, filename, MIME type, size and
SHA-256. Do not hand-build evidence. If INBOX is not yet set, wait and repeat both
get_message calls before rerunning it.

Report target date, page count, Gmail message ID and verified/submitted state.
If Inbox is delayed or verification fails, keep the receipt; do not resend.

## Ambiguous send / interruption / recovery

    /usr/local/bin/node automation/connector-delivery.js status --job <JOB>

A job with connector.status=sending already consumed its claim. Search only the
exact deterministic subject, sender and recipient for that job in Gmail. Read
candidate metadata/attachments and validate against the saved manifest hash and
fresh file manifest. If exactly one full match exists, acknowledge that message
ID with the saved token and verify normally. If absent, multiple, or uncertain,
STOP and report; absence in search is not proof nothing was sent. The hooks only
capture a message after its acknowledge, so re-read it with get_message then. Do not resend,
clear state, start another actor, or substitute today's image for an old slot.
A job with an existing receipt uses that exact message ID, never another send.
Acknowledgement may happen after cutoff to record an already completed send.

State lives in .hermes/nightly/<night>/job.json. Keep it durable. Overlap/stale
locks fail closed; do not remove them automatically. Delivery failure doesn't
undo a successful refresh watermark. The next normal run uses existing coverage.

## Best-effort coverage policy (authorized October 14)

Pipeline completion and coverage completeness are separate. Valid posts continue
through cached extraction and Sheet writes even when other accounts have coverage
gaps. Failed extraction/Sheet writes, an uncertain paid request, exceeded budget,
invalid manifests, and unsafe delivery state still stop the run.

Coverage records classify ambiguous-empty, blocked, missing-handle, absent-input,
partial-pagination, unusable/provider-error, unknown diagnostics and cap saturation.
Daily-rate deviations are separate sizing advisories, not inferred missing posts. Clean observed results below the cap, with available
actor diagnostics and no known failures, may advance only their own boundary.
That is observed provider coverage, not independent proof of Instagram completeness.
No current provider field certifies a normal empty window: no_items with an empty
requestErrorMessages list remains ambiguous, never fabricated as confirmed-empty.
Owner and coauthor URLs are retained as related content, not proof of full input coverage.

State: .hermes/nightly/account-coverage.json retains each account's coveredFrom or
gapSince and latest evidence. Unknown/failed accounts never advance; a clean but
narrower window cannot clear an older gap. Scope changes preserve unchanged
accounts' gaps and archive removed-account history. This ledger does NOT determine
the ordinary actor's retrieval window.

Normal planning uses .hermes/pipeline-activity.json (version 2): the START of the
last full-account run that was source-healthy, meaning Instagram blocked at most 25%
of requested accounts. A blocked night is never recorded as activity, and
version-1 records are ignored. Every night re-scans at least the last 4 Pacific days
(cap 2 posts per day in the window, minimum 8). After blocked or missed nights the
window widens back to the last healthy run, never more than 11 days (cap 22). New
account scope or no trustworthy activity uses 11 days. Failed/interrupted refreshes
and subset runs cannot supply activity; a healthy completed refresh followed by a
rendering or delivery failure can.

Existing jobs retain saved plans and original paid actor inputs. No migration may
rewrite sent/verified records, paid intents, coverage history or delivery claims.
The separate recovery-plan.js remains advisory-only, cannot start actors and has
no extra budget. The $2 actor ceiling and separate Claude usage remain unchanged.

For NEW jobs, observedCoverageReport retains the actual current-window evidence.
coverageReport additionally qualifies unresolved historical gaps for publication.
A historical-gap means a clean latest window did not recover its older boundary;
it is not a newly blocked request. Historical gaps and ambiguous-empty accounts are
normal and do NOT warrant an email warning. Strict publication still blocks
unresolved coverage.

The email warns only on a blocked night. Then the manifest subject ends with
"— scrape blocked for N of M clubs" and manifest.requiredBodyText holds the exact
warning; include it verbatim. On healthy nights requiredBodyText is empty: add no
coverage warning to the subject or body. Never alter manifest.subject. Verify saves
actual received bodyText in evidence, alongside attachment verification. Report a
blocked night to the parent as a qualified delivery.

Strict mode remains available with coverageMode="strict" in the same config;
it blocks reports with any unresolved coverage uncertainty. Do not change an
in-progress job's mode or delete safeguards to retry. The October 13 failed job
and separately verified fallback remain unchanged and must not be replayed.

Research context: independent public checks found CE, AMWA and Philosophy profiles
accessible with older visible posts. Blocked requests therefore prove uncertainty,
not missing recent events. Cached coauthored posts include Civics and Neuroscience;
MUN's two independently observed recent owned posts are also present. A provider
reordered-grid/date-filter bug was reportedly fixed October 13; it is not established
as the cause for this build/run:
https://apify.com/apify/instagram-post-scraper/issues/not-retrieving-all-p-lI1kVEtkxTWygTQD6

## Owner-approved resend of a corrected story (manual only)

Scheduled turns never resend. When the parent explicitly asks for a corrected
story to be sent again for a night that was already delivered (for example after
a rendering fix), the delivered job.json stays untouched and a separate,
numbered resend record is used instead:

    /usr/local/bin/node story.js --date=<targetDate> --out=.hermes/nightly/<night>/resend-<n>-images
    /usr/local/bin/node automation/resend.js claim --job <night> --dir .hermes/nightly/<night>/resend-<n>-images --reason "<parent's request>"

claim refuses an undelivered night, a night past its 06:00 cutoff, and images
that are not exactly story-<targetDate>-p1..pN.png at 1080x1920 under the night
directory. It returns n, claimToken, to, subject ("... (corrected)"),
coverageLine and placeholder attachments. Send with the same Gmail connector and
hook as a nightly turn: to, subject, a body naming targetDate and containing
coverageLine verbatim, and the placeholder attachments unchanged. The hook
(automation/gmail-hook.js) swaps in the verified bytes and allows one send per
resend claim. Then:

    /usr/local/bin/node automation/resend.js acknowledge --job <night> --n <n> --claim <token> --message-id <id>
    (get_message PLAIN_TEXT, then RAW, on that id)
    /usr/local/bin/node automation/resend.js verify-received --job <night> --n <n> --claim <token>
