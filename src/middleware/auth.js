import crypto from 'crypto';
import jwt from 'jsonwebtoken';

import { StartPool } from '../../database/database.js';

export const TOKEN_LIFETIME = '30d';

// A short fingerprint of the stored password hash. It goes into every token, so changing the
// password revokes all tokens issued before the change. Rotating JWT_SECRET revokes every token.
export const passwordVersion = passwordHash => crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 16);

const CACHE_MS = 60 * 1000;
const versionCache = new Map(); // UserId -> { pv, at }

async function currentPasswordVersion(UserId) {
    const cached = versionCache.get(UserId);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.pv;

    const pool = await StartPool();
    try {
        const result = await pool.query('SELECT password FROM users WHERE id = $1', [UserId]);
        const pv = result.rows.length ? passwordVersion(result.rows[0].password) : null;
        versionCache.set(UserId, { pv, at: Date.now() });
        return pv;
    } finally {
        pool.release();
    }
}

const unauthorized = (res, Error) => res.status(401).json({ Response: 0, Error });

const authenticate = async (req, res, next) => {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    if (!token) return unauthorized(res, 'No token provided');

    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        return unauthorized(res, 'Invalid token');
    }

    try {
        const pv = await currentPasswordVersion(decoded.UserId);
        if (!pv || decoded.pv !== pv) return unauthorized(res, 'Session expired');
    } catch (error) {
        return next(error);
    }

    req.body.UserId = decoded.UserId;
    next();
};

export default authenticate;
