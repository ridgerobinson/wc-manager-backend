import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient } from '../../database/database.js';
import { handle } from '../services/http.js';
import { teamLevelClause } from '../services/teamLevelFilter.js';

async function getOverallStats_Query(client, { CompetitionIds, EndDate, EventIds, HideFriendlies, OpponentIds, SeasonIds, StartDate, TeamIds, TeamLevel }) {
    var sql_query = '';
    var values = [];

    sql_query = `
            SELECT
                ROW_NUMBER() OVER (ORDER BY GamesPlayed DESC) AS Id,
                GamesPlayed, Wins, Ties, Losses, ShootoutWins, ShootoutLosses, GoalsFor, GoalsAgainst, GoalDifference,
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
                    SUM(CASE WHEN pk_teamscore > pk_opponentscore THEN 1 ELSE 0 END) ShootoutWins,
                    SUM(CASE WHEN pk_teamscore < pk_opponentscore THEN 1 ELSE 0 END) ShootoutLosses,
                    SUM(teamscore) GoalsFor, SUM(opponentscore) GoalsAgainst, SUM(teamscore) - SUM(opponentscore) GoalDifference
                FROM matches M
                JOIN events E ON E.id = M.eventid
                JOIN match_types MT ON MT.id = M.matchtypeid
                WHERE TRUE AND COALESCE(M.matchresult, '') <> ''
        `;

    // Add Filtered Data
        if (!!HideFriendlies) {
            sql_query += ' AND MT.levelid <> 7'
        }

        if (!!StartDate && !!EndDate) {
            sql_query += ' AND CAST(M.matchdate AS DATE) BETWEEN CAST($' + (values.length + 1) + ' AS DATE) AND CAST($' + (values.length + 2) + ' AS DATE)';
            values.push(StartDate);
            values.push(EndDate);
        }

        if (CompetitionIds.length > 0) {
            sql_query += ' AND E.competitionid = ANY($' + (values.length + 1) + '::int[])';
            values.push(CompetitionIds);
        }

        if (EventIds.length > 0) {
            sql_query += ' AND E.id = ANY($' + (values.length + 1) + '::int[])';
            values.push(EventIds);
        }

        if (SeasonIds.length > 0) {
            sql_query += ' AND E.seasonid = ANY($' + (values.length + 1) + '::int[])';
            values.push(SeasonIds);
        }

        if (OpponentIds.length > 0) {
            sql_query += ' AND M.opponentid = ANY($' + (values.length + 1) + '::int[])';
            values.push(OpponentIds);
        }

        if (TeamIds.length > 0) {
            sql_query += ' AND E.teamid = ANY($' + (values.length + 1) + '::int[])';
            values.push(TeamIds);
        }

        sql_query += teamLevelClause(TeamLevel);

    // Close Subquery
        sql_query += `
                ) a;
            `;

    var result = await client.query(sql_query, values);

    var OverallStats = result.rows;

    return OverallStats;
}

async function getPlayerStats_Query(client, { CompetitionIds, EndDate, EventIds, HideFriendlies, OpponentIds, SeasonIds, StartDate, TeamIds, TeamLevel }) {
    var sql_query = '';
    var values = [];

    sql_query = `
            ;WITH Matches AS (
                SELECT M.id MatchId, M.track_starts TrackStarts
                FROM matches M
                JOIN events E ON E.id = M.eventid
                JOIN match_types MT ON MT.id = M.matchtypeid
                WHERE TRUE AND COALESCE(M.matchresult, '') <> ''
                    AND M.matchstatusid <> 4 -- forfeits: the result stands, but nobody played
        `;

    // Add Filtered Data
        if (!!StartDate && !!EndDate) {
            sql_query += ' AND CAST(M.matchdate AS DATE) BETWEEN CAST($' + (values.length + 1) + ' AS DATE) AND CAST($' + (values.length + 2) + ' AS DATE)';
            values.push(StartDate);
            values.push(EndDate);
        }

        if (!!HideFriendlies) {
            sql_query += ' AND MT.levelid <> 7'
        }

        if (CompetitionIds.length > 0) {
            sql_query += ' AND E.competitionid = ANY($' + (values.length + 1) + '::int[])';
            values.push(CompetitionIds);
        }

        if (EventIds.length > 0) {
            sql_query += ' AND E.id = ANY($' + (values.length + 1) + '::int[])';
            values.push(EventIds);
        }

        if (SeasonIds.length > 0) {
            sql_query += ' AND E.seasonid = ANY($' + (values.length + 1) + '::int[])';
            values.push(SeasonIds);
        }

        if (OpponentIds.length > 0) {
            sql_query += ' AND M.opponentid = ANY($' + (values.length + 1) + '::int[])';
            values.push(OpponentIds);
        }

        if (TeamIds.length > 0) {
            sql_query += ' AND E.teamid = ANY($' + (values.length + 1) + '::int[])';
            values.push(TeamIds);
        }

        sql_query += teamLevelClause(TeamLevel);

    // Close Subquery
        sql_query += `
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
                ORDER BY P.name ASC;
            `;

    var result = await client.query(sql_query, values);

    var PlayerStats = result.rows.map(({ id, gamesplayed, available, moms, captains, goals, assists, goalcontributions, goalcontributionspg, ...rest }) => ({ ...rest, gamesplayed: +gamesplayed, available: +available, moms: +moms, captains: +captains, goals: +goals, assists: +assists, goalcontributions: +goalcontributions, goalcontributionspg: goalcontributionspg === null ? 0 : +goalcontributionspg }))

    return PlayerStats;
}

async function getOverallStats(client, { CompetitionIds = '', EndDate = '', EventIds = '', HideFriendlies = 0, OpponentIds = '', SeasonIds = '', StartDate = '', TeamIds = '', TeamLevel = '' }) {
    const filters = { CompetitionIds, EndDate, EventIds, HideFriendlies, OpponentIds, SeasonIds, StartDate, TeamIds, TeamLevel };

    const OverallStats = await getOverallStats_Query(client, filters);
    const PlayerStats = await getPlayerStats_Query(client, filters);

    return { OverallStats, PlayerStats };
}

export var statsController = () => {
    let api = Router();

    api.post('/overallStats', authenticate, handle(req => withClient(client => getOverallStats(client, { ...req.body, HideFriendlies: +req.body.HideFriendlies }))));

    return api;
}
