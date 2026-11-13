#!/bin/zsh
# Installs (or reinstalls) the Hermes nightly LaunchAgent for THIS checkout.
#
#   zsh automation/install-launchagent.sh            install and load
#   zsh automation/install-launchagent.sh --remove   unload and delete
#
# Renders automation/com.hermes.nightly-agent.plist (a template with
# __HERMES_ROOT__ placeholders) into ~/Library/LaunchAgents and loads it.
# Only touches the com.hermes.nightly-agent label.
set -eu
ROOT=${0:A:h:h}
LABEL=com.hermes.nightly-agent
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true

if [[ "${1:-}" == --remove ]]; then
  rm -f "$DEST"
  echo "Removed $LABEL."
  exit 0
fi

mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/.hermes/agent-runs"
sed "s|__HERMES_ROOT__|$ROOT|g" "$ROOT/automation/$LABEL.plist" > "$DEST"
plutil -lint "$DEST"
launchctl bootstrap "$DOMAIN" "$DEST"
echo "Installed $LABEL for $ROOT"
launchctl print "$DOMAIN/$LABEL" | grep -E 'state|path' | head -5
