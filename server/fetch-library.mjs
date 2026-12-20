// Optional: downloads Scratch's whole costume and sound library ahead of time.
import path from 'node:path';
import {makeAssets} from './assets.mjs';

const root = path.resolve(import.meta.dirname, '..');
const assets = makeAssets({dataDir: process.env.DATA_DIR ?? path.join(root, 'data'), editorDir: path.join(root, 'editor')});
const names = [...assets.library];
if (!names.length) throw new Error('Run "npm run setup" first.');
let done = 0;
const failed = [];
const worker = async () => {
    for (let name; (name = names.pop());) {
        try {
            await assets.find(name);
        } catch (e) {
            failed.push(e.message);
        }
        if (++done % 100 === 0) console.log(`${done} of ${assets.library.size}`);
    }
};
await Promise.all([1, 2, 3, 4].map(worker));
console.log(`Finished: ${assets.library.size - failed.length} of ${assets.library.size} files are saved.`);
if (failed.length) {
    console.log(failed.slice(0, 10).join('\n'));
    process.exitCode = 1;
}
