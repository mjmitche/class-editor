#!/bin/bash
# Makes a fresh backup on the server and copies it to this Mac.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
dest="$here/../data/server-backups"
mkdir -p "$dest"
chmod 700 "$dest"
on_server 'sudo systemctl start class-editor-backup.service'
name="$(on_server 'sudo ls /var/backups/class-editor' | grep -E '^class-editor-[0-9_-]+\.tar\.gz$' | sort | tail -1)"
[ -n "$name" ] || { echo "No backup was found on the server."; exit 1; }
trap 'rm -f "$dest/$name.part"' EXIT
on_server "sudo cat /var/backups/class-editor/$name" > "$dest/$name.part"
tar -tzf "$dest/$name.part" | grep '^class.db$' >/dev/null || { echo "The copy is damaged. Try again."; exit 1; }
chmod 600 "$dest/$name.part"
mv "$dest/$name.part" "$dest/$name"
echo "Copied to scratch/class-editor/data/server-backups/$name"
