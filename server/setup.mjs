// Downloads the prebuilt Scratch editor into ./editor. Run once: npm run setup
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const VERSION = '16.1.0';
const INTEGRITY = 'sha512-+F9KmPYn+oooAOCiNR6Z/zPIe3a3v/tmTuxHEYEVH53/YrTksq/QRD/427qAUOTdX4UpYW3jgqnUVvyhydrUIQ==';
const URL_ = `https://registry.npmjs.org/@scratch/scratch-gui/-/scratch-gui-${VERSION}.tgz`;
const root = path.resolve(import.meta.dirname, '..');
const dest = path.join(root, 'editor');

console.log(`Downloading the Scratch editor ${VERSION} (about 100 MB)...`);
const res = await fetch(URL_);
if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
const tgz = Buffer.from(await res.arrayBuffer());
const actual = 'sha512-' + createHash('sha512').update(tgz).digest('base64');
if (actual !== INTEGRITY) throw new Error('The download does not match the expected checksum. Nothing was installed.');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'class-editor-'));
try {
    const file = path.join(tmp, 'gui.tgz');
    fs.writeFileSync(file, tgz);
    console.log('Unpacking...');
    execFileSync('tar', ['-xzf', file, '-C', tmp, '--exclude', '*.map', '--exclude', 'package/dist/types']);
    const pkg = path.join(tmp, 'package');
    fs.rmSync(path.join(pkg, 'dist/scratch-gui.js'), {force: true});
    fs.rmSync(dest, {recursive: true, force: true});
    fs.cpSync(path.join(pkg, 'dist'), dest, {recursive: true});
    // The starter project's pictures and sounds. The editor has its own copies, so it never uploads them.
    fs.mkdirSync(path.join(dest, 'defaults'));
    const defaults = path.join(pkg, 'src/lib/default-project');
    for (const name of fs.readdirSync(defaults)) {
        if (/^[0-9a-f]{32}\./.test(name)) fs.copyFileSync(path.join(defaults, name), path.join(dest, 'defaults', name));
    }
    fs.copyFileSync(path.join(pkg, 'LICENSE'), path.join(dest, 'LICENSE'));
    fs.copyFileSync(path.join(pkg, 'TRADEMARK'), path.join(dest, 'TRADEMARK'));
    fs.writeFileSync(path.join(dest, 'VERSION'), VERSION);
} finally {
    fs.rmSync(tmp, {recursive: true, force: true});
}

console.log('Compressing files so they load faster on student computers...');
for (const name of fs.readdirSync(dest, {recursive: true})) {
    const f = path.join(dest, name);
    if (!/\.(js|wasm|svg|json|css)$/.test(name) || fs.statSync(f).size < 2048) continue;
    fs.writeFileSync(f + '.gz', zlib.gzipSync(fs.readFileSync(f), {level: 9}));
}
console.log('Done. Start the site with: npm start');
