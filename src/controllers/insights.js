import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient } from '../../database/database.js';
import { APPEARANCE_CONDITION, completedMatchesScope } from '../services/matchScope.js';
import { handle, UserError } from '../services/http.js';
import { createRecapToken } from '../services/shareToken.js';
import { upcomingMilestones } from '../services/milestones.js';

const GOAL = 3;
const ASSIST = 5;

const filtersFrom = body => ({
    SeasonIds: body.SeasonIds,
    CompetitionIds: body.CompetitionIds,
    TeamIds: body.TeamIds,
    TeamLevel: body.TeamLevel,
    HideFriendlies: body.HideFriendlies
});

// Who sets up whom: players are nodes, an assist -> goal pairing is a link
async function getAssistNetwork(client, filters) {
    const scope = completedMatchesScope({ ...filters, ExcludeForfeits: true }, []);

    const result = await client.query(`
        WITH Scope AS (${scope.sql}),
        Goals AS (
            SELECT ME.id MatchEventId
            FROM match_events ME
            JOIN Scope S ON S.MatchId = ME.matchid
            WHERE ME.matcheventtypeid = ${GOAL}
        ),
        Involvements AS (
            SELECT MED.playerid PlayerId, MED.matcheventtypeid TypeId, MED.matcheventid MatchEventId
            FROM match_events_details MED
            JOIN Goals G ON G.MatchEventId = MED.matcheventid
            WHERE MED.playerid IS NOT NULL
        )
        SELECT
            (SELECT COALESCE(json_agg(n), '[]') FROM (
                SELECT P.id, P.name,
                    SUM(CASE WHEN I.TypeId = ${GOAL} THEN 1 ELSE 0 END)::int goals,
                    SUM(CASE WHEN I.TypeId = ${ASSIST} THEN 1 ELSE 0 END)::int assists
                FROM Involvements I JOIN players P ON P.id = I.PlayerId
                GROUP BY P.id, P.name
            ) n) nodes,
            (SELECT COALESCE(json_agg(l), '[]') FROM (
                SELECT A.PlayerId source, G.PlayerId target, COUNT(1)::int count
                FROM Involvements A
                JOIN Involvements G ON G.MatchEventId = A.MatchEventId AND G.TypeId = ${GOAL}
                WHERE A.TypeId = ${ASSIST} AND A.PlayerId <> G.PlayerId
                GROUP BY A.PlayerId, G.PlayerId
            ) l) links
    `, scope.values);

    return result.rows[0];
}

// Team results with each player on the pitch vs without them, over matches that have a roster
async function getPlayerImpact(client, filters, { MinApps = 10, MinWithout = 5 } = {}) {
    const scope = completedMatchesScope({ ...filters, ExcludeForfeits: true }, []);

    const result = await client.query(`
        WITH Scope AS (
            SELECT * FROM (${scope.sql}) s
            WHERE EXISTS (SELECT 1 FROM match_roster R WHERE R.matchid = s.MatchId)
        ),
        Totals AS (
            SELECT COUNT(1) Games,
                SUM(CASE WHEN TeamScore > OpponentScore THEN 1 ELSE 0 END) Wins,
                SUM(CASE WHEN TeamScore = OpponentScore THEN 1 ELSE 0 END) Ties,
                SUM(TeamScore - OpponentScore) GoalDiff
            FROM Scope
        ),
        WithPlayer AS (
            SELECT MR.playerid PlayerId, COUNT(1) Games,
                SUM(CASE WHEN S.TeamScore > S.OpponentScore THEN 1 ELSE 0 END) Wins,
                SUM(CASE WHEN S.TeamScore = S.OpponentScore THEN 1 ELSE 0 END) Ties,
                SUM(S.TeamScore - S.OpponentScore) GoalDiff
            FROM match_roster MR
            JOIN Scope S ON S.MatchId = MR.matchid
            WHERE ${APPEARANCE_CONDITION}
            GROUP BY MR.playerid
        )
        SELECT P.id PlayerId, P.name PlayerName,
            W.Games::int GamesWith, W.Wins::int WinsWith, W.Ties::int TiesWith, W.GoalDiff::int GoalDiffWith,
            (T.Games - W.Games)::int GamesWithout, (T.Wins - W.Wins)::int WinsWithout, (T.Ties - W.Ties)::int TiesWithout, (T.GoalDiff - W.GoalDiff)::int GoalDiffWithout
        FROM WithPlayer W
        CROSS JOIN Totals T
        JOIN players P ON P.id = W.PlayerId
        WHERE W.Games >= $${scope.values.length + 1} AND T.Games - W.Games >= $${scope.values.length + 2}
    `, [ ...scope.values, MinApps, MinWithout ]);

    const rate = (part, whole) => whole ? Math.round((part / whole) * 1000) / 10 : null;
    const perGame = (total, games) => games ? Math.round((total / games) * 100) / 100 : null;

    return result.rows.map(row => {
        const winPctWith = rate(row.winswith, row.gameswith);
        const winPctWithout = rate(row.winswithout, row.gameswithout);
        const gdPerGameWith = perGame(row.goaldiffwith, row.gameswith);
        const gdPerGameWithout = perGame(row.goaldiffwithout, row.gameswithout);

        return {
            playerid: row.playerid,
            playername: row.playername,
            gameswith: row.gameswith,
            gameswithout: row.gameswithout,
            winpctwith: winPctWith,
            winpctwithout: winPctWithout,
            winpctdiff: Math.round((winPctWith - winPctWithout) * 10) / 10,
            gdpgwith: gdPerGameWith,
            gdpgwithout: gdPerGameWithout,
            gdpgdiff: Math.round((gdPerGameWith - gdPerGameWithout) * 100) / 100
        };
    });
}

async function getSeasonTrend(client, filters) {
    const scope = completedMatchesScope({ ...filters, SeasonIds: [] }, []);

    const result = await client.query(`
        WITH Scope AS (${scope.sql})
        SELECT Se.id SeasonId, Se.name SeasonName,
            COUNT(1)::int Games,
            SUM(CASE WHEN TeamScore > OpponentScore THEN 1 ELSE 0 END)::int Wins,
            SUM(CASE WHEN TeamScore = OpponentScore THEN 1 ELSE 0 END)::int Ties,
            SUM(CASE WHEN TeamScore < OpponentScore THEN 1 ELSE 0 END)::int Losses,
            SUM(TeamScore)::int GoalsFor, SUM(OpponentScore)::int GoalsAgainst,
            MIN(MatchDate) FirstMatch, MAX(MatchDate) LastMatch,
            -- A season with matches still to play (scheduled or postponed) is in progress
            EXISTS (
                SELECT 1 FROM events E JOIN matches M ON M.eventid = E.id
                WHERE E.seasonid = Se.id AND M.matchstatusid IN (1, 5) AND M.matchdate > NOW()
            ) InProgress
        FROM Scope S
        JOIN seasons Se ON Se.id = S.SeasonId
        GROUP BY Se.id, Se.name
        ORDER BY MIN(MatchDate)
    `, scope.values);

    return result.rows;
}

async function getMilestones(client) {
    const result = await client.query(`
        WITH Scope AS (${completedMatchesScope({ ExcludeForfeits: true }, []).sql}),
        Apps AS (
            SELECT MR.playerid PlayerId,
                SUM(CASE WHEN ${APPEARANCE_CONDITION} THEN 1 ELSE 0 END)::int Apps,
                SUM(CASE WHEN MR.mom = 1 THEN 1 ELSE 0 END)::int MOMs,
                MAX(S.MatchDate) LastMatch
            FROM match_roster MR
            JOIN Scope S ON S.MatchId = MR.matchid
            GROUP BY MR.playerid
        ),
        Involvements AS (
            SELECT MED.playerid PlayerId,
                SUM(CASE WHEN MED.matcheventtypeid = ${GOAL} THEN 1 ELSE 0 END)::int Goals,
                SUM(CASE WHEN MED.matcheventtypeid = ${ASSIST} THEN 1 ELSE 0 END)::int Assists
            FROM match_events_details MED
            JOIN match_events ME ON ME.id = MED.matcheventid
            JOIN Scope S ON S.MatchId = ME.matchid
            GROUP BY MED.playerid
        )
        SELECT P.id PlayerId, P.name PlayerName, A.Apps, A.MOMs, A.LastMatch,
            COALESCE(I.Goals, 0)::int Goals, COALESCE(I.Assists, 0)::int Assists
        FROM Apps A
        JOIN players P ON P.id = A.PlayerId
        LEFT JOIN Involvements I ON I.PlayerId = A.PlayerId
    `);

    const club = await client.query(`
        WITH Scope AS (${completedMatchesScope({}, []).sql})
        SELECT COUNT(1)::int Games,
            SUM(CASE WHEN TeamScore > OpponentScore THEN 1 ELSE 0 END)::int Wins,
            SUM(TeamScore)::int Goals
        FROM Scope
    `);

    return upcomingMilestones({ players: result.rows, club: club.rows[0], now: new Date() });
}

// Things that make the stats wrong or incomplete, each with the matches or players to fix
async function getDataHealth(client) {
    const matchColumns = `
        M.id MatchId, M.matchdate MatchDate, Opp.name OpponentName, CONCAT(C.name, ' - ', T.name, ' - ', Se.name) EventName,
        M.teamscore TeamScore, M.opponentscore OpponentScore
    `;
    const matchJoins = `
        JOIN events E ON E.id = M.eventid
        JOIN competitions C ON C.id = E.competitionid
        JOIN teams T ON T.id = E.teamid
        JOIN seasons Se ON Se.id = E.seasonid
        JOIN teams Opp ON Opp.id = M.opponentid
    `;

    const queries = {
        MissingScorers: `
            SELECT ${matchColumns}, COUNT(ME.id)::int GoalsLogged,
                -- A knockout won by one with exactly one goal unaccounted for: probably a shootout entered as a goal
                (MT.knockoutroundid <> 0 AND M.teamscore - M.opponentscore = 1 AND COUNT(ME.id) = M.teamscore - 1) PossibleShootout
            FROM matches M ${matchJoins}
            JOIN match_types MT ON MT.id = M.matchtypeid
            LEFT JOIN match_events ME ON ME.matchid = M.id AND ME.matcheventtypeid = ${GOAL}
            WHERE M.matchstatusid = 2 AND COALESCE(M.matchresult, '') <> ''
            GROUP BY M.id, Opp.name, C.name, T.name, Se.name, MT.knockoutroundid
            HAVING COUNT(ME.id) <> M.teamscore
            ORDER BY M.matchdate DESC`,
        MissingRoster: `
            SELECT ${matchColumns}
            FROM matches M ${matchJoins}
            WHERE M.matchstatusid = 2 AND NOT EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id)
            ORDER BY M.matchdate DESC`,
        MissingStarters: `
            SELECT ${matchColumns}
            FROM matches M ${matchJoins}
            WHERE M.matchstatusid = 2 AND M.track_starts = 1
                AND EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id)
                AND NOT EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id AND MR.start = 1)
            ORDER BY M.matchdate DESC`,
        MissingResult: `
            SELECT ${matchColumns}
            FROM matches M ${matchJoins}
            WHERE M.matchdate < NOW() - INTERVAL '3 hours' AND M.matchstatusid IN (1, 2) AND COALESCE(M.matchresult, '') = ''
            ORDER BY M.matchdate DESC`,
        MissingMOM: `
            SELECT ${matchColumns}
            FROM matches M ${matchJoins}
            WHERE M.matchstatusid = 2
                AND EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id)
                AND NOT EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id AND MR.mom = 1)
            ORDER BY M.matchdate DESC`,
        // Played matches with no video link that nobody has marked as "no video recorded"
        MissingVideo: `
            SELECT ${matchColumns}
            FROM matches M ${matchJoins}
            WHERE M.matchstatusid = 2 AND M.matchdate < NOW() AND NOT M.novideo
                AND NOT EXISTS (SELECT 1 FROM match_videos MV WHERE MV.matchid = M.id)
            ORDER BY M.matchdate DESC`,
        MissingPosition: `
            SELECT P.id PlayerId, P.name PlayerName,
                COUNT(*) FILTER (WHERE COALESCE(M.track_starts, 0) = 0 OR MR.start = 1 OR MR.sub = 1)::int Apps,
                COUNT(*)::int Available, MAX(M.matchdate) LastMatch
            FROM players P
            JOIN match_roster MR ON MR.playerid = P.id
            JOIN matches M ON M.id = MR.matchid AND COALESCE(M.matchresult, '') <> '' AND M.matchstatusid <> 4
            WHERE COALESCE(P.position, '') = ''
            GROUP BY P.id, P.name
            ORDER BY Apps DESC, Available DESC, P.name`
    };

    const DataHealth = {};
    for (const [ key, sql ] of Object.entries(queries)) {
        DataHealth[key] = (await client.query(sql)).rows;
    }

    return DataHealth;
}

export var insightsController = () => {
    let api = Router();

    api.post('/assistNetwork', authenticate, handle(req => withClient(async client => ({ AssistNetwork: await getAssistNetwork(client, filtersFrom(req.body)) }))));

    api.post('/playerImpact', authenticate, handle(req => withClient(async client => ({
        PlayerImpact: await getPlayerImpact(client, filtersFrom(req.body), { MinApps: +req.body.MinApps || 10, MinWithout: +req.body.MinWithout || 5 })
    }))));

    api.post('/seasonTrend', authenticate, handle(req => withClient(async client => ({ SeasonTrend: await getSeasonTrend(client, filtersFrom(req.body)) }))));

    api.post('/milestones', authenticate, handle(() => withClient(async client => ({ Milestones: await getMilestones(client) }))));

    api.post('/dataHealth', authenticate, handle(() => withClient(async client => ({ DataHealth: await getDataHealth(client) }))));

    api.post('/recapLink', authenticate, handle(async req => {
        const SeasonId = +req.body.SeasonId;
        if (!SeasonId) throw new UserError('Choose a season');

        return { Token: createRecapToken({ SeasonId, TeamLevel: req.body.TeamLevel }) };
    }));

    return api;
}
