// Makes one backup file while the site keeps running. Keeps the newest 14.
// node backup.mjs <data folder> <backup folder>
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync, backup} from 'node:sqlite';

const KEEP = 14;
const [dataDir, backupDir] = process.argv.slice(2).map(p => path.resolve(p));
if (!backupDir) throw new Error('Usage: node backup.mjs <data folder> <backup folder>');
if (!fs.existsSync(path.join(dataDir, 'class.db'))) throw new Error(`There is no class.db in ${dataDir}`);
fs.mkdirSync(backupDir, {recursive: true, mode: 0o700});

const work = fs.mkdtempSync(path.join(backupDir, '.working-'));
try {
    // The database goes first: every drawing it mentions is already saved as a file.
    const copy = path.join(work, 'class.db');
    const db = new DatabaseSync(path.join(dataDir, 'class.db'));
    await backup(db, copy);
    db.close();
    const check = new DatabaseSync(copy);
    const result = check.prepare('PRAGMA integrity_check').get().integrity_check;
    check.close();
    if (result !== 'ok') throw new Error(`The database copy is damaged: ${result}`);

    // Scratch's own library is left out: the site downloads it again when needed.
    for (const name of ['assets', 'thumbnails']) {
        const from = path.join(dataDir, name);
        if (fs.existsSync(from)) fs.cpSync(from, path.join(work, name), {recursive: true});
    }
    const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '');
    const file = path.join(backupDir, `class-editor-${stamp}.tar.gz`);
    const names = fs.readdirSync(work).filter(n => !/-(wal|shm|journal)$/.test(n));
    execFileSync('tar', ['-czf', `${file}.part`, '-C', work, ...names]);
    fs.chmodSync(`${file}.part`, 0o600);
    fs.renameSync(`${file}.part`, file);

    const old = fs.readdirSync(backupDir).filter(n => /^class-editor-.*\.tar\.gz$/.test(n)).sort().slice(0, -KEEP);
    for (const name of old) fs.rmSync(path.join(backupDir, name));
    console.log(`Saved ${file}`);
} finally {
    fs.rmSync(work, {recursive: true, force: true});
}
