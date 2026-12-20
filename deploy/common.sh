# Shared by push.sh, get-backup.sh and restore.sh. Runs on the Mac.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
conf="$here/server.conf"
[ -f "$conf" ] || { echo "Missing deploy/server.conf. Copy server.conf.example to server.conf and fill it in."; exit 1; }
source "$conf"
[[ "${SERVER_IP:-}" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || { echo "Set SERVER_IP in deploy/server.conf to the server's IP address."; exit 1; }
[[ "${DOMAIN:-}" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] || { echo "Set DOMAIN in deploy/server.conf, like blocks.example.com (no https://)."; exit 1; }
[ -f "${SSH_KEY:-}" ] || { echo "Can't find the key file ${SSH_KEY:-}. See step 2 of the guide."; exit 1; }
SSH_USER="${SSH_USER:-ubuntu}"
[[ "$SSH_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || { echo "SSH_USER in deploy/server.conf is not valid."; exit 1; }
on_server() { ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=15 "$SSH_USER@$SERVER_IP" "$@"; }
