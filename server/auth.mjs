import {createHash, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const scrypt = promisify(scryptCb);

export const hashPassword = async password => {
    const salt = randomBytes(16);
    return `${salt.toString('base64')}:${(await scrypt(password, salt, 32)).toString('base64')}`;
};

// Checked when the username doesn't exist, so both cases take the same time.
const dummyHash = await hashPassword(randomBytes(16).toString('hex'));

export const checkPassword = async (password, stored) => {
    const [salt, hash] = (stored ?? dummyHash).split(':').map(s => Buffer.from(s, 'base64'));
    const ok = timingSafeEqual(await scrypt(password, salt, 32), hash);
    return ok && Boolean(stored);
};

const WORDS = `apple beach bird boat book bread brick bridge brush cabin camel candle canyon carrot castle
cedar chalk cherry circle cloud clover comet copper coral cotton cricket crown daisy desert dolphin dragon drum
eagle ember falcon feather fern forest fossil garden ginger glacier grape harbor hazel honey island jacket jungle
kettle kite ladder lantern lemon lilac lizard magnet maple marble meadow melon mitten moon muffin nickel ocean
olive onion orbit otter paddle panda paper peach pebble pencil pepper piano pickle pilot pine planet plum pocket
pony prairie pumpkin puzzle quartz rabbit radio rain river robin rocket saddle salmon sandal shadow shell silver
spider spoon spruce squash stone sugar summit sunset table tiger timber toast tomato tulip tunnel turtle valley
velvet violin wagon walnut whale willow window winter yellow zebra`.split(/\s+/);
const word = () => WORDS[randomInt(WORDS.length)];
export const makePassword = () => `${word()}-${word()}-${randomInt(100, 1000)}`;

const sha = s => createHash('sha256').update(s).digest('hex');
const SESSION_MS = 12 * 60 * 60 * 1000;

export const makeSessions = db => ({
    create (userId) {
        const token = randomBytes(32).toString('base64url');
        db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + SESSION_MS);
        return token;
    },
    // Returns the signed-in user. Being active keeps the session alive.
    user (token) {
        if (!token) return null;
        const row = db.prepare(`SELECT u.id, u.username, u.role, u.class_name AS className, s.expires_at AS expiresAt
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`).get(sha(token), Date.now());
        if (!row) return null;
        if (row.expiresAt < Date.now() + SESSION_MS - 10 * 60 * 1000) {
            db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + SESSION_MS, sha(token));
        }
        return row;
    },
    end: token => token && db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)),
    endAll: userId => db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
});

// Slows down password guessing. Counted per username, because a whole class
// usually shares one internet address.
export const makeLimiter = (max = 10, windowMs = 5 * 60 * 1000) => {
    const fails = new Map();
    const recent = key => (fails.get(key) ?? []).filter(t => t > Date.now() - windowMs);
    return {
        blocked: key => recent(key).length >= max,
        fail (key) {
            if (fails.size > 5000) fails.clear();
            fails.set(key, [...recent(key), Date.now()]);
        },
        clear: key => fails.delete(key)
    };
};
