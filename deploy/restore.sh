#!/bin/bash
# Replaces everything on the server with a backup from this Mac.
# deploy/restore.sh data/server-backups/class-editor-....tar.gz
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
file="${1:-}"
[ -f "$file" ] || { echo "Give the backup file to restore, for example:"; echo "  deploy/restore.sh data/server-backups/class-editor-2027-01-15_083000.tar.gz"; exit 1; }
tar -tzf "$file" | grep '^class.db$' >/dev/null || { echo "That is not a class editor backup."; exit 1; }
echo "This replaces all accounts and projects on $DOMAIN with the ones in $(basename "$file")."
read -r -p "Type restore to continue: " answer
[ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }
on_server 'umask 077; cat > ~/class-editor-restore.tar.gz' < "$file"
on_server 'sudo /opt/class-editor/restore.sh "$HOME/class-editor-restore.tar.gz"; s=$?; rm -f ~/class-editor-restore.tar.gz; exit $s'
