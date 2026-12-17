import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { withRetry } from '../src/services/retry.js';
import { createRecapToken, readRecapToken } from '../src/services/shareToken.js';
import { nextStep, upcomingMilestones } from '../src/services/milestones.js';
import { completedMatchesScope } from '../src/services/matchScope.js';
import { teamLevelClause } from '../src/services/teamLevelFilter.js';
import { publicMessage, UserError } from '../src/services/http.js';
import { passwordVersion } from '../src/middleware/auth.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

describe('withRetry', () => {
    it('retries until it succeeds', async () => {
        let calls = 0;
        const result = await withRetry(async () => { calls++; if (calls < 3) throw new Error('flaky'); return 'ok'; }, { baseDelayMs: 1 });
        assert.equal(result, 'ok');
        assert.equal(calls, 3);
    });

    it('gives up after the last attempt and rethrows', async () => {
        let calls = 0;
        await assert.rejects(withRetry(async () => { calls++; throw new Error('down'); }, { attempts: 3, baseDelayMs: 1 }), /down/);
        assert.equal(calls, 3);
    });

    it('stops at once when shouldRetry says no', async () => {
        let calls = 0;
        await assert.rejects(withRetry(async () => { calls++; throw new Error('bad request'); }, { baseDelayMs: 1, shouldRetry: () => false }));
        assert.equal(calls, 1);
    });
});

describe('recap share tokens', () => {
    it('round-trips season and team level', () => {
        const token = createRecapToken({ SeasonId: 9, TeamLevel: 'First' });
        assert.deepEqual(readRecapToken(token), { SeasonId: 9, TeamLevel: 'First' });
    });

    it('rejects a token whose season was changed', () => {
        const token = createRecapToken({ SeasonId: 9 });
        const [ , signature ] = token.split('.');
        const forged = `${Buffer.from(JSON.stringify({ s: 8, t: '' })).toString('base64url')}.${signature}`;
        assert.equal(readRecapToken(forged), null);
    });

    it('rejects junk', () => {
        for (const junk of [ '', 'abc', 'a.b', null, undefined ]) assert.equal(readRecapToken(junk), null);
    });

    it('ignores unknown team levels', () => {
        assert.equal(readRecapToken(createRecapToken({ SeasonId: 1, TeamLevel: "x' OR 1=1" })).TeamLevel, '');
    });
});

describe('milestones', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    const recent = '2026-11-30T00:00:00Z';

    it('finds the next round number', () => {
        assert.equal(nextStep(24, [ 10, 25, 50 ]), 25);
        assert.equal(nextStep(25, [ 10, 25, 50 ]), 50);
        assert.equal(nextStep(60, [ 10, 25, 50 ]), null);
    });

    it('lists active players close to a milestone, closest (relative to the target) first', () => {
        const result = upcomingMilestones({
            now,
            players: [
                { playerid: 1, playername: 'TwoOfHundred', apps: 98, goals: 0, assists: 0, moms: 0, lastmatch: recent },
                { playerid: 2, playername: 'OneOfTwentyFive', apps: 10, goals: 24, assists: 0, moms: 0, lastmatch: recent },
                { playerid: 3, playername: 'Far', apps: 60, goals: 3, assists: 0, moms: 0, lastmatch: recent }
            ],
            club: { games: 10, wins: 10, goals: 10 }
        });
        assert.deepEqual(result.map(m => [ m.playername, m.stat, m.target ]), [ [ 'TwoOfHundred', 'apps', 100 ], [ 'OneOfTwentyFive', 'goals', 25 ] ]);
    });

    it('skips players who have not played for a year', () => {
        const result = upcomingMilestones({ now, players: [ { playerid: 1, playername: 'Retired', apps: 99, lastmatch: '2024-01-01T00:00:00Z' } ], club: {} });
        assert.equal(result.length, 0);
    });

    it('includes club milestones', () => {
        const result = upcomingMilestones({ now, players: [], club: { games: 397, wins: 10, goals: 10 } });
        assert.deepEqual(result.map(m => [ m.type, m.stat, m.target, m.remaining ]), [ [ 'club', 'games', 400, 3 ] ]);
    });
});

describe('completedMatchesScope', () => {
    it('parameterises ids and drops anything that is not an integer', () => {
        const { sql, values } = completedMatchesScope({ SeasonIds: [ 9, '8', 'DROP TABLE' ], TeamIds: [], HideFriendlies: 1, TeamLevel: 'First' });
        assert.deepEqual(values, [ [ 9, 8 ] ]);
        assert.match(sql, /E\.seasonid = ANY\(\$1::int\[\]\)/);
        assert.match(sql, /MT\.levelid <> 7/);
        assert.match(sql, /E\.isfirstteam = TRUE/);
        assert.doesNotMatch(sql, /DROP/);
    });

    it('continues numbering after values the caller already has', () => {
        const { sql, values } = completedMatchesScope({ CompetitionIds: [ 3 ] }, [ 'existing' ]);
        assert.match(sql, /\$2::int\[\]/);
        assert.equal(values.length, 2);
    });
});

describe('teamLevelClause', () => {
    it('only ever returns fixed SQL', () => {
        assert.equal(teamLevelClause('First'), ' AND E.isfirstteam = TRUE');
        assert.equal(teamLevelClause('Second'), ' AND E.isfirstteam = FALSE');
        assert.equal(teamLevelClause("'; DROP TABLE matches; --"), '');
    });
});

describe('error messages', () => {
    it('passes user errors through and hides everything else', () => {
        assert.equal(publicMessage(new UserError('Choose a season')), 'Choose a season');
        assert.equal(publicMessage(Object.assign(new Error('relation "matchez" does not exist'), { code: '42P01' })), 'Something went wrong. Try again.');
    });
});

describe('passwordVersion', () => {
    it('changes when the password hash changes', () => {
        assert.notEqual(passwordVersion('$2b$10$aaaa'), passwordVersion('$2b$10$bbbb'));
        assert.equal(passwordVersion('$2b$10$aaaa'), passwordVersion('$2b$10$aaaa'));
        assert.equal(passwordVersion('x').length, 16);
    });
});

import { normalizeVideoUrl, shootoutScores } from '../src/controllers/matches/writes.js';

describe('shootoutScores', () => {
    it('is empty when no shootout was entered', () => {
        assert.deepEqual(shootoutScores({ TeamScore: 2, OpponentScore: 1, PkTeamScore: '', PkOpponentScore: null }), [ null, null ]);
    });

    it('accepts a shootout after a tie', () => {
        assert.deepEqual(shootoutScores({ TeamScore: 2, OpponentScore: 2, PkTeamScore: '4', PkOpponentScore: 3 }), [ 4, 3 ]);
    });

    it('rejects a shootout after a decisive score, a level shootout, or half a score', () => {
        assert.throws(() => shootoutScores({ TeamScore: 3, OpponentScore: 2, PkTeamScore: 4, PkOpponentScore: 3 }), /tied score/);
        assert.throws(() => shootoutScores({ TeamScore: 1, OpponentScore: 1, PkTeamScore: 3, PkOpponentScore: 3 }), /can't end level/);
        assert.throws(() => shootoutScores({ TeamScore: 1, OpponentScore: 1, PkTeamScore: 3, PkOpponentScore: '' }), /both/);
    });
});

describe('normalizeVideoUrl', () => {
    it('keeps links from any video site', () => {
        assert.equal(normalizeVideoUrl('https://app.veo.co/matches/20261214-wc-vs-fc/'), 'https://app.veo.co/matches/20261214-wc-vs-fc/');
        assert.equal(normalizeVideoUrl(' https://www.hudl.com/video/3/123/abc '), 'https://www.hudl.com/video/3/123/abc');
        assert.equal(normalizeVideoUrl('https://youtu.be/dQw4w9WgXcQ?t=42'), 'https://youtu.be/dQw4w9WgXcQ?t=42');
    });

    it('adds https when the scheme is missing', () => {
        assert.equal(normalizeVideoUrl('youtube.com/watch?v=abc'), 'https://youtube.com/watch?v=abc');
    });

    it('rejects blanks and non-web links', () => {
        assert.throws(() => normalizeVideoUrl('  '), /Enter the video link/);
        assert.throws(() => normalizeVideoUrl('javascript:alert(1)'), /valid link/);
        assert.throws(() => normalizeVideoUrl('not a link'), /valid link/);
    });
});
