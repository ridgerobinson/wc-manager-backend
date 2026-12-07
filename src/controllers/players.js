import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

const POSITIONS = [ 'GK', 'CB', 'FB', 'CM', 'FWD' ];

// Columns the players list can be sorted by, and the SQL for each. Name breaks ties so pages stay stable.
const PLAYER_SORTS = {
    playername: 'P.name',
    playerposition: 'P.position',
    apps: 'COALESCE(S.Apps, 0) {dir}, COALESCE(S.Available, 0)',
    available: 'COALESCE(S.Available, 0)',
    lastmatch: 'S.LastMatch'
};

// Position: '' for everyone, 'None' for players without one, or one of POSITIONS.
// Apps and Available count completed matches (forfeits excluded), the same way as the stats pages.
async function getPlayers(client, { GetAll = 0, SearchName = '', Position = '', SortField = 'playername', SortDirection = 'asc', PageNo = 1, PageSize = 10 }) {
    const where = [];
    const values = [];

    if (SearchName !== '') {
        values.push(`%${SearchName}%`);
        where.push(`LOWER(P.name) LIKE LOWER($${values.length})`);
    }

    if (Position === 'None') where.push('P.position IS NULL');
    else if (POSITIONS.includes(Position)) {
        values.push(Position);
        where.push(`P.position = $${values.length}`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sortSql = PLAYER_SORTS[SortField] || PLAYER_SORTS.playername;
    const direction = String(SortDirection).toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const baseQuery = `
        WITH S AS (
            SELECT MR.playerid,
                COUNT(*) FILTER (WHERE COALESCE(M.track_starts, 0) = 0 OR MR.start = 1 OR MR.sub = 1)::int Apps,
                COUNT(*)::int Available,
                MAX(M.matchdate) LastMatch
            FROM match_roster MR
            JOIN matches M ON M.id = MR.matchid
            WHERE COALESCE(M.matchresult, '') <> '' AND M.matchstatusid <> 4
            GROUP BY MR.playerid
        )
        SELECT P.id PlayerId, P.name PlayerName, P.email PlayerEmail, P.phone PlayerPhone, P.position PlayerPosition,
            COALESCE(S.Apps, 0) Apps, COALESCE(S.Available, 0) Available, S.LastMatch
        FROM players P
        LEFT JOIN S ON S.playerid = P.id
        ${whereSql}
        ORDER BY ${sortSql.replace('{dir}', direction)} ${direction} NULLS LAST, P.name ASC, P.id ASC`;
    const countQuery = `SELECT COUNT(*) FROM players P ${whereSql}`;

    const { rows: Players, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values: [ ...values ], countValues: [ ...values ], GetAll, PageNo, PageSize });

    return { Players, IsMoreResults, TotalRecords };
}

async function getPlayerDetail(client, { PlayerId = 0 }) {
    const values = [ PlayerId ];

    const PlayerDetails = (await client.query(`SELECT id PlayerId, name PlayerName, email PlayerEmail, phone PlayerPhone, position Position FROM players WHERE id = $1`, values)).rows[0];

    const MatchStats = (await client.query(`
            ;WITH PlayerMatchStats AS (
                SELECT ME.matchid, SUM(CASE WHEN MED.matcheventtypeid = 3 THEN 1 ELSE 0 END) Goals, SUM(CASE WHEN MED.matcheventtypeid = 5 THEN 1 ELSE 0 END) Assists
                FROM match_events ME
                JOIN match_events_details MED ON MED.matcheventid = ME.id
                WHERE MED.playerid = $1
                GROUP BY ME.matchid
            )
            SELECT
                M.id MatchId, E.id EventId, CONCAT(C.name, ' - ', T.name, ' - ', S.name) EventName, E.color EventColor,
                M.matchdate MatchDate, M.matchdate + INTERVAL '2 hours' MatchEnd, M.track_starts TrackStarts, TO_CHAR(M.matchdate, 'YYYY-MM-DD HH:MI AM') MatchDate_Formatted,
                M.opponentid OpponentId, Opponents.name OpponentName,
                CASE WHEN homeaway = 'Home' THEN 1 WHEN homeaway = 'Away' THEN 2 WHEN homeaway = 'Neutral' THEN 3 ELSE 0 END HomeAwayId, homeaway HomeAwayName,
                L.id LocationId, L.name LocationName,
                MT.id MatchTypeId, CASE WHEN MT.knockoutroundid = 0 THEN Lvl.name ELSE CONCAT(Lvl.name, ' - ', KR.name) END MatchTypeName,
                MS.id MatchStatusId, MS.name MatchStatusName,
                TeamScore, OpponentScore, CONCAT(M.teamscore, ' - ', M.opponentscore, CASE WHEN M.pk_teamscore IS NOT NULL THEN CONCAT(' (', M.pk_teamscore, '-', M.pk_opponentscore, ' pens)') ELSE '' END) Score, M.pk_teamscore PkTeamScore, M.pk_opponentscore PkOpponentScore, CASE WHEN M.pk_teamscore > M.pk_opponentscore THEN 'WIN' WHEN M.pk_teamscore < M.pk_opponentscore THEN 'LOSS' ELSE NULL END ShootoutResult, M.matchresult MatchResult,
                CASE WHEN M.matchstatusid = 4 THEN TRUE ELSE EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id) END AS HasRoster,
                CASE WHEN (COALESCE(M.matchresult, '') <> '') THEN CASE WHEN (M.teamscore <> 0 AND M.matchstatusid = 2) THEN EXISTS (SELECT 1 FROM match_events ME WHERE ME.matchid = M.id) ELSE TRUE END ELSE FALSE END AS HasStats,
                COALESCE(PMS.Goals, 0) Goals, COALESCE(PMS.Assists, 0) Assists,
                CASE WHEN M.track_starts = 1 THEN CASE WHEN MR.start = 1 THEN 1 ELSE 0 END ELSE NULL END Starter, CASE WHEN M.track_starts = 1 THEN CASE WHEN MR.sub = 1 THEN 1 ELSE 0 END ELSE NULL END Sub, MR.captain Captain, MR.mom MOM
            FROM matches M
            JOIN events E ON E.id = M.eventid
            JOIN competitions C ON C.id = E.competitionid
            JOIN teams T ON T.id = E.teamid
            JOIN seasons S ON S.id = E.seasonid
            JOIN teams Opponents ON Opponents.id = M.opponentid
            JOIN locations L ON L.id = M.locationid
            JOIN match_types MT ON MT.id = M.matchtypeid
            JOIN levels Lvl ON Lvl.id = MT.levelid
            LEFT JOIN knockout_rounds KR ON KR.id = MT.knockoutroundid AND MT.knockoutroundid <> 0
            JOIN match_status MS ON MS.id = M.matchstatusid
            JOIN match_roster MR ON MR.matchid = M.id
            LEFT JOIN PlayerMatchStats PMS ON PMS.matchid = M.id
            WHERE MR.playerid = $1 AND M.matchstatusid <> 4 -- forfeits aren't matches anyone played
            ORDER BY M.matchdate ASC;
        `, values)).rows;

    const overallResult = await client.query(`
            ;WITH Matches AS (
                SELECT M.id MatchId, M.track_starts TrackStarts
                FROM matches M
                JOIN events E ON E.id = M.eventid
                JOIN match_types MT ON MT.id = M.matchtypeid
                WHERE TRUE AND COALESCE(M.matchresult, '') <> '' AND M.matchstatusid <> 4
        ` + `
                ),
                MOMCaptains AS (
                    SELECT MR.playerid PlayerId,
                        -- Apps: started or came on. Matches that didn't track starts count every rostered player as an appearance.
                        SUM(CASE WHEN M.TrackStarts = 0 OR MR.start = 1 OR MR.sub = 1 THEN 1 ELSE 0 END) GamesPlayed,
                        -- Available: named in the squad, used or not
                        COUNT(1) Available,
                        SUM(CASE WHEN MR.mom = 1 THEN 1 ELSE 0 END) MOMs, SUM(CASE WHEN MR.captain = 1 THEN 1 ELSE 0 END) Captains
                    FROM match_roster MR
                    JOIN Matches M ON M.MatchId = MR.matchid
                    GROUP BY MR.playerid
                ),
                PlayerStats AS (
                    SELECT MED.playerid PlayerId, SUM(CASE WHEN MED.matcheventtypeid = 3 THEN 1 ELSE 0 END) Goals, SUM(CASE WHEN MED.matcheventtypeid = 5 THEN 1 ELSE 0 END) Assists
                    FROM match_events_details MED
                    JOIN match_events ME ON ME.id = MED.matcheventid
                    JOIN Matches M ON M.MatchId = ME.matchid
                    GROUP BY MED.playerid
                )
                SELECT P.id PlayerId, P.name PlayerName, MC.GamesPlayed, MC.Available, MC.MOMs, MC.Captains, COALESCE(PS.Goals, 0) Goals, COALESCE(PS.Assists, 0) Assists, COALESCE(PS.Goals + PS.Assists, 0) GoalContributions, ROUND((COALESCE(PS.Goals + PS.Assists, 0)::DECIMAL / NULLIF(MC.GamesPlayed, 0)::DECIMAL), 2) GoalContributionsPG
                FROM players P
                JOIN MOMCaptains MC ON MC.PlayerId = P.id
                LEFT JOIN PlayerStats PS ON PS.PlayerId = P.id
                WHERE P.id = $1
                ORDER BY P.name ASC;
            `, values);
    const OverallStats = overallResult.rows.map(({ id, gamesplayed, available, moms, captains, goals, assists, goalcontributions, goalcontributionspg, ...rest }) => ({ ...rest, gamesplayed: +gamesplayed, available: +available, moms: +moms, captains: +captains, goals: +goals, assists: +assists, goalcontributions: +goalcontributions, goalcontributionspg: goalcontributionspg === null ? 0 : +goalcontributionspg }));

    const TeamStats = (await client.query(`
            SELECT
                ROW_NUMBER() OVER (ORDER BY GamesPlayed DESC) AS Id,
                GamesPlayed, Wins, Ties, Losses, GoalsFor, GoalsAgainst, GoalDifference,
                ROUND((Wins::DECIMAL / GamesPlayed::DECIMAL) * 100, 2) WinningPercentage,
                ROUND((GoalsFor::DECIMAL / GamesPlayed::DECIMAL), 2) GoalsForPG,
                ROUND((GoalsAgainst::DECIMAL / GamesPlayed::DECIMAL), 2) GoalsAgainstPG,
                ROUND((GoalDifference::DECIMAL / GamesPlayed::DECIMAL), 2) GoalDifferencePG
            FROM (
                SELECT
                    COUNT(1) GamesPlayed,
                    SUM(CASE WHEN teamscore > opponentscore THEN 1 ELSE 0 END) Wins,
                    SUM(CASE WHEN teamscore = opponentscore THEN 1 ELSE 0 END) Ties,
                    SUM(CASE WHEN teamscore < opponentscore THEN 1 ELSE 0 END) Losses,
                    SUM(teamscore) GoalsFor, SUM(opponentscore) GoalsAgainst, SUM(teamscore) - SUM(opponentscore) GoalDifference
                FROM matches M
                JOIN events E ON E.id = M.eventid
                JOIN match_types MT ON MT.id = M.matchtypeid
                JOIN match_roster MR ON MR.matchid = M.id AND MR.playerid = $1
                WHERE TRUE AND COALESCE(M.matchresult, '') <> '' AND MT.levelid <> 7 AND M.matchstatusid <> 4
        ` + `
                ) a;
            `, values)).rows;

    return { MatchStats, OverallStats, PlayerDetails, TeamStats };
}

async function insertEditPlayer(client, { PlayerEmail, PlayerId, PlayerName, PlayerPhone, PlayerPosition, SkipCheck = 0 }) {
    // Duplicate-name check: warn when another player already has exactly this name (ignoring case and
    // surrounding spaces). The caller confirms and resends with SkipCheck to save anyway. An edit never
    // matches the player being edited.
    if (!SkipCheck) {
        const { rows } = await client.query(
            'SELECT 1 FROM players WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) AND id <> $2 LIMIT 1',
            [ String(PlayerName ?? ''), +PlayerId || 0 ]
        );
        if (rows.length) return { MatchingPlayer: 1 };
    }

    PlayerPosition = PlayerPosition || null;

    const Player = await upsert(client, {
        id: PlayerId,
        update: [ 'UPDATE players SET email = $1, name = $2, phone = $3, updated_at = $4, position = $5 WHERE id = $6 RETURNING *', [ PlayerEmail, PlayerName, PlayerPhone, new Date(), PlayerPosition, PlayerId ] ],
        insert: [ 'INSERT INTO players (email, name, phone, position) VALUES ($1, $2, $3, $4) RETURNING *', [ PlayerEmail, PlayerName, PlayerPhone, PlayerPosition ] ]
    }, 'Error inserting / editing player');

    return { MatchingPlayer: 0, Player };
}

export var playersController = () => {
    let api = Router();

    api.post('/deletePlayer', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM players WHERE id = $1', [ req.body.PlayerId ], 'Error deleting player');
    })));

    api.post('/insertEditPlayer', authenticate, handle(req => withTransaction(client => insertEditPlayer(client, req.body))));

    api.post('/player', authenticate, handle(req => withClient(client => getPlayerDetail(client, req.body))));

    api.post('/players', authenticate, handle(req => withClient(client => getPlayers(client, req.body))));

    return api;
}
