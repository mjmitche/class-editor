// Costumes and sounds. Files are named by the md5 of their contents.
import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ASSET_NAME = /^[0-9a-f]{32}\.(svg|png|jpg|jpeg|bmp|gif|wav|mp3)$/;
export const ASSET_TYPES = {
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    bmp: 'image/bmp', gif: 'image/gif', wav: 'audio/wav', mp3: 'audio/mpeg'
};
const CDN = 'https://cdn.assets.scratch.mit.edu/internalapi/asset';

const md5 = data => createHash('md5').update(data).digest('hex');
const writeAtomic = (file, data) => {
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
};

export const libraryNames = editorDir => {
    const names = new Set();
    for (const kind of ['costumes', 'backdrops', 'sounds', 'sprites']) {
        const file = path.join(editorDir, 'libraries', `${kind}.json`);
        if (!fs.existsSync(file)) continue;
        for (const m of fs.readFileSync(file, 'utf8').matchAll(/[0-9a-f]{32}\.[a-z0-9]{3,4}/g)) {
            if (ASSET_NAME.test(m[0])) names.add(m[0]);
        }
    }
    return names;
};

export const makeAssets = ({dataDir, editorDir, fetchImpl = fetch}) => {
    const own = path.join(dataDir, 'assets');
    const cache = path.join(dataDir, 'library');
    fs.mkdirSync(own, {recursive: true});
    fs.mkdirSync(cache, {recursive: true});
    const defaults = path.join(editorDir, 'defaults'); // the starter project's files
    const library = libraryNames(editorDir);
    const pending = new Map();

    // Only files in Scratch's own library are ever fetched from Scratch.
    const fetchLibrary = async name => {
        const res = await fetchImpl(`${CDN}/${name}/get/`, {signal: AbortSignal.timeout(20000)});
        if (!res.ok) throw new Error(`Scratch library returned HTTP ${res.status} for ${name}`);
        const data = Buffer.from(await res.arrayBuffer());
        // A web filter can answer with its own page, so check before caching.
        if (md5(data) !== name.slice(0, 32)) throw new Error(`Unexpected contents for ${name}`);
        writeAtomic(path.join(cache, name), data);
    };

    return {
        library,
        // Path of the asset on disk, or null if there's no such asset.
        async find (name) {
            if (!ASSET_NAME.test(name)) return null;
            for (const dir of [own, cache, defaults]) {
                if (fs.existsSync(path.join(dir, name))) return path.join(dir, name);
            }
            if (!library.has(name)) return null;
            if (!pending.has(name)) {
                pending.set(name, fetchLibrary(name).finally(() => pending.delete(name)));
            }
            await pending.get(name);
            return path.join(cache, name);
        },
        save (name, data) {
            if (!ASSET_NAME.test(name) || md5(data) !== name.slice(0, 32)) return false;
            const file = path.join(own, name);
            if (fs.existsSync(file)) fs.utimesSync(file, new Date(), new Date());
            else writeAtomic(file, data);
            return true;
        },
        // Deletes uploads that no project or older version uses. Recent files are
        // kept: the editor uploads them just before it saves the project.
        cleanUp (db, minAgeMs = 24 * 60 * 60 * 1000) {
            const used = new Set();
            for (const table of ['projects', 'versions']) {
                for (const {json} of db.prepare(`SELECT json FROM ${table}`).iterate()) {
                    for (const m of json.matchAll(/[0-9a-f]{32}/g)) used.add(m[0]);
                }
            }
            let removed = 0;
            for (const name of fs.readdirSync(own)) {
                const file = path.join(own, name);
                if (used.has(name.slice(0, 32)) || Date.now() - fs.statSync(file).mtimeMs < minAgeMs) continue;
                fs.rmSync(file);
                removed++;
            }
            return removed;
        }
    };
};
