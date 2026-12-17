import { teamLevelClause } from '../../services/teamLevelFilter.js';
import { paginate } from '../shared.js';

export async function getGoalTypes(client) {
    const dataResult = await client.query(`SELECT id GoalTypeId, name GoalTypeName FROM goal_types` + ' ORDER BY id ASC', []);
    const countResult = await client.query('SELECT COUNT(*) FROM goal_types', []);

    return { GoalTypes: dataResult.rows, IsMoreResults: 0, TotalRecords: +countResult.rows[0].count };
}

export async function getMatchEventTypes(client) {
    const dataResult = await client.query(`SELECT id MatchEventTypeId, name MatchEventTypeName FROM match_event_types WHERE selectable = 1` + ' ORDER BY name ASC', []);
    const countResult = await client.query('SELECT COUNT(*) FROM match_event_types WHERE selectable = 1', []);

    return { MatchEventTypes: dataResult.rows, IsMoreResults: 0, TotalRecords: +countResult.rows[0].count };
}

export async function getMatchDetail(client, { MatchId = 0 }) {
    const values = [ MatchId ];

    const MatchDetails = (await client.query(`
            SELECT M.id MatchId, E.id EventId, CONCAT(C.name, ' - ', T.name, ' - ', S.name) EventName, M.matchdate MatchDate, M.track_starts TrackStarts, TO_CHAR(M.matchdate, 'YYYY-MM-DD HH:MI AM') MatchDate_Formatted, M.opponentid OpponentId, Opponents.name OpponentName, CASE WHEN homeaway = 'Home' THEN 1 WHEN homeaway = 'Away' THEN 2 WHEN homeaway = 'Neutral' THEN 3 ELSE 0 END HomeAwayId, homeaway HomeAwayName, L.id LocationId, L.name LocationName, MT.id MatchTypeId, CASE WHEN MT.knockoutroundid = 0 THEN Lvl.name ELSE CONCAT(Lvl.name, ' - ', KR.name) END MatchTypeName, MS.id MatchStatusId, MS.name MatchStatusName, TeamScore, OpponentScore, CONCAT(M.teamscore, ' - ', M.opponentscore, CASE WHEN M.pk_teamscore IS NOT NULL THEN CONCAT(' (', M.pk_teamscore, '-', M.pk_opponentscore, ' pens)') ELSE '' END) Score, M.pk_teamscore PkTeamScore, M.pk_opponentscore PkOpponentScore, CASE WHEN M.pk_teamscore > M.pk_opponentscore THEN 'WIN' WHEN M.pk_teamscore < M.pk_opponentscore THEN 'LOSS' ELSE NULL END ShootoutResult, M.matchresult MatchResult, COALESCE(M.gamenotes, '') GameNotes, M.novideo NoVideo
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
            WHERE M.id = $1
        `, values)).rows[0];

    const rosterResult = await client.query(`
            SELECT MR.playerid PlayerId, P.name PlayerName, MR.start, MR.sub, MR.mom, MR.captain
            FROM match_roster MR
            JOIN players P ON P.id = MR.playerid
            WHERE matchid = $1
            ORDER BY P.name ASC;
        `, values);
    const MatchRoster = rosterResult.rows.map(({ playerid: PlayerId, playername: PlayerName, start: Start, sub: Sub, mom: Mom, captain: Captain }) => ({ PlayerId, PlayerName, Start, Sub, Mom, Captain }));

    const dataResult = await client.query(`
            SELECT ME.id MatchEventId, ME.matcheventtypeid ParentMatchEventTypeId, MET2.name ParentMatchEventTypeName, MED.matcheventtypeid MatchEventTypeId, ME.timeofgame TimeOfGame, MED.playerid PlayerId, P.name PlayerName, COALESCE(GT.id, 0) GoalTypeId, COALESCE(GT.name, '') GoalTypeName
            FROM match_events ME
            JOIN match_events_details MED ON MED.matcheventid = ME.id
            JOIN match_event_types MET ON MET.id = MED.matcheventtypeid
            JOIN match_event_types MET2 ON MET2.id = ME.matcheventtypeid
            LEFT JOIN goal_types GT ON GT.id = MED.goaltypeid AND ME.matcheventtypeid = 3
            JOIN players P ON P.id = MED.playerid
            WHERE matchid = $1
            ORDER BY timeofgame ASC, MET.priority ASC
        `, values);

    // Group the event rows by TimeOfGame: one entry per match event, holding its detail rows
    var MatchStats = [];
    var MatchStats_Index = [];

    for (var i = 0; i < dataResult.rows.length; i++) {
        var { matcheventid, matcheventtypeid, parentmatcheventtypeid, parentmatcheventtypename, timeofgame, playerid, playername, goaltypeid, goaltypename } = dataResult.rows[i];

        var MatchStats_Index_Index = MatchStats_Index.indexOf(+timeofgame);
        if (MatchStats_Index_Index === -1) {
            MatchStats_Index.push(timeofgame);
            MatchStats.push({ MatchEventId: matcheventid, ParentMatchEventTypeId: parentmatcheventtypeid, ParentMatchEventTypeName: parentmatcheventtypename, TimeOfGame: timeofgame, Events: [] });

            MatchStats_Index_Index = MatchStats_Index.length - 1;
        }

        MatchStats[MatchStats_Index_Index].Events.push({ MatchEventTypeId: matcheventtypeid, PlayerId: playerid, PlayerName: playername, GoalTypeId: goaltypeid, GoalTypeName: goaltypename });
    }

    const MatchVideos = (await client.query(`
            SELECT id MatchVideoId, url Url, COALESCE(label, '') Label
            FROM match_videos
            WHERE matchid = $1
            ORDER BY id ASC
        `, values)).rows.map(({ matchvideoid: MatchVideoId, url: Url, label: Label }) => ({ MatchVideoId, Url, Label }));

    return { MatchDetails, MatchRoster, MatchStats, MatchVideos };
}

// Video filter on the matches list. Missing follows the list's hourglass icon and Data health: a played match
// with no link that wasn't marked as not filmed.
const VIDEO_STATUS_CLAUSES = {
    HasVideo: ' AND EXISTS (SELECT 1 FROM match_videos MV WHERE MV.matchid = M.id)',
    Missing: ' AND M.matchstatusid = 2 AND NOT M.novideo AND NOT EXISTS (SELECT 1 FROM match_videos MV WHERE MV.matchid = M.id)',
    NotRecorded: ' AND M.novideo AND NOT EXISTS (SELECT 1 FROM match_videos MV WHERE MV.matchid = M.id)'
};

// Free-text search: every word has to appear in the competition, team, season or opponent name
// (the event name is made of the first three). LIKE wildcards typed by the user are matched literally.
const searchWords = Search => String(Search || '').trim().split(/\s+/).filter(Boolean).slice(0, 6)
    .map(word => `%${word.replace(/[\\%_]/g, character => `\\${character}`)}%`);

export async function getMatches(client, { CompetitionIds = '', DateRange = '', EndDate = '', EventIds = '', GetAll = 0, OpponentIds = '', Search = '', SeasonIds = '', StartDate = '', TeamIds = '', TeamLevel = '', VideoStatus = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `
            SELECT
                M.id MatchId, E.id EventId, CONCAT(C.name, ' - ', T.name, ' - ', S.name) EventName, E.color EventColor,
                M.matchdate MatchDate, M.matchdate + INTERVAL '2 hours' MatchEnd, M.track_starts TrackStarts, TO_CHAR(M.matchdate, 'YYYY-MM-DD HH:MI AM') MatchDate_Formatted,
                M.opponentid OpponentId, Opponents.name OpponentName,
                CASE WHEN homeaway = 'Home' THEN 1 WHEN homeaway = 'Away' THEN 2 WHEN homeaway = 'Neutral' THEN 3 ELSE 0 END HomeAwayId, homeaway HomeAwayName,
                L.id LocationId, L.name LocationName,
                MT.id MatchTypeId, CASE WHEN MT.knockoutroundid = 0 THEN Lvl.name ELSE CONCAT(Lvl.name, ' - ', KR.name) END MatchTypeName,
                MS.id MatchStatusId, MS.name MatchStatusName,
                TeamScore, OpponentScore, CONCAT(M.teamscore, ' - ', M.opponentscore, CASE WHEN M.pk_teamscore IS NOT NULL THEN CONCAT(' (', M.pk_teamscore, '-', M.pk_opponentscore, ' pens)') ELSE '' END) Score, M.pk_teamscore PkTeamScore, M.pk_opponentscore PkOpponentScore, CASE WHEN M.pk_teamscore > M.pk_opponentscore THEN 'WIN' WHEN M.pk_teamscore < M.pk_opponentscore THEN 'LOSS' ELSE NULL END ShootoutResult, M.matchresult MatchResult,
                COALESCE(M.gamenotes, '') GameNotes,
                CASE WHEN M.matchstatusid = 4 THEN TRUE ELSE EXISTS (SELECT 1 FROM match_roster MR WHERE MR.matchid = M.id) END AS HasRoster,
                CASE WHEN (COALESCE(M.matchresult, '') <> '') THEN CASE WHEN (M.teamscore <> 0 AND M.matchstatusid = 2) THEN EXISTS (SELECT 1 FROM match_events ME WHERE ME.matchid = M.id) ELSE TRUE END ELSE FALSE END HasStats,
                -- For the list's video icon: how many links, and the first one (opened directly when it's the only one)
                (SELECT COUNT(*)::int FROM match_videos MV WHERE MV.matchid = M.id) VideoCount,
                (SELECT MV.url FROM match_videos MV WHERE MV.matchid = M.id ORDER BY MV.id LIMIT 1) FirstVideoUrl,
                -- Ticked "no video recorded", so the list shows the match isn't missing a link
                M.novideo NoVideo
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
            WHERE TRUE
        `;
    // Same name joins as the list, so the search can filter the count too
    let countQuery = `SELECT COUNT(*) FROM matches M JOIN events E on E.id = M.eventid
            JOIN competitions C ON C.id = E.competitionid
            JOIN teams T ON T.id = E.teamid
            JOIN seasons S ON S.id = E.seasonid
            JOIN teams Opponents ON Opponents.id = M.opponentid
            WHERE TRUE`;
    const values = [];
    const countValues = [];

    if (StartDate !== '' && EndDate !== '') {
        baseQuery += ' AND CAST(M.matchdate AS DATE) BETWEEN CAST($' + (values.length + 1) + ' AS DATE) AND CAST($' + (values.length + 2) + ' AS DATE) AND M.matchstatusid <> 5';
        values.push(StartDate); values.push(EndDate);

        countQuery += ' AND CAST(M.matchdate AS DATE) BETWEEN CAST($' + (countValues.length + 1) + ' AS DATE) AND CAST($' + (countValues.length + 2) + ' AS DATE) AND M.matchstatusid <> 5';
        countValues.push(StartDate); countValues.push(EndDate);
    }

    if (CompetitionIds.length > 0) {
        baseQuery += ' AND E.competitionid = ANY($' + (values.length + 1) + '::int[])';
        countQuery += ' AND E.competitionid = ANY($' + (values.length + 1) + '::int[])';
        values.push(CompetitionIds);
        countValues.push(CompetitionIds);
    }

    if (EventIds.length > 0) {
        baseQuery += ' AND E.id = ANY($' + (values.length + 1) + '::int[])';
        countQuery += ' AND E.id = ANY($' + (values.length + 1) + '::int[])';
        values.push(EventIds);
        countValues.push(EventIds);
    }

    if (SeasonIds.length > 0) {
        baseQuery += ' AND E.seasonid = ANY($' + (values.length + 1) + '::int[])';
        countQuery += ' AND E.seasonid = ANY($' + (values.length + 1) + '::int[])';
        values.push(SeasonIds);
        countValues.push(SeasonIds);
    }

    if (OpponentIds.length > 0) {
        baseQuery += ' AND M.opponentid = ANY($' + (values.length + 1) + '::int[])';
        countQuery += ' AND M.opponentid = ANY($' + (values.length + 1) + '::int[])';
        values.push(OpponentIds);
        countValues.push(OpponentIds);
    }

    if (TeamIds.length > 0) {
        baseQuery += ' AND E.teamid = ANY($' + (values.length + 1) + '::int[])';
        countQuery += ' AND E.teamid = ANY($' + (values.length + 1) + '::int[])';
        values.push(TeamIds);
        countValues.push(TeamIds);
    }

    baseQuery += teamLevelClause(TeamLevel);
    countQuery += teamLevelClause(TeamLevel);

    if (VIDEO_STATUS_CLAUSES[VideoStatus]) {
        baseQuery += VIDEO_STATUS_CLAUSES[VideoStatus];
        countQuery += VIDEO_STATUS_CLAUSES[VideoStatus];
    }

    searchWords(Search).forEach(word => {
        const clause = n => ` AND (C.name ILIKE $${n} OR T.name ILIKE $${n} OR S.name ILIKE $${n} OR Opponents.name ILIKE $${n})`;
        baseQuery += clause(values.length + 1);
        countQuery += clause(countValues.length + 1);
        values.push(word);
        countValues.push(word);
    });

    if (DateRange === 'Past') {
        baseQuery += ' AND (CAST(M.matchdate AS DATE) < CAST($' + (values.length + 1) + ' AS DATE) OR M.matchstatusid = 2) AND M.matchstatusid <> 5';
        countQuery += ' AND (CAST(M.matchdate AS DATE) < CAST($' + (countValues.length + 1) + ' AS DATE) OR M.matchstatusid = 2) AND M.matchstatusid <> 5';

        values.push(new Date());
        countValues.push(new Date());

        baseQuery += ` ORDER BY M.matchdate DESC`;
    } else if (DateRange === 'Future') {
        baseQuery += ' AND CAST(M.matchdate AS DATE) >= CAST($' + (values.length + 1) + ' AS DATE) AND M.matchstatusid NOT IN (2, 5)';
        countQuery += ' AND CAST(M.matchdate AS DATE) >= CAST($' + (countValues.length + 1) + ' AS DATE) AND M.matchstatusid NOT IN (2, 5)';

        values.push(new Date());
        countValues.push(new Date());

        baseQuery += ` ORDER BY M.matchdate ASC`;
    } else if (DateRange === 'Postponed') {
        baseQuery += ' AND M.matchstatusid = 5';
        countQuery += ' AND M.matchstatusid = 5';

        baseQuery += ` ORDER BY M.matchdate ASC`;
    }

    const { rows: Matches, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Matches, IsMoreResults, TotalRecords };
}

export async function getMatchStatuses(client, { GetAll = 0, SearchName = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `SELECT id MatchStatusId, name MatchStatusName FROM match_status WHERE TRUE`;
    let countQuery = 'SELECT COUNT(*) FROM match_status WHERE TRUE';
    const values = [];
    const countValues = [];

    if (SearchName !== '') {
        baseQuery += ' AND name LIKE $' + (values.length + 1);
        countQuery += ' AND name LIKE $' + (countValues.length + 1);
        values.push(`%${SearchName}%`);
        countValues.push(`%${SearchName}%`);
    }

    baseQuery += ' ORDER BY name ASC';

    const { rows: MatchStatuses, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { MatchStatuses, IsMoreResults, TotalRecords };
}

export async function getMatchTypes(client, { GetAll = 0, PageNo = 1, PageSize = 10 }) {
    const baseQuery = `
            SELECT MT.id MatchTypeId, CASE WHEN MT.knockoutroundid = 0 THEN Lvl.name ELSE CONCAT(Lvl.name, ' - ', KR.name) END MatchTypeName
            FROM match_types MT
            JOIN levels Lvl ON Lvl.id = MT.levelid
            LEFT JOIN knockout_rounds KR ON KR.id = MT.knockoutroundid
            WHERE TRUE` + ' ORDER BY Lvl.id ASC, KR.id ASC';
    const countQuery = 'SELECT COUNT(*) FROM match_types WHERE TRUE';

    const { rows: MatchTypes, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, GetAll, PageNo, PageSize });

    return { MatchTypes, IsMoreResults, TotalRecords };
}

// Calendar text for a match, read inside the save transaction so it sees the saved row
export async function getMatchTextDetails(client, { EventId, OpponentId, LocationId, MatchTypeId }) {
    const sql = `
            SELECT
                (SELECT c.name FROM events e JOIN competitions c ON e.competitionid = c.id WHERE e.id = $1) competition_name,
                (SELECT COALESCE(google_calendar_color_id, 9) FROM events WHERE id = $1) event_color,
                (SELECT name FROM teams WHERE id = $2) AS opponent_name,
                (SELECT COALESCE(t.nickname, t.name) FROM teams t JOIN events e ON e.teamid = t.id WHERE e.id = $1) AS team_name,
                (SELECT name FROM locations WHERE id = $3) AS location_name,
                (SELECT CONCAT(l.name, ' ', kr.name) FROM match_types mt JOIN levels l ON l.id = mt.levelid LEFT JOIN knockout_rounds kr ON kr.id = mt.knockoutroundid WHERE mt.id = $4) AS match_type_name;
        `;

    const result = await client.query(sql, [EventId, OpponentId, LocationId, MatchTypeId]);
    return result.rows[0];
}

export async function getMatchCalendarId(client, MatchId) {
    const result = await client.query(`SELECT google_calendar_event_id FROM matches WHERE id = $1`, [MatchId]);
    return result.rows[0].google_calendar_event_id;
}
