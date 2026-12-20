#!/bin/bash
# Runs on the server, started by restore.sh on the Mac.
set -euo pipefail
file="$1"
data=/var/lib/class-editor
new=/var/lib/class-editor.new
rm -rf $new
install -d -m 700 $new
tar -xzf "$file" -C $new --no-same-owner
[ -f $new/class.db ] || { echo "That backup has no class.db. Nothing was changed."; rm -rf $new; exit 1; }
chown -R class-editor:class-editor $new
systemctl stop class-editor.service
before="/var/lib/class-editor.before-restore-$(date -u +%Y%m%d-%H%M%S)"
mv $data "$before"
mv $new $data
systemctl start class-editor.service
echo "Restored. What was there before is still on the server in $before"
echo "It holds student work, so delete it once everything looks right."
