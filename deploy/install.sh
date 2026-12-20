#!/bin/bash
# Runs on the server, started by push.sh. Safe to run again.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
upload="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$upload/deploy/server.conf"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "DOMAIN is not valid."; exit 1; }
base=/opt/class-editor

if [ ! -f /swapfile ]; then
    echo "Adding swap space..."
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [ ! -f /etc/apt/sources.list.d/caddy-stable.list ] || [ ! -f /etc/apt/sources.list.d/nodesource.list ]; then
    echo "Installing Node.js and Caddy (this can take a few minutes)..."
    apt-get -o DPkg::Lock::Timeout=600 update -q
    apt-get -o DPkg::Lock::Timeout=600 install -yq curl gnupg ca-certificates unattended-upgrades iptables-persistent
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
    curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    chmod 644 /usr/share/keyrings/nodesource.gpg /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    echo 'deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main' > /etc/apt/sources.list.d/nodesource.list
    echo 'deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main' > /etc/apt/sources.list.d/caddy-stable.list
fi
if ! command -v caddy >/dev/null || ! node --version 2>/dev/null | grep -q '^v24\.'; then
    apt-get -o DPkg::Lock::Timeout=600 update -q
    apt-get -o DPkg::Lock::Timeout=600 install -yq nodejs caddy
fi

# Security updates install themselves; the server restarts at night only when one needs it.
cat > /etc/apt/apt.conf.d/52class-editor <<'X'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "site=deb.nodesource.com"; "site=dl.cloudsmith.io"; };
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "09:30";
X

# Oracle's Ubuntu blocks web traffic in iptables (and Oracle warns against ufw). Harmless elsewhere.
for port in 80 443; do
    iptables -C INPUT -p tcp --dport $port -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport $port -j ACCEPT
done
netfilter-persistent save >/dev/null 2>&1

id class-editor >/dev/null 2>&1 || useradd --system --home-dir /var/lib/class-editor --shell /usr/sbin/nologin class-editor
install -d -m 755 $base
install -d -m 700 -o class-editor -g class-editor /var/lib/class-editor /var/backups/class-editor

echo "Installing the site..."
rm -rf $base/app.new
mkdir $base/app.new
cp -r "$upload/server" "$upload/web" "$upload/package.json" "$upload/LICENSE" "$upload/README.md" $base/app.new/
install -d $base/app.new/deploy
install -m 644 "$upload/deploy/backup.mjs" $base/app.new/deploy/backup.mjs
install -m 755 "$upload/deploy/restore-on-server.sh" $base/restore.sh
version="$(sed -n "s/^const VERSION = '\(.*\)';$/\1/p" "$upload/server/setup.mjs")"
[ -n "$version" ] || { echo "Could not read the editor version."; exit 1; }
if [ ! -f "$base/editor-$version/VERSION" ]; then
    node $base/app.new/server/setup.mjs
    rm -rf "$base/editor-$version"
    mv $base/app.new/editor "$base/editor-$version"
fi
ln -s "$base/editor-$version" $base/app.new/editor
chown -R root:root $base/app.new
chmod -R u=rwX,go=rX $base/app.new "$base/editor-$version"

quote() { local s=${1//\\/\\\\}; printf '"%s"' "${s//\"/\\\"}"; }
{
    echo "SITE_NAME=$(quote "${SITE_NAME:-}")"
    echo "SOURCE_URL=$(quote "${SOURCE_URL:-}")"
    echo "SITE_URL=https://$DOMAIN"
} > /etc/class-editor.env

cat > /etc/systemd/system/class-editor.service <<'X'
[Unit]
Description=Class editor
After=network-online.target
Wants=network-online.target

[Service]
User=class-editor
WorkingDirectory=/opt/class-editor/app
EnvironmentFile=/etc/class-editor.env
Environment=HOST=127.0.0.1 PORT=8080 BEHIND_HTTPS=1 DATA_DIR=/var/lib/class-editor
ExecStart=/usr/bin/node server/main.mjs
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ReadWritePaths=/var/lib/class-editor

[Install]
WantedBy=multi-user.target
X
cat > /etc/systemd/system/class-editor-backup.service <<'X'
[Unit]
Description=Back up the class editor

[Service]
Type=oneshot
User=class-editor
ExecStart=/usr/bin/node /opt/class-editor/app/deploy/backup.mjs /var/lib/class-editor /var/backups/class-editor
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/class-editor /var/backups/class-editor
X
cat > /etc/systemd/system/class-editor-backup.timer <<'X'
[Unit]
Description=Back up the class editor every night

[Timer]
OnCalendar=*-*-* 08:30:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
X
cat > /etc/caddy/Caddyfile <<X
$DOMAIN {
    header Strict-Transport-Security "max-age=31536000"
    reverse_proxy 127.0.0.1:8080
}
X
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || { echo "The web server settings are not valid."; exit 1; }

healthy() {
    for _ in $(seq 20); do
        curl -fsS -m 3 http://127.0.0.1:8080/api/site >/dev/null 2>&1 && return 0
        sleep 1
    done
    return 1
}
systemctl daemon-reload
# Keep a copy of student work from just before each update.
if [ -f /var/lib/class-editor/class.db ]; then systemctl start class-editor-backup.service; fi
rm -rf $base/app.old
[ ! -d $base/app ] || mv $base/app $base/app.old
mv $base/app.new $base/app
systemctl enable -q class-editor.service class-editor-backup.timer caddy
systemctl restart class-editor.service
if ! healthy; then
    echo "The new version did not start. Its messages:"
    journalctl -u class-editor -n 20 --no-pager -o cat
    if [ -d $base/app.old ]; then
        rm -rf $base/app.failed
        mv $base/app $base/app.failed
        mv $base/app.old $base/app
        systemctl restart class-editor.service
        healthy && echo "Went back to the version that was working."
    fi
    exit 1
fi
systemctl start class-editor-backup.timer
systemctl restart caddy

echo
echo "The site is running on the server."
if curl -fsS -m 10 --retry 8 --retry-delay 5 --retry-all-errors "https://$DOMAIN/api/site" >/dev/null 2>&1; then
    echo "It is ready at https://$DOMAIN"
else
    echo "But https://$DOMAIN does not answer yet. Check that the web address points to this server"
    echo "and that ports 80 and 443 are open in Oracle (steps 4 and 5 of the guide)."
fi
# Only the newest start's link works, so read messages from that start.
started="$(systemctl show -p InvocationID --value class-editor.service)"
link="$(journalctl "_SYSTEMD_INVOCATION_ID=$started" -o cat --no-pager | grep -o 'https://[^ ]*/setup?code=[^ ]*' | tail -1 || true)"
if [ -n "$link" ]; then
    echo
    echo "Create your teacher account here (don't share this link):"
    echo "  $link"
fi
