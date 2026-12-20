# Put the class editor on a server

Any Ubuntu 24.04 server works if you can log in with an SSH key, use `sudo`, and open ports 80 and 443. The steps below are for Oracle. On another host, make the server there, put its login name in `SSH_USER`, and start at step 5.

# Oracle

Run the commands in Terminal on your Mac, from this project's folder:

    cd class-editor
    chmod +x deploy/*.sh     # only once: lets the scripts run

Oracle changes its screens now and then, so a button may have a slightly different name.

**Before real students use it:** get your district's OK to keep student accounts and work on an Oracle server. You can do every step below first with made-up accounts.

## 1. Oracle account

Sign up at https://www.oracle.com/cloud/free/. It asks for a credit card to check who you are. Choose the **home region** nearest your school. You can't change it later, and the free server has to be there.

## 2. Make a key

The key lets your Mac, and nobody else, control the server.

    ssh-keygen -t ed25519 -f ~/.ssh/class-editor -C class-editor

Never share `~/.ssh/class-editor`. The other file, `class-editor.pub`, is the one you give Oracle. To copy it:

    pbcopy < ~/.ssh/class-editor.pub

## 3. Create the server

First the network: **Networking > Virtual cloud networks > Start VCN Wizard > Create VCN with Internet Connectivity**. Name it `class-editor` and keep the other choices.

Then **Compute > Instances > Create instance**:

| Setting | Choose |
|---|---|
| Image | Canonical Ubuntu 24.04 (not "Minimal") |
| Shape | Ampere, `VM.Standard.A1.Flex`, **1 OCPU and 1 GB memory** |
| Network | The `class-editor` network and its **public** subnet |
| Public IPv4 address | Yes |
| SSH keys | Paste public key, then paste what you copied in step 2 |
| Boot volume | Leave the default size |

Check that it says **Always Free-eligible**. If you see "Out of capacity", try another availability domain or try again later.

Why only 1 GB? It's enough for this site, and Oracle may take back free servers that look idle. An Arm server counts as idle only if its processor, network **and** memory use all stay under 20% for a week. A small server's memory is fuller. This lowers the risk but doesn't remove it, so keep backups on your Mac.

## 4. Open the web ports

Open the network you made, then its **public subnet**, then its **Default Security List**. Choose **Add Ingress Rules** and add two rules:

| Source CIDR | IP protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | 80 |
| `0.0.0.0/0` | TCP | 443 |

## 5. Web address

You need a web address (domain) for HTTPS. Buy one, or ask your district for one like `blocks.yourschool.org`. Where the address is managed, add an **A record** that points to the server's public IP address.

Don't use "Scratch" in the address: it's a trademark. School filters often block brand-new addresses, so check it on a student Chromebook early and ask IT to allow it if needed.

## 6. Send the site

    cp deploy/server.conf.example deploy/server.conf
    open -e deploy/server.conf

Fill in `SERVER_IP` and `DOMAIN`, save, then:

    deploy/push.sh

The first time, type `yes` when asked about connecting. Setup takes a few minutes and ends with a link for creating your teacher account. Open it right away and don't share it. The server starts with no students or projects; nothing from your Mac's `data` folder is sent.

## 7. Before students start

1. Get the district's OK.
2. Publish this folder's code **without `data`, `editor` or `deploy/server.conf`**, for example on GitHub. Put its address in `SOURCE_URL` in `deploy/server.conf` and run `deploy/push.sh` again.
3. Make a test student. On a student Chromebook, sign in, make a project, add a costume and a sound from the library, and save.
4. Try a backup and a restore (below).

## Looking after it

**Send a change:** `deploy/push.sh`. It backs up student work first, and goes back to the old version if the new one won't start. Open editors lose the connection for a few seconds, then keep trying to save.

**Back up:** the server makes a backup every night and keeps the newest 14. Those are lost if the server is, so copy one to your Mac every week:

    deploy/get-backup.sh

Copies go in `data/server-backups`. They contain student work. Delete old ones yourself.

**Restore:**

    deploy/restore.sh data/server-backups/class-editor-DATE.tar.gz

This replaces everything on the server. To move to a new server, do steps 3 to 6 there, then restore. Deleting a student doesn't remove them from backups: server backups age out after 14 more are made, and copies on your Mac stay until you delete them.

**If something is wrong:**

    ssh -i ~/.ssh/class-editor ubuntu@SERVER_IP
    sudo journalctl -u class-editor -n 50     # the site's messages
    sudo journalctl -u caddy -n 50            # web address and HTTPS messages

Security updates install themselves. If one needs a restart, it happens at 09:30 UTC (1:30 or 2:30 a.m. Pacific).
