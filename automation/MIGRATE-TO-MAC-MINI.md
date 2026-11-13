# Moving the Hermes pipeline to the Mac Mini

**Which Hermes is which.** This file is about **the Hermes pipeline**: this repo
(github.com/jadonli09/hermes), which scrapes MSJ club Instagram accounts and emails
the daily events Story from ai.jadonli09@gmail.com. It is **not** about
**Hermes Agent by Nous Research**, the separate AI agent app already running on the
Mac Mini. The two only share a name. Nothing here installs, configures or removes
Hermes Agent, and Hermes Agent does not run the pipeline. Claude Code runs the
pipeline's nightly turn.

Path names: the pipeline keeps its state in `~/Projects/Hermes/.hermes/` (inside
the repo). Hermes Agent keeps its own files elsewhere (typically `~/.hermes/` in
the home folder). They are different folders. Never merge or delete either one.

## Done on the laptop (November 12, 2026)

- [x] Scheduler files no longer hardcode `/Users/jadonli`: `scheduled-agent.sh`
      finds the repo from its own location, and the hook settings and LaunchAgent
      plist are templates rendered per machine.
- [x] Added `automation/install-launchagent.sh` (install, or `--remove`).
- [x] Laptop LaunchAgent removed (`launchctl bootout` and the plist deleted), so the
      two machines can never both send. To bring it back on the laptop:
      `zsh automation/install-launchagent.sh`.
- [x] Work committed and pushed on branch `launchagent-scheduler`.
- [x] Transfer bundle created: `~/Desktop/hermes-transfer-2026-11-12.tgz` on the
      laptop (mode 600). It holds the files git does not carry:
      `google-credentials.json`, `.hermes/` (sent/claim history, caches, nightly
      config), `out/`, `assets/logo/*.png` and `env-from-laptop.txt` (the laptop
      `.env` with APIFY_TOKEN, ANTHROPIC_API_KEY and the Instagram login blanked).

## Your steps

1. **New Apify token.** Apify rotated every token after their November 9–10
   breach; the laptop's token now returns 401 (that is why the November 12 run
   stopped). Copy the new one from Apify Console → Settings → API & Integrations.
2. **Check Apify Console → Runs** for any run started around **November 12,
   9:03 PM Pacific** (05:03 UTC on November 13). There should be none: the start
   request was refused with 401. The Mini setup needs this answer (see step 6).
3. **AirDrop** `~/Desktop/hermes-transfer-2026-11-12.tgz` to the Mini and leave it
   in the Mini's `~/Downloads`. It contains a Google service-account key: delete it
   from both Desktops/Downloads once setup is done.
4. **On the Mini, sign in to:**
   - the macOS user **`jadonli`** if you can. About 100 state files store
     `/Users/jadonli/Projects/Hermes/...` paths. A different user name still works
     for new runs, but old jobs' recorded paths will not resolve.
   - Google Drive for Desktop, as **ai.jadonli09@gmail.com** (Stories are written
     into that Drive folder).
   - Claude Code, with the **same claude.ai account** as the laptop, so the Gmail
     connector for ai.jadonli09@gmail.com is attached.
   - GitHub (`gh auth login`), so the repo can be cloned.
5. **Keep the Mini awake and logged in at 9:03 PM:** System Settings → Users &
   Groups → automatic login as `jadonli`; Energy → prevent automatic sleeping.
   LaunchAgents only run while that user is logged in.
6. **Paste the prompt below into Claude Code on the Mini.** Do not give it to
   Hermes Agent. Answer its questions; it will ask for the step 2 result and
   have you type the API keys into `.env` yourself.

## Prompt for Claude Code on the Mac Mini

```text
Set up the Hermes pipeline on this Mac Mini, moved from my MacBook.

Names: "the Hermes pipeline" means my repo github.com/jadonli09/hermes (MSJ club
Instagram -> nightly events email from ai.jadonli09@gmail.com), which must live at
~/Projects/Hermes. "Hermes Agent" means the separate Nous Research agent already
installed on this Mac. They are unrelated. Do not read, change, stop, update or
uninstall Hermes Agent or anything of its (including ~/.hermes in my home folder
and any launchd job that is not com.hermes.nightly-agent). Only touch
~/Projects/Hermes and ~/Library/LaunchAgents/com.hermes.nightly-agent.plist.

Work through these in order and stop to ask me when a step fails:

1. Check: macOS user name (should be jadonli; if not, tell me and continue),
   /usr/local/bin/node is Node 22 (if missing or wrong, tell me how to install the
   official Node 22 .pkg or to symlink Homebrew's node there; do not proceed until
   it exists), ~/.local/bin/claude exists, and gh is logged in.
2. Make sure nothing is already at ~/Projects/Hermes. If something is, stop and
   show me what it is. Otherwise clone github.com/jadonli09/hermes there and
   check out branch launchagent-scheduler. Run npm ci, then
   npx playwright install chromium, then npm test. All tests must pass.
3. Extract ~/Downloads/hermes-transfer-2026-11-12.tgz into ~/Projects/Hermes
   (it adds google-credentials.json, .hermes/, out/, assets/logo/*.png and
   env-from-laptop.txt). Run chmod 600 google-credentials.json and
   chmod -R go-rwx .hermes.
4. Rename env-from-laptop.txt to .env (chmod 600). Tell me to open it myself and
   fill in APIFY_TOKEN (my new, post-breach token) and ANTHROPIC_API_KEY. Never
   ask me to paste keys into this chat and never print .env values. Wait until I
   say done. Then confirm the STORY_OUT_DIR folder exists (Google Drive for Desktop
   signed in as ai.jadonli09@gmail.com); if not, stop and tell me.
5. Outstanding Apify marker: .hermes/apify/*-outstanding.json points at the
   November 12 job, whose Apify start request failed with HTTP 401 (old token
   revoked by Apify's security reset), so no run should exist. Ask me whether
   Apify Console shows any run started around 2026-11-12 21:03 Pacific. If I say
   none, move (do not delete) that marker into .hermes/apify/resolved/ and add a
   note file beside it saying "401 at start, no run created, confirmed by owner
   in Apify Console on <today>". If I say a run exists, stop and follow
   automation/README.md's recovery steps with me instead.
6. Gmail connector: find the attached Gmail connector whose server instructions
   say "Account address: ai.jadonli09@gmail.com". If its tool prefix is not
   mcp__claude_ai_Gmail_e22fb171, update only the GMAIL= line in
   automation/scheduled-agent.sh to the new prefix and tell me. Never use the
   jadonli2020@gmail.com connector.
7. Verify the Apify token without paying for a run: do a GET to
   https://api.apify.com/v2/users/me with the token read from .env inside the
   command (do not echo it); report only the HTTP status and username.
8. Smoke test (read-only, sends nothing):
   HERMES_AGENT_TEST=1 zsh automation/scheduled-agent.sh
   then show me the last line of .hermes/agent-runs/history.log. It must be
   TEST-OK. If it is not, show me the matching .err file and stop.
9. Install the schedule: zsh automation/install-launchagent.sh. Confirm with
   launchctl print gui/$(id -u)/com.hermes.nightly-agent that it is loaded, and
   that launchctl list shows exactly one com.hermes.nightly-agent.
10. Check sleep settings with pmset -g and tell me if the Mini could be asleep at
    21:03 Pacific (sleep should be 0, or a wake scheduled just before).

Finish with a short summary: what passed, what I still need to do, and a
reminder to delete hermes-transfer-2026-11-12.tgz from this Mac and my laptop.
```

## After the first real night

- `.hermes/agent-runs/history.log` on the Mini should end with `SENT ...` or
  `NOTHING ...`. Notifications now appear on the Mini, not the laptop.
- The laptop copy of the repo is now only for editing code. Push changes, then
  `git pull` on the Mini. Don't reinstall the laptop LaunchAgent unless the Mini's
  one is removed first (`zsh automation/install-launchagent.sh --remove`).
