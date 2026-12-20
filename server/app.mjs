import http from 'node:http';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {openDb} from './db.mjs';
import {checkPassword, hashPassword, makeLimiter, makePassword, makeSessions} from './auth.mjs';
import {ASSET_TYPES, makeAssets} from './assets.mjs';
import {buildSb3} from './sb3.mjs';

const MB = 1024 * 1024;
const VERSION_EVERY_MS = 10 * 60 * 1000;
const VERSIONS_KEPT = 50;
const USERNAME = /^[A-Za-z0-9_.-]{2,30}$/;
const TYPES = {
    ...ASSET_TYPES, html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8', json: 'application/json', wasm: 'application/wasm'
};

class HttpError extends Error {
    constructor (status, message) {
        super(message);
        this.status = status;
    }
}
const need = (ok, status, message) => {
    if (!ok) throw new HttpError(status, message);
};
const escapeXml = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export const createApp = ({
    dataDir, editorDir, webDir, siteName = 'Block Workshop', sourceUrl = '', behindHttps = false, fetchImpl
}) => {
    const thumbs = path.join(dataDir, 'thumbnails');
    fs.mkdirSync(thumbs, {recursive: true, mode: 0o700});
    const db = openDb(path.join(dataDir, 'class.db'));
    const assets = makeAssets({dataDir, editorDir, fetchImpl});
    const sessions = makeSessions(db);
    const limiter = makeLimiter();
    const get = (sql, ...args) => db.prepare(sql).get(...args);
    const all = (sql, ...args) => db.prepare(sql).all(...args);
    const run = (sql, ...args) => db.prepare(sql).run(...args);
    const transaction = fn => {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = fn();
            db.exec('COMMIT');
            return result;
        } catch (e) {
            db.exec('ROLLBACK');
            throw e;
        }
    };

    const hasTeacher = () => Boolean(get("SELECT 1 FROM users WHERE role = 'teacher'"));
    let setupCode = hasTeacher() ? null : randomBytes(9).toString('base64url');

    const thumbFile = id => path.join(thumbs, `${id}.png`);
    const cookieFor = (token, maxAge) =>
        `class_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${behindHttps ? '; Secure' : ''}`;

    // ---- requests and responses ----
    const readBody = (req, limit) => new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', c => {
            size += c.length;
            if (size > limit) {
                reject(new HttpError(413, 'That file is too big.'));
                req.resume();
                chunks.length = 0;
            } else chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
    const readJson = async req => {
        let body;
        try {
            body = JSON.parse((await readBody(req, MB)).toString('utf8'));
        } catch (e) {
            if (e instanceof HttpError) throw e;
        }
        need(body && typeof body === 'object', 400, 'That request was not valid.');
        return body;
    };
    const send = (res, body, headers = {}) => {
        res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers});
        res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    };
    const redirect = (res, to) => {
        res.writeHead(302, {Location: to, 'Cache-Control': 'no-store'});
        res.end();
    };
    const sendFile = (req, res, file, headers = {}) => {
        let stat;
        try {
            stat = fs.statSync(file);
        } catch {
            throw new HttpError(404, 'Not found.');
        }
        need(stat.isFile(), 404, 'Not found.');
        const etag = `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
        const out = {
            'Content-Type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream',
            'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding', ...headers
        };
        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, out);
            return res.end();
        }
        let source = file;
        if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && fs.existsSync(`${file}.gz`)) {
            source = `${file}.gz`;
            out['Content-Encoding'] = 'gzip';
        }
        out['Content-Length'] = fs.statSync(source).size;
        res.writeHead(200, out);
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(source).on('error', () => res.destroy()).pipe(res);
    };
    const inside = (dir, rel) => {
        const file = path.resolve(dir, `.${path.sep}${rel}`);
        need(file.startsWith(dir + path.sep), 404, 'Not found.');
        return file;
    };
    const sendAsset = async (req, res, name) => {
        const file = await assets.find(name);
        need(file, 404, 'Not found.');
        // Uploaded SVGs can contain scripts, so never let one run as a page.
        sendFile(req, res, file, {
            'Cache-Control': 'private, max-age=31536000, immutable',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
        });
    };

    // ---- projects ----
    const project = (id, user, {write = false} = {}) => {
        const p = get(`SELECT p.*, u.username AS owner FROM projects p JOIN users u ON u.id = p.owner_id
            WHERE p.id = ?`, id);
        const mine = p?.owner_id === user.id;
        const allowed = p && (mine ? !p.deleted_at || user.role === 'teacher' : user.role === 'teacher' && !write);
        need(allowed, 404, "That project doesn't exist, or it isn't yours.");
        return p;
    };
    const readProjectJson = async req => {
        const text = (await readBody(req, 10 * MB)).toString('utf8');
        let data;
        try {
            data = JSON.parse(text);
        } catch { /* reported below */ }
        need(Array.isArray(data?.targets) && data.targets.length, 400, 'That is not a Scratch project.');
        return text;
    };
    const archive = p => {
        run('INSERT INTO versions (project_id, json, saved_at, archived_at) VALUES (?, ?, ?, ?)',
            p.id, p.json, p.updated_at, Date.now());
        run(`DELETE FROM versions WHERE project_id = ? AND id NOT IN
            (SELECT id FROM versions WHERE project_id = ? ORDER BY id DESC LIMIT ?)`, p.id, p.id, VERSIONS_KEPT);
    };
    const cleanTitle = t => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const PROJECT_FIELDS = `p.id, p.title, p.created_at AS createdAt, p.updated_at AS updatedAt, p.deleted_at AS deletedAt`;
    const withThumb = p => ({...p, hasThumbnail: fs.existsSync(thumbFile(p.id))});

    const newUser = (username, role, className, hash) =>
        run('INSERT INTO users (username, role, class_name, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
            username, role, className, hash, Date.now()).lastInsertRowid;
    const student = id => {
        const s = get("SELECT * FROM users WHERE id = ? AND role = 'student'", id);
        need(s, 404, "That student doesn't exist.");
        return s;
    };

    // ---- routes: [method, pattern, who can use it, handler] ----
    const ANYONE = 0, SIGNED_IN = 1, TEACHER = 2;
    const routes = [
        ['GET', /^\/api\/site$/, ANYONE, ({res}) => send(res, {siteName, sourceUrl})],
        ['POST', /^\/api\/setup$/, ANYONE, async ({req, res}) => {
            const {code, username, password} = await readJson(req);
            need(setupCode && code === setupCode, 403, 'That setup link is not valid. Use the newest one from the terminal.');
            need(USERNAME.test(username), 400, 'Usernames need 2-30 letters, numbers, dots, dashes or underscores.');
            need(String(password ?? '').length >= 10, 400, 'Use at least 10 characters for the teacher password.');
            const hash = await hashPassword(password);
            need(setupCode && !hasTeacher(), 403, 'A teacher account already exists.');
            const id = newUser(username, 'teacher', '', hash);
            setupCode = null;
            send(res, {ok: true}, {'Set-Cookie': cookieFor(sessions.create(id), 30 * 86400)});
        }],
        ['POST', /^\/api\/login$/, ANYONE, async ({req, res}) => {
            const body = await readJson(req);
            const username = String(body.username ?? '').trim();
            const key = username.toLowerCase().slice(0, 40);
            need(!limiter.blocked(key), 429, 'Too many tries. Wait 5 minutes, or ask your teacher to reset your password.');
            const u = get('SELECT * FROM users WHERE username = ? AND disabled = 0', username);
            if (!await checkPassword(String(body.password ?? '').slice(0, 200), u?.pass_hash)) {
                limiter.fail(key);
                throw new HttpError(401, "That username and password don't match.");
            }
            limiter.clear(key);
            send(res, {ok: true}, {'Set-Cookie': cookieFor(sessions.create(u.id), 30 * 86400)});
        }],
        ['POST', /^\/api\/logout$/, ANYONE, ({res, token}) => {
            sessions.end(token);
            send(res, {ok: true}, {'Set-Cookie': cookieFor('', 0)});
        }],
        ['GET', /^\/api\/me$/, SIGNED_IN, ({res, user}) =>
            send(res, {username: user.username, role: user.role, className: user.className, siteName})],

        ['GET', /^\/api\/projects$/, SIGNED_IN, ({res, user}) =>
            send(res, all(`SELECT ${PROJECT_FIELDS} FROM projects p WHERE owner_id = ? AND deleted_at IS NULL
                ORDER BY updated_at DESC`, user.id).map(withThumb))],
        ['POST', /^\/api\/projects$/, SIGNED_IN, async ({req, res, user}) => {
            const json = await readProjectJson(req);
            const {n} = get('SELECT COUNT(*) AS n FROM projects WHERE owner_id = ?', user.id);
            const title = `Untitled ${n + 1}`;
            const now = Date.now();
            const id = run('INSERT INTO projects (owner_id, title, json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
                user.id, title, json, now, now).lastInsertRowid;
            send(res, {id, title});
        }],
        ['GET', /^\/api\/projects\/(\d+)$/, SIGNED_IN, ({res, user, args}) => {
            const p = project(args[0], user);
            send(res, {id: p.id, title: p.title, owner: p.owner, mine: p.owner_id === user.id && !p.deleted_at});
        }],
        ['GET', /^\/api\/projects\/(\d+)\/json$/, SIGNED_IN, ({res, user, args}) => send(res, project(args[0], user).json)],
        ['PUT', /^\/api\/projects\/(\d+)\/json$/, SIGNED_IN, async ({req, res, user, args}) => {
            project(args[0], user, {write: true});
            const json = await readProjectJson(req);
            transaction(() => {
                const p = project(args[0], user, {write: true});
                need(!p.deleted_at, 404, 'That project was deleted.');
                const last = get('SELECT MAX(archived_at) AS t FROM versions WHERE project_id = ?', p.id).t ?? 0;
                if (p.json !== json && Date.now() - last > VERSION_EVERY_MS) archive(p);
                run('UPDATE projects SET json = ?, updated_at = ? WHERE id = ?', json, Date.now(), p.id);
            });
            send(res, {id: Number(args[0])});
        }],
        ['PUT', /^\/api\/projects\/(\d+)\/title$/, SIGNED_IN, async ({req, res, user, args}) => {
            const p = project(args[0], user, {write: true});
            const title = cleanTitle((await readJson(req)).title) || 'Untitled';
            run('UPDATE projects SET title = ? WHERE id = ?', title, p.id);
            send(res, {title});
        }],
        ['PUT', /^\/api\/projects\/(\d+)\/thumbnail$/, SIGNED_IN, async ({req, res, user, args}) => {
            const p = project(args[0], user, {write: true});
            const png = await readBody(req, 2 * MB);
            need(png.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n', 400, 'Thumbnails must be PNG images.');
            fs.writeFileSync(thumbFile(p.id), png);
            send(res, {ok: true});
        }],
        ['GET', /^\/api\/projects\/(\d+)\/thumbnail$/, SIGNED_IN, ({req, res, user, args}) =>
            sendFile(req, res, thumbFile(project(args[0], user).id), {'Cache-Control': 'private, no-cache'})],
        ['GET', /^\/api\/projects\/(\d+)\/download$/, SIGNED_IN, async ({res, user, args}) => {
            const p = project(args[0], user);
            const name = `${user.id === p.owner_id ? '' : `${p.owner} - `}${p.title}.sb3`.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
            send(res, await buildSb3(p.json, assets), {
                'Content-Type': 'application/x.scratch.sb3',
                'Content-Disposition': `attachment; filename="project-${p.id}.sb3"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()]/g, escape)}`
            });
        }],
        ['DELETE', /^\/api\/projects\/(\d+)$/, SIGNED_IN, ({res, user, args}) => {
            run('UPDATE projects SET deleted_at = ? WHERE id = ?', Date.now(), project(args[0], user, {write: true}).id);
            send(res, {ok: true});
        }],
        ['POST', /^\/api\/projects\/(\d+)\/undelete$/, TEACHER, ({res, user, args}) => {
            run('UPDATE projects SET deleted_at = NULL WHERE id = ?', project(args[0], user).id);
            send(res, {ok: true});
        }],
        ['GET', /^\/api\/projects\/(\d+)\/versions$/, SIGNED_IN, ({res, user, args}) =>
            send(res, all('SELECT id, saved_at AS savedAt FROM versions WHERE project_id = ? ORDER BY id DESC',
                project(args[0], user).id))],
        ['POST', /^\/api\/projects\/(\d+)\/versions\/(\d+)\/restore$/, SIGNED_IN, ({res, user, args}) => {
            transaction(() => {
                const p = project(args[0], user);
                const v = get('SELECT * FROM versions WHERE id = ? AND project_id = ?', args[1], p.id);
                need(v, 404, "That version doesn't exist.");
                archive(p);
                run('UPDATE projects SET json = ?, updated_at = ? WHERE id = ?', v.json, Date.now(), p.id);
            });
            send(res, {ok: true});
        }],

        // Addresses the Scratch editor expects for costumes and sounds
        ['GET', /^\/assets\/internalapi\/asset\/([0-9a-z.]+)\/get\/$/, SIGNED_IN, ({req, res, args}) => sendAsset(req, res, args[0])],
        ['POST', /^\/assets\/([0-9a-z.]+)$/, SIGNED_IN, async ({req, res, args}) => {
            need(assets.save(args[0], await readBody(req, 10 * MB)), 400, 'That costume or sound could not be saved.');
            send(res, {status: 'ok', 'content-name': args[0]});
        }],

        ['GET', /^\/api\/teacher\/students$/, TEACHER, ({res}) =>
            send(res, all(`SELECT u.id, u.username, u.class_name AS className, u.disabled,
                    (SELECT COUNT(*) FROM projects p WHERE p.owner_id = u.id AND p.deleted_at IS NULL) AS projects
                FROM users u WHERE role = 'student' ORDER BY class_name, username`))],
        ['POST', /^\/api\/teacher\/students$/, TEACHER, async ({req, res}) => {
            const body = await readJson(req);
            const className = cleanTitle(body.className);
            const rows = String(body.students ?? '').split('\n').map(l => l.trim()).filter(Boolean).map(line => {
                const [username, ...rest] = line.split(/[,\t]/);
                return {username: username.trim(), password: rest.join(',').trim() || makePassword()};
            });
            need(className, 400, 'Enter a class name or period.');
            need(rows.length && rows.length <= 200, 400, 'Enter between 1 and 200 usernames, one per line.');
            const seen = new Set();
            for (const {username, password} of rows) {
                need(USERNAME.test(username), 400,
                    `"${username}" can't be a username. Use 2-30 letters, numbers, dots, dashes or underscores.`);
                need(!seen.has(username.toLowerCase()), 400, `"${username}" is in the list twice.`);
                need(!get('SELECT 1 FROM users WHERE username = ?', username), 400, `"${username}" already has an account.`);
                need(password.length >= 6, 400, `The password for "${username}" needs at least 6 characters.`);
                seen.add(username.toLowerCase());
            }
            const hashes = await Promise.all(rows.map(r => hashPassword(r.password)));
            transaction(() => rows.forEach((r, i) => newUser(r.username, 'student', className, hashes[i])));
            send(res, rows.map(r => ({...r, className})));
        }],
        ['POST', /^\/api\/teacher\/students\/(\d+)\/reset$/, TEACHER, async ({res, args}) => {
            const s = student(args[0]);
            const password = makePassword();
            run('UPDATE users SET pass_hash = ? WHERE id = ?', await hashPassword(password), s.id);
            sessions.endAll(s.id);
            limiter.clear(s.username.toLowerCase());
            send(res, [{username: s.username, password, className: s.class_name}]);
        }],
        ['PATCH', /^\/api\/teacher\/students\/(\d+)$/, TEACHER, async ({req, res, args}) => {
            const s = student(args[0]);
            const body = await readJson(req);
            if ('className' in body) {
                need(cleanTitle(body.className), 400, 'Enter a class name or period.');
                run('UPDATE users SET class_name = ? WHERE id = ?', cleanTitle(body.className), s.id);
            }
            if ('disabled' in body) {
                run('UPDATE users SET disabled = ? WHERE id = ?', body.disabled ? 1 : 0, s.id);
                if (body.disabled) sessions.endAll(s.id);
            }
            send(res, {ok: true});
        }],
        ['DELETE', /^\/api\/teacher\/students\/(\d+)$/, TEACHER, ({res, args}) => {
            const s = student(args[0]);
            const ids = all('SELECT id FROM projects WHERE owner_id = ?', s.id);
            run('DELETE FROM users WHERE id = ?', s.id); // projects, versions and sessions go with it
            for (const {id} of ids) fs.rmSync(thumbFile(id), {force: true});
            assets.cleanUp(db);
            send(res, {ok: true});
        }],
        ['GET', /^\/api\/teacher\/projects$/, TEACHER, ({res, user}) =>
            send(res, all(`SELECT ${PROJECT_FIELDS}, u.username AS owner, u.class_name AS className, u.id = ? AS mine
                FROM projects p JOIN users u ON u.id = p.owner_id ORDER BY p.updated_at DESC`, user.id).map(withThumb))],

        // Pages
        ['GET', /^\/$/, ANYONE, ({req, res, user}) => {
            if (!user) return redirect(res, '/login');
            sendFile(req, res, path.join(webDir, user.role === 'teacher' ? 'teacher.html' : 'student.html'));
        }],
        ['GET', /^\/editor$/, ANYONE, ({req, res, user, url}) =>
            user ? sendFile(req, res, path.join(webDir, 'editor.html')) :
                redirect(res, `/login?next=${encodeURIComponent(url.pathname + url.search)}`)],
        ['GET', /^\/(login|setup|about)$/, ANYONE, ({req, res, args}) => sendFile(req, res, path.join(webDir, `${args[0]}.html`))],
        ['GET', /^\/web\/logo\.svg$/, ANYONE, ({res}) => {
            // The logo is inside the file because a logo shown as a picture can't load other files.
            const [first, ...rest] = siteName.toUpperCase().split(' ');
            const width = Math.round(40 + siteName.length * 11);
            const logo = fs.readFileSync(path.join(webDir, 'logo-small.png')).toString('base64');
            send(res, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 30" width="${width}" height="30"><clipPath id="r"><rect width="30" height="30" rx="5"/></clipPath><image href="data:image/png;base64,${logo}" width="30" height="30" clip-path="url(#r)"/><text x="39" y="22" font-family="system-ui,sans-serif" font-weight="800" font-size="18" letter-spacing="1" textLength="${width - 40}" lengthAdjust="spacingAndGlyphs"><tspan fill="#f76d01">${escapeXml(first)}</tspan>${rest.length ? `<tspan fill="#fff"> ${escapeXml(rest.join(' '))}</tspan>` : ''}</text></svg>`,
                {'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache'});
        }],
        ['GET', /^\/web\/(.+)$/, ANYONE, ({req, res, args}) => sendFile(req, res, inside(webDir, args[0]))],
        // The editor loads its own parts from these fixed addresses. Some of them are
        // read from sandboxed frames, which count as another site.
        ['GET', /^\/((?:scratch-gui-standalone|extension-worker)\.js|(?:chunks|static)\/.+|[0-9a-f]{32}\.hex)$/, ANYONE,
            ({req, res, args}) => sendFile(req, res, inside(editorDir, args[0]), {
                'Cache-Control': /\.[0-9a-f]{20}\.|\.hex$/.test(args[0]) ? 'public, max-age=31536000, immutable' : 'no-cache',
                'Access-Control-Allow-Origin': '*'
            })]
    ];

    const handle = async (req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'same-origin');
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        const url = new URL(req.url, 'http://x');
        let pathname;
        try {
            pathname = decodeURIComponent(url.pathname);
        } catch {
            throw new HttpError(400, 'That address is not valid.');
        }
        need(!pathname.includes('\0'), 400, 'That address is not valid.');
        const method = req.method === 'HEAD' ? 'GET' : req.method;
        // Stops other websites from sending changes using a student's sign-in.
        if (method !== 'GET') {
            const origin = req.headers.origin;
            need(origin && URL.canParse(origin) && new URL(origin).host === req.headers.host, 403, 'Request blocked.');
        }
        const token = /(?:^|;\s*)class_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
        for (const [m, pattern, access, handler] of routes) {
            const match = m === method && pattern.exec(pathname);
            if (!match) continue;
            const user = sessions.user(token);
            need(access === ANYONE || user, 401, 'Please sign in.');
            need(access !== TEACHER || user.role === 'teacher', 403, 'Only teachers can do that.');
            return handler({req, res, url, user, token, args: match.slice(1)});
        }
        throw new HttpError(404, 'Not found.');
    };

    const server = http.createServer((req, res) => {
        handle(req, res).catch(e => {
            const status = e.status ?? 500;
            if (status === 500) console.error(new Date().toISOString(), req.method, req.url.split('?')[0], e);
            if (res.headersSent) return res.destroy();
            res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
            res.end(JSON.stringify({error: status === 500 ? 'Something went wrong on the server.' : e.message}));
        });
    });
    const cleanUp = setInterval(() => assets.cleanUp(db), 24 * 60 * 60 * 1000);
    cleanUp.unref();
    assets.cleanUp(db);
    server.on('close', () => {
        clearInterval(cleanUp);
        db.close();
    });
    return {server, db, assets, setupCode: () => setupCode};
};
