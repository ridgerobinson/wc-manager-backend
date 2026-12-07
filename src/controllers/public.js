import { Router } from 'express';

import { withClient } from '../../database/database.js';
import { APPEARANCE_CONDITION, completedMatchesScope } from '../services/matchScope.js';
import { handle, UserError } from '../services/http.js';
import { readRecapToken } from '../services/shareToken.js';

// Read-only season recap for anyone with a share link. Returns names and football stats only:
// no emails, phone numbers or ids beyond what the page needs.
async function getSeasonRecap(client, { SeasonId, TeamLevel }) {
    const season = await client.query('SELECT name FROM seasons WHERE id = $1', [ SeasonId ]);
    if (!season.rows.length) throw new UserError('This recap link is no longer valid');

    const scope = completedMatchesScope({ SeasonIds: [ SeasonId ], TeamLevel }, []);
    const playedScope = completedMatchesScope({ SeasonIds: [ SeasonId ], TeamLevel, ExcludeForfeits: true }, []);

    const Results = (await client.query(`
        WITH Scope AS (${scope.sql})
        SELECT M.matchdate MatchDate, C.name CompetitionName, COALESCE(T.nickname, T.name) TeamName, Opp.name OpponentName,
            M.homeaway HomeAway, M.teamscore TeamScore, M.opponentscore OpponentScore, M.matchresult MatchResult,
            M.pk_teamscore PkTeamScore, M.pk_opponentscore PkOpponentScore, M.matchstatusid = 4 IsForfeit
        FROM Scope S
        JOIN matches M ON M.id = S.MatchId
        JOIN events E ON E.id = M.eventid
        JOIN competitions C ON C.id = E.competitionid
        JOIN teams T ON T.id = E.teamid
        JOIN teams Opp ON Opp.id = M.opponentid
        ORDER BY M.matchdate ASC
    `, scope.values)).rows;

    const Players = (await client.query(`
        WITH Scope AS (${playedScope.sql}),
        Apps AS (
            SELECT MR.playerid PlayerId,
                SUM(CASE WHEN ${APPEARANCE_CONDITION} THEN 1 ELSE 0 END)::int Apps,
                SUM(CASE WHEN MR.mom = 1 THEN 1 ELSE 0 END)::int MOMs
            FROM match_roster MR JOIN Scope S ON S.MatchId = MR.matchid
            GROUP BY MR.playerid
        ),
        Involvements AS (
            SELECT MED.playerid PlayerId,
                SUM(CASE WHEN MED.matcheventtypeid = 3 THEN 1 ELSE 0 END)::int Goals,
                SUM(CASE WHEN MED.matcheventtypeid = 5 THEN 1 ELSE 0 END)::int Assists
            FROM match_events_details MED
            JOIN match_events ME ON ME.id = MED.matcheventid
            JOIN Scope S ON S.MatchId = ME.matchid
            GROUP BY MED.playerid
        )
        SELECT P.name PlayerName, A.Apps, A.MOMs, COALESCE(I.Goals, 0)::int Goals, COALESCE(I.Assists, 0)::int Assists
        FROM Apps A
        JOIN players P ON P.id = A.PlayerId
        LEFT JOIN Involvements I ON I.PlayerId = A.PlayerId
        WHERE A.Apps > 0
        ORDER BY P.name
    `, playedScope.values)).rows;

    const count = predicate => Results.filter(predicate).length;
    const Record = {
        Games: Results.length,
        Wins: count(r => r.teamscore > r.opponentscore),
        Ties: count(r => r.teamscore === r.opponentscore),
        Losses: count(r => r.teamscore < r.opponentscore),
        GoalsFor: Results.reduce((sum, r) => sum + r.teamscore, 0),
        GoalsAgainst: Results.reduce((sum, r) => sum + r.opponentscore, 0)
    };

    return { SeasonName: season.rows[0].name, TeamLevel, Record, Results, Players };
}

export var publicController = () => {
    let api = Router();

    api.get('/recap/:token', handle(req => {
        const recap = readRecapToken(req.params.token);
        if (!recap) throw new UserError('This recap link is no longer valid');

        return withClient(async client => ({ Recap: await getSeasonRecap(client, recap) }));
    }));

    return api;
}
