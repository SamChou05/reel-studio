#!/bin/bash
set -e
cd "$(dirname "$0")"
plist="$HOME/Library/LaunchAgents/com.reelstudio.runner.plist"
studio_node="$(/usr/bin/plutil -extract ProgramArguments.0 raw -o - "$plist")"
export PATH="$(dirname "$studio_node"):$PATH"
exec "$studio_node" ./connect-linq.mjs
