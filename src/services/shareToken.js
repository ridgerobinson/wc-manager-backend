import crypto from 'crypto';

// Share links for the public season recap. The token names the season (and team level) and is
// signed, so nobody can change the id to read another season. Rotating RECAP_SECRET (or JWT_SECRET,
// if RECAP_SECRET isn't set) invalidates every link handed out so far.
const secret = () => process.env.RECAP_SECRET || process.env.JWT_SECRET;
const TEAM_LEVELS = [ '', 'First', 'Second' ];

const sign = payload => crypto.createHmac('sha256', `recap:${secret()}`).update(payload).digest('base64url').slice(0, 22);

export function createRecapToken({ SeasonId, TeamLevel = '' }) {
    const level = TEAM_LEVELS.includes(TeamLevel) ? TeamLevel : '';
    const payload = Buffer.from(JSON.stringify({ s: +SeasonId, t: level })).toString('base64url');
    return `${payload}.${sign(payload)}`;
}

// Returns { SeasonId, TeamLevel } or null when the token is malformed or tampered with
export function readRecapToken(token) {
    const [ payload, signature ] = String(token || '').split('.');
    if (!payload || !signature) return null;

    const expected = sign(payload);
    if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;

    try {
        const { s, t } = JSON.parse(Buffer.from(payload, 'base64url').toString());
        if (!Number.isInteger(s) || !TEAM_LEVELS.includes(t)) return null;
        return { SeasonId: s, TeamLevel: t };
    } catch {
        return null;
    }
}
