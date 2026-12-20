#!/bin/bash
# Sets up the server the first time, and sends updates after that. Runs on the Mac.
# Student work on the server is not changed.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

echo "Sending the site to $SERVER_IP..."
# The data folder is never sent.
COPYFILE_DISABLE=1 tar --no-xattrs -C "$here/.." --exclude .DS_Store -czf - \
    server web package.json LICENSE README.md deploy/install.sh deploy/backup.mjs deploy/restore-on-server.sh deploy/server.conf |
    on_server 'rm -rf ~/class-editor-upload && mkdir -m 700 ~/class-editor-upload && tar -xzf - -C ~/class-editor-upload'
on_server 'sudo bash ~/class-editor-upload/deploy/install.sh'
