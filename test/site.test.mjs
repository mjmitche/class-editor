import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {createApp} from '../server/app.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'class-editor-test-'));
const md5 = d => createHash('md5').update(d).digest('hex');
const libraryData = Buffer.from('library sound');
const libraryName = `${md5(libraryData)}.wav`;
const defaultData = Buffer.from('<svg/>'); // a starter project file, which the editor never uploads
const defaultName = `${md5(defaultData)}.svg`;
let app, base, teacher, ana, ben, cdnCalls = 0, cdnBody = Buffer.from('<html>blocked by filter</html>');

const client = () => {
    let cookie = '';
    return async (method, url, body, headers = {}) => {
        const raw = Buffer.isBuffer(body) || typeof body === 'string';
        const res = await fetch(base + url, {
            method, redirect: 'manual', body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
            headers: {Cookie: cookie, Origin: base, ...headers}
        });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        const buf = Buffer.from(await res.arrayBuffer());
        let data;
        try { data = JSON.parse(buf); } catch { /* not JSON */ }
        return {status: res.status, headers: res.headers, buf, data};
    };
};
const asset = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
const assetName = `${md5(asset)}.svg`;
const projectJson = (n = 0) => JSON.stringify({targets: [{
    name: 'Stage', n, costumes: [{assetId: md5(asset), dataFormat: 'svg', md5ext: assetName},
        {assetId: md5(defaultData), dataFormat: 'svg', md5ext: defaultName}],
    sounds: [{assetId: md5(libraryData), dataFormat: 'wav', md5ext: libraryName}]
}]});

before(async () => {
    const editorDir = path.join(tmp, 'editor');
    fs.mkdirSync(path.join(editorDir, 'libraries'), {recursive: true});
    fs.mkdirSync(path.join(editorDir, 'static'));
    fs.writeFileSync(path.join(editorDir, 'libraries/sounds.json'), JSON.stringify([{md5ext: libraryName}]));
    fs.mkdirSync(path.join(editorDir, 'defaults'));
    fs.writeFileSync(path.join(editorDir, 'defaults', defaultName), defaultData);
    app = createApp({
        dataDir: path.join(tmp, 'data'), editorDir, webDir: path.resolve(import.meta.dirname, '../web'),
        fetchImpl: async () => { cdnCalls++; return new Response(cdnBody); }
    });
    await new Promise(r => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}`;
    [teacher, ana, ben] = [client(), client(), client()];
});
after(() => {
    app.server.close();
    app.server.closeAllConnections();
    fs.rmSync(tmp, {recursive: true, force: true});
});

test('setup needs the code and works once', async () => {
    const body = {username: 'teach', password: 'a-long-password'};
    const code = app.setupCode();
    assert.equal((await teacher('POST', '/api/setup', {...body, code: 'nope'})).status, 403);
    assert.equal((await teacher('POST', '/api/setup', {...body, code})).status, 200);
    assert.equal((await client()('POST', '/api/setup', {...body, username: 'x2', code})).status, 403);
    assert.equal((await teacher('GET', '/api/me')).data.role, 'teacher');
});

test('teacher adds students, who can sign in', async () => {
    const made = await teacher('POST', '/api/teacher/students', {className: 'P1', students: 'ana\nben, benspass\n'});
    assert.equal(made.status, 200);
    assert.equal(made.data[1].password, 'benspass');
    assert.equal((await ana('POST', '/api/login', {username: 'ANA', password: made.data[0].password})).status, 200);
    assert.equal((await ben('POST', '/api/login', {username: 'ben', password: 'benspass'})).status, 200);
    const again = await teacher('POST', '/api/teacher/students', {className: 'P1', students: 'cat\nana'});
    assert.equal(again.status, 400);
    assert.equal((await teacher('GET', '/api/teacher/students')).data.length, 2, 'a bad list adds nobody');
    assert.ok(!JSON.stringify(app.db.prepare('SELECT * FROM users').all()).includes('benspass'));
});

test('students cannot use teacher tools, and strangers cannot use anything', async () => {
    assert.equal((await ana('GET', '/api/teacher/students')).status, 403);
    assert.equal((await ana('POST', '/api/teacher/students', {className: 'x', students: 'zed'})).status, 403);
    const stranger = client();
    for (const url of ['/api/projects', '/api/me', '/api/teacher/projects', `/assets/internalapi/asset/${libraryName}/get/`]) {
        assert.equal((await stranger('GET', url)).status, 401, url);
    }
    assert.equal((await stranger('GET', '/editor?id=1')).headers.get('location'), '/login?next=%2Feditor%3Fid%3D1');
});

test('saving, and keeping students out of each other\'s projects', async () => {
    assert.equal((await ana('POST', `/assets/${assetName}`, asset)).data.status, 'ok');
    assert.equal((await ana('POST', `/assets/${'0'.repeat(32)}.svg`, asset)).status, 400);
    const {id} = (await ana('POST', '/api/projects', projectJson())).data;
    assert.equal((await ana('PUT', `/api/projects/${id}/json`, projectJson(1))).status, 200);
    assert.equal(JSON.parse((await ana('GET', `/api/projects/${id}/json`)).buf).targets[0].n, 1);
    assert.equal((await ana('PUT', `/api/projects/${id}/json`, '{"targets":[]}')).status, 400);
    assert.equal((await ana('PUT', `/api/projects/${id}/json`, '<html>')).status, 400);
    assert.equal((await ana('PUT', `/api/projects/${id}/title`, {title: ' My  game '})).data.title, 'My game');
    for (const [m, u, b] of [['GET', ''], ['GET', '/json'], ['PUT', '/json', projectJson(9)], ['PUT', '/title', {title: 'x'}],
        ['GET', '/versions'], ['GET', '/download'], ['DELETE', '']]) {
        assert.equal((await ben(m, `/api/projects/${id}${u}`, b)).status, 404, `${m} ${u}`);
    }
    // A teacher can look but not overwrite
    assert.equal((await teacher('GET', `/api/projects/${id}/json`)).status, 200);
    assert.equal((await teacher('GET', `/api/projects/${id}`)).data.mine, false);
    assert.equal((await teacher('PUT', `/api/projects/${id}/json`, projectJson(9))).status, 404);
});

test('older versions can be restored, including the one replaced by restoring', async () => {
    const {id} = (await ana('GET', '/api/projects')).data[0];
    let versions = (await ana('GET', `/api/projects/${id}/versions`)).data;
    assert.equal(versions.length, 1);
    await ana('PUT', `/api/projects/${id}/json`, projectJson(2));
    assert.equal((await ana('GET', `/api/projects/${id}/versions`)).data.length, 1, 'at most one every 10 minutes');
    assert.equal((await ben('POST', `/api/projects/${id}/versions/${versions[0].id}/restore`)).status, 404);
    assert.equal((await ana('POST', `/api/projects/${id}/versions/${versions[0].id}/restore`)).status, 200);
    assert.equal((await ana('GET', `/api/projects/${id}/json`)).data.targets[0].n, 0);
    versions = (await ana('GET', `/api/projects/${id}/versions`)).data;
    await ana('POST', `/api/projects/${id}/versions/${versions[0].id}/restore`);
    assert.equal((await ana('GET', `/api/projects/${id}/json`)).data.targets[0].n, 2);
});

test('library files are checked, then fetched once', async () => {
    const url = `/assets/internalapi/asset/${libraryName}/get/`;
    assert.equal((await ana('GET', url)).status, 500, 'a filter page is not accepted');
    cdnBody = libraryData;
    cdnCalls = 0;
    const [a, b] = await Promise.all([ana('GET', url), ben('GET', url)]);
    assert.deepEqual([a.buf, b.buf], [libraryData, libraryData]);
    await ana('GET', url);
    assert.equal(cdnCalls, 1);
    assert.equal((await ana('GET', `/assets/internalapi/asset/${'a'.repeat(32)}.png/get/`)).status, 404);
    assert.equal(cdnCalls, 1, 'only library files are ever requested');
    assert.match((await ana('GET', `/assets/internalapi/asset/${assetName}/get/`)).headers.get('content-security-policy'), /sandbox/);
});

test('downloads are valid .sb3 files', async () => {
    const {id} = (await ana('GET', '/api/projects')).data[0];
    const res = await ana('GET', `/api/projects/${id}/download`);
    const dir = path.join(tmp, 'zip');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'p.sb3'), res.buf);
    execFileSync('unzip', ['-q', path.join(dir, 'p.sb3'), '-d', dir]);
    assert.deepEqual(fs.readFileSync(path.join(dir, assetName)), asset);
    assert.deepEqual(fs.readFileSync(path.join(dir, defaultName)), defaultData);
    assert.deepEqual(fs.readFileSync(path.join(dir, libraryName)), libraryData);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'project.json'))).targets.length, 1);
});

test('deleted projects disappear for students, and teachers can bring them back', async () => {
    const {id} = (await ana('GET', '/api/projects')).data[0];
    await ana('DELETE', `/api/projects/${id}`);
    assert.equal((await ana('GET', `/api/projects/${id}`)).status, 404);
    assert.equal((await ana('POST', `/api/projects/${id}/undelete`)).status, 403);
    assert.equal((await teacher('POST', `/api/projects/${id}/undelete`)).status, 200);
    assert.equal((await ana('GET', `/api/projects/${id}`)).status, 200);
});

test('requests from other sites are blocked', async () => {
    assert.equal((await ana('POST', '/api/logout', undefined, {Origin: 'https://evil.example'})).status, 403);
    assert.equal((await ana('GET', '/api/me')).status, 200);
});

test('files outside the site folders are not served', async () => {
    for (const url of ['/web/%2e%2e/package.json', '/web/..%2fserver%2fapp.mjs', '/static/%2e%2e/%2e%2e/data/class.db']) {
        const res = await ana('GET', url);
        assert.equal(res.status, 404, url);
    }
});

test('repeated wrong passwords are slowed down, and a reset clears that', async () => {
    const c = client();
    for (let i = 0; i < 10; i++) assert.equal((await c('POST', '/api/login', {username: 'ben', password: 'wrong'})).status, 401);
    assert.equal((await c('POST', '/api/login', {username: 'ben', password: 'benspass'})).status, 429);
    const s = (await teacher('GET', '/api/teacher/students')).data.find(x => x.username === 'ben');
    const [{password}] = (await teacher('POST', `/api/teacher/students/${s.id}/reset`)).data;
    assert.equal((await ben('GET', '/api/me')).status, 401, 'old sessions end');
    assert.equal((await ben('POST', '/api/login', {username: 'ben', password})).status, 200);
    await teacher('PATCH', `/api/teacher/students/${s.id}`, {disabled: true});
    assert.equal((await ben('GET', '/api/me')).status, 401);
    assert.equal((await ben('POST', '/api/login', {username: 'ben', password})).status, 401);
});

test('deleting a student removes their projects and unused uploads', async () => {
    const s = (await teacher('GET', '/api/teacher/students')).data.find(x => x.username === 'ana');
    const file = path.join(tmp, 'data/assets', assetName);
    assert.equal(app.assets.cleanUp(app.db, 0), 0, 'files in use are kept');
    assert.equal((await teacher('DELETE', `/api/teacher/students/${s.id}`)).status, 200);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM projects').get().n, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM versions').get().n, 0);
    assert.ok(fs.existsSync(file), 'recent uploads wait a day');
    assert.equal(app.assets.cleanUp(app.db, 0), 1);
    assert.ok(!fs.existsSync(file));
});

test('a backup made while the site runs can be opened as a site', async () => {
    const out = path.join(tmp, 'backups');
    const script = path.resolve(import.meta.dirname, '../deploy/backup.mjs');
    for (let i = 1; i < 16; i++) {
        fs.mkdirSync(out, {recursive: true});
        fs.writeFileSync(path.join(out, `class-editor-2000-01-${String(i).padStart(2, '0')}_000000.tar.gz`), '');
    }
    execFileSync(process.execPath, [script, path.join(tmp, 'data'), out]);
    const files = fs.readdirSync(out).sort();
    assert.equal(files.length, 14);
    const restored = path.join(tmp, 'restored');
    fs.mkdirSync(restored);
    execFileSync('tar', ['-xzf', path.join(out, files.at(-1)), '-C', restored]);
    const copy = createApp({dataDir: restored, editorDir: path.join(tmp, 'editor'), webDir: path.resolve(import.meta.dirname, '../web')});
    const count = db => ['users', 'projects', 'versions'].map(t => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
    assert.deepEqual(count(copy.db), count(app.db));
    assert.equal(copy.setupCode(), null);
    assert.deepEqual(fs.readdirSync(path.join(restored, 'assets')), fs.readdirSync(path.join(tmp, 'data/assets')));
    copy.server.emit('close');
});
