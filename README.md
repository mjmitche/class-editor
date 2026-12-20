# Class editor

A class-only site around the open source Scratch editor: student accounts, auto-save, and a teacher page that shows everyone's projects. There is no Explore page, no search and no sharing, and students can't open `.sb3` files. Teachers can, from the File menu in their own projects.

## Start it

Needs Node.js 24 or newer.

    npm run setup     # only once: downloads the editor
    npm start

The first start prints a link for creating your teacher account. After that, go to http://localhost:8080. Press Control-C to stop.

Optional: `npm run fetch-library` downloads Scratch's whole costume and sound library ahead of time. Otherwise each file is downloaded the first time someone uses it.

## Good to know

- **Saving:** about 30 seconds after a change, when switching tabs, and when leaving through the logo, folder or Sign out. If a save fails, it keeps trying.
- **Versions:** an older copy is kept about every 10 minutes of work, up to 50 per project.
- **Deleted projects:** students can't see them, but you can bring them back (Projects, then Show deleted).
- **Deleted students:** gone from the site for good, with all their projects (older backups still have them). Drawings, photos and recordings no project uses are erased within about two days.
- **Passwords:** stored scrambled, so you can reset one but not look it up.
- **Won't work while scratch.mit.edu is blocked:** the Text to Speech and Translate blocks.

## Your data

Everything is in the `data` folder. To back it up, stop the site and copy that folder. It holds student work, so don't share it or upload it to GitHub (`.gitignore` already leaves it out).

## Settings

Put these before `npm start`, for example `PORT=8090 npm start`.

| Setting | What it does |
|---|---|
| `PORT` | Port number (8080) |
| `SITE_NAME` | Name shown on the site (Block Workshop). Don't use "Scratch": it's a trademark |
| `HOST=0.0.0.0` | Lets other computers on your network connect. Passwords are not encrypted this way, so only use it for a short test with made-up accounts |
| `DATA_DIR` | Where to keep the data |
| `SOURCE_URL` | Link to this site's source code, shown on the About page |
| `SITE_URL` | The site's public address, used in the teacher setup link |
| `BEHIND_HTTPS=1` | Set this once the site runs behind HTTPS on a real server |

## Try it at a public address

For a short test with made-up accounts only. Needs `cloudflared` (`brew install cloudflared`):

    deploy/try-online.sh

It prints a temporary address that works until you press Control-C. It uses its own accounts and projects, in `data/online-test`. The address is new each time. If it doesn't open after a minute or two, stop the script and start it again.

## Before students use it

1. Check with your district about student data.
2. Put it on a server with HTTPS and automatic backups: see [deploy/README.md](deploy/README.md).
3. Publish this folder's code (without `data`, `editor`, `deploy/server.conf` and any logos you can't share) and set `SOURCE_URL`. The editor's AGPL license requires offering the source.

## Logo

`web/logo.png` (300 x 300) and `web/logo-small.png` (64 x 64) are placeholders. Replace them with your own, using the same names.

## Code

`server/` is the site, `web/` is the pages, `deploy/` puts it on a server, and `test/` has the tests (`npm test`). `web/editor.js` connects the Scratch editor to the site. The editor is an unmodified copy of `@scratch/scratch-gui` 16.1.0. License: AGPL-3.0.
