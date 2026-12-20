import fs from 'node:fs';
import path from 'node:path';
import {createApp} from './app.mjs';

const root = path.resolve(import.meta.dirname, '..');
const editorDir = path.join(root, 'editor');
if (!fs.existsSync(path.join(editorDir, 'scratch-gui-standalone.js'))) {
    console.error('The Scratch editor is not downloaded yet. Run this first: npm run setup');
    process.exit(1);
}
const {PORT = '8080', HOST = '127.0.0.1', DATA_DIR, SITE_NAME, SOURCE_URL, BEHIND_HTTPS, SITE_URL} = process.env;
const app = createApp({
    dataDir: path.resolve(DATA_DIR ?? path.join(root, 'data')),
    editorDir,
    webDir: path.join(root, 'web'),
    siteName: SITE_NAME || undefined,
    sourceUrl: SOURCE_URL,
    behindHttps: BEHIND_HTTPS === '1'
});
app.server.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Try: PORT=8090 npm start` : e.message);
    process.exit(1);
});
const siteUrl = SITE_URL || `http://localhost:${PORT}`;
app.server.listen(Number(PORT), HOST, () => {
    console.log(`Running at ${siteUrl}  (press Control-C to stop)`);
    if (app.setupCode()) {
        console.log(`\nCreate your teacher account here:\n  ${siteUrl}/setup?code=${app.setupCode()}\n`);
    }
});
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        app.server.close(() => process.exit(0));
        app.server.closeAllConnections();
    });
}
