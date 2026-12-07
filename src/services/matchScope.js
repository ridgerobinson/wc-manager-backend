import { teamLevelClause } from './teamLevelFilter.js';

export const FORFEIT_STATUS = 4;

const toIntArray = value => (Array.isArray(value) ? value : []).map(Number).filter(Number.isInteger);

// Builds "completed matches in scope" as a SQL fragment selecting
// MatchId, MatchDate, TeamScore, OpponentScore, TrackStarts, EventId, SeasonId, PkTeamScore, PkOpponentScore.
// ExcludeForfeits: leave out forfeits (the result counts for the team, but nobody played).
// values is shared with the caller so placeholders stay numbered correctly.
export function completedMatchesScope({ SeasonIds, CompetitionIds, TeamIds, TeamLevel, HideFriendlies, ExcludeForfeits } = {}, values = []) {
    let sql = `
        SELECT M.id MatchId, M.matchdate MatchDate, M.teamscore TeamScore, M.opponentscore OpponentScore,
               M.track_starts TrackStarts, E.id EventId, E.seasonid SeasonId,
               M.pk_teamscore PkTeamScore, M.pk_opponentscore PkOpponentScore, M.matchstatusid MatchStatusId
        FROM matches M
        JOIN events E ON E.id = M.eventid
        JOIN match_types MT ON MT.id = M.matchtypeid
        WHERE COALESCE(M.matchresult, '') <> ''
    `;

    const addArray = (column, list) => {
        const ids = toIntArray(list);
        if (!ids.length) return;
        values.push(ids);
        sql += ` AND ${column} = ANY($${values.length}::int[])`;
    };

    addArray('E.seasonid', SeasonIds);
    addArray('E.competitionid', CompetitionIds);
    addArray('E.teamid', TeamIds);

    if (+HideFriendlies) sql += ' AND MT.levelid <> 7';
    if (ExcludeForfeits) sql += ` AND M.matchstatusid <> ${FORFEIT_STATUS}`;

    sql += teamLevelClause(TeamLevel);

    return { sql, values };
}

// A roster row counts as an appearance when the player started or came on.
// Matches that didn't track starts count every rostered player.
export const APPEARANCE_CONDITION = '(S.TrackStarts = 0 OR MR.start = 1 OR MR.sub = 1)';
