import { withTransaction } from '../../../database/database.js';
import { deleteMatchFromCalendarInBackground, syncMatchToCalendarInBackground } from '../../services/calendarService.js';
import { UserError } from '../../services/http.js';
import { requireRows, upsert } from '../shared.js';
import { getMatchCalendarId, getMatchTextDetails } from './reads.js';

export async function deleteMatch({ MatchId }) {
    const eventId = await withTransaction(async client => {
        const eventId = await getMatchCalendarId(client, MatchId);

        await requireRows(client, 'DELETE FROM matches WHERE id = $1', [ MatchId ], 'Error deleting match');

        return eventId;
    });

    // Remove from Google Calendar after the delete is committed; retried in the background
    deleteMatchFromCalendarInBackground({ MatchId, eventId });
}

export async function deleteMatchEvent(client, { MatchEventId }) {
    await requireRows(client, 'DELETE FROM match_events WHERE id = $1', [ MatchEventId ], 'Error deleting match event');
    await requireRows(client, 'DELETE FROM match_events_details WHERE matcheventid = $1', [ MatchEventId ], 'Error deleting match event');
}

const isBlank = value => value === '' || value === null || value === undefined;

// Any http(s) link is accepted (Veo, Hudl, YouTube, ...); a missing scheme is taken as https
export function normalizeVideoUrl(value) {
    let text = String(value ?? '').trim();
    if (!text) throw new UserError('Enter the video link');
    if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;

    let url;
    try { url = new URL(text); } catch { throw new UserError('That doesn\'t look like a valid link'); }
    if (![ 'http:', 'https:' ].includes(url.protocol) || !url.hostname.includes('.')) throw new UserError('That doesn\'t look like a valid link');

    return url.toString();
}

export async function insertEditMatchVideo(client, { MatchId, MatchVideoId, Url, Label }) {
    const CleanUrl = normalizeVideoUrl(Url);
    const CleanLabel = String(Label ?? '').trim() || null;

    const MatchVideo = await upsert(client, {
        id: MatchVideoId,
        update: [ 'UPDATE match_videos SET url = $1, label = $2, updated_at = $3 WHERE id = $4 RETURNING *', [ CleanUrl, CleanLabel, new Date(), MatchVideoId ] ],
        insert: [ 'INSERT INTO match_videos (matchid, url, label) VALUES ($1, $2, $3) RETURNING *', [ MatchId, CleanUrl, CleanLabel ] ]
    }, 'Error saving video link');

    // A match with a video plainly had one recorded
    await client.query('UPDATE matches SET novideo = FALSE WHERE id = $1 AND novideo', [ MatchVideo.matchid ]);

    return { MatchVideo };
}

// Marks one or many matches as having no video recorded (or clears it), so Data health stops listing them
export async function setMatchesNoVideo(client, { MatchIds, NoVideo }) {
    const ids = [ ...new Set([].concat(MatchIds ?? []).map(Number)) ];
    if (!ids.length || !ids.every(id => Number.isInteger(id) && id > 0)) throw new UserError('Choose at least one match');

    const result = await client.query('UPDATE matches SET novideo = $1, updated_at = $2 WHERE id = ANY($3::int[])', [ !!NoVideo, new Date(), ids ]);
    return { Updated: result.rowCount };
}

export async function deleteMatchVideo(client, { MatchVideoId }) {
    await requireRows(client, 'DELETE FROM match_videos WHERE id = $1', [ MatchVideoId ], 'Error deleting video link');
}

// A shootout is stored apart from the score: the score stays the tie after extra time, the result stays TIE,
// and the shootout goals never count as goals. Returns [ ours, theirs ] or [ null, null ] when there was none.
export function shootoutScores({ TeamScore, OpponentScore, PkTeamScore, PkOpponentScore }) {
    if (isBlank(PkTeamScore) && isBlank(PkOpponentScore)) return [ null, null ];
    if (isBlank(PkTeamScore) || isBlank(PkOpponentScore)) throw new UserError('Enter both shootout scores, or neither');

    const ours = +PkTeamScore, theirs = +PkOpponentScore;
    if (![ ours, theirs ].every(n => Number.isInteger(n) && n >= 0)) throw new UserError('Shootout scores must be whole numbers');
    if (ours === theirs) throw new UserError('A shootout can\'t end level');
    if (isBlank(TeamScore) || isBlank(OpponentScore) || +TeamScore !== +OpponentScore) throw new UserError('A shootout only happens after a tied score. Enter the score after extra time, without the penalties.');

    return [ ours, theirs ];
}

export async function insertEditMatch({ EventId, GameNotes, HomeAway, LocationId, MatchDate, MatchId, MatchStatusId, MatchTypeId, OpponentId, OpponentScore, TeamScore, TrackStarts, PkTeamScore, PkOpponentScore }) {
    const [ PkOurs, PkTheirs ] = shootoutScores({ TeamScore, OpponentScore, PkTeamScore, PkOpponentScore });

    let MatchResult = '';
    if ((TeamScore !== '' && OpponentScore !== '') && (TeamScore !== null && OpponentScore !== null)) {
        if (+TeamScore > +OpponentScore) MatchResult = 'WIN';
        else if (+TeamScore === +OpponentScore) MatchResult = 'TIE';
        else MatchResult = 'LOSS';
    }
    else {
        OpponentScore = null;
        TeamScore = null;
    }

    const { Match, details } = await withTransaction(async client => {
        const Match = await upsert(client, {
            id: MatchId,
            update: [ 'UPDATE matches SET eventid = $1, homeaway = $2, locationid = $3, matchdate = $4, matchresult = $5, matchstatusid = $6, matchtypeid = $7, opponentid = $8, opponentscore = $9, teamscore = $10, track_starts = $11, gamenotes = $12, updated_at = $13, pk_teamscore = $15, pk_opponentscore = $16 WHERE id = $14 RETURNING *', [ EventId, HomeAway, LocationId, MatchDate, MatchResult, MatchStatusId, MatchTypeId, OpponentId, OpponentScore, TeamScore, TrackStarts, GameNotes, new Date(), MatchId, PkOurs, PkTheirs ] ],
            insert: [ 'INSERT INTO matches (eventid, homeaway, locationid, matchdate, matchresult, matchstatusid, matchtypeid, opponentid, opponentscore, teamscore, track_starts, gamenotes, pk_teamscore, pk_opponentscore) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *', [ EventId, HomeAway, LocationId, MatchDate, MatchResult, MatchStatusId, MatchTypeId, OpponentId, OpponentScore, TeamScore, TrackStarts, GameNotes, PkOurs, PkTheirs ] ]
        }, 'Error inserting / editing match');

        // Read calendar text before committing, while we still hold the connection
        const details = await getMatchTextDetails(client, { EventId, OpponentId, LocationId, MatchTypeId });

        return { Match, details };
    });

    // Sync to Google Calendar only after the match is safely saved; retried in the background
    syncMatchToCalendarInBackground({
        MatchId: Match.id,
        eventId: Match.google_calendar_event_id, // null for new matches
        matchDate: MatchDate,
        homeAway: HomeAway,
        opponentName: details.opponent_name,
        teamName: details.team_name,
        competitionName: details.competition_name,
        eventColor: details.event_color,
        matchTypeName: details.match_type_name,
        locationName: details.location_name,
        matchStatusId: MatchStatusId,
        gamenotes: GameNotes || ''
    });

    return { Match };
}

export async function insertEditMatchEvent(client, { MatchEventId, MatchEvents, MatchEventTypeId, MatchId, TimeOfGame }) {
    let values = [];
    let sql_query = '';

    const IsNew = !+MatchEventId;

    // Update / Insert Match Event
        if (!IsNew) {
            values = [ MatchEventTypeId, TimeOfGame, MatchEventId ];
            sql_query = 'UPDATE match_events SET matcheventtypeid = $1, timeofgame = $2 WHERE id = $3 RETURNING *';
        }
        else {
            values = [ MatchId, MatchEventTypeId, TimeOfGame ];
            sql_query = 'INSERT INTO match_events (matchid, matcheventtypeid, timeofgame) VALUES ($1, $2, $3) RETURNING *';
        }

        const result = await requireRows(client, sql_query, values, 'Error inserting / editing match event');

        MatchEventId = +MatchEventId || result.rows[0].id;

    // Delete Match Events For That Match Event
        if (!IsNew) {
            await requireRows(client, 'DELETE FROM match_events_details WHERE matcheventid = $1', [ MatchEventId ], 'Error deleting match event details');
        }

    // Insert New Match Events
        sql_query = 'INSERT INTO match_events_details (matcheventid, playerid, matcheventtypeid, goaltypeid) VALUES ';
        values = [];

        MatchEvents = MatchEvents.filter(({ PlayerId, MatchEventTypeId }) => !!+PlayerId && !!+MatchEventTypeId);

        for (let i = 0; i < MatchEvents.length; i++) {
            if (i !== 0) sql_query += ', ';

            sql_query += ' ($' + (values.length + 1) + ',';
            values.push(MatchEventId);

            sql_query += ' $' + (values.length + 1) + ',';
            values.push(MatchEvents[i].PlayerId);

            sql_query += ' $' + (values.length + 1) + ',';
            values.push(MatchEvents[i].MatchEventTypeId);

            sql_query += ' $' + (values.length + 1) + ')';
            values.push(MatchEvents[i].GoalTypeId);
        }

        await requireRows(client, sql_query, values, 'Error inserting / editing match event');
}

export async function insertEditMatchRoster(client, { MatchId, MatchRoster }) {
    await client.query('DELETE FROM match_roster WHERE matchid = $1', [ MatchId ]);

    // Insert New Match Roster
        let sql_query = 'INSERT INTO match_roster (matchid, playerid, start, sub, mom, captain) VALUES ';
        const values = [];

        for (let i = 0; i < MatchRoster.length; i++) {
            if (i !== 0) sql_query += ', ';

            sql_query += ' ($' + (values.length + 1) + ',';
            values.push(MatchId);

            sql_query += ' $' + (values.length + 1) + ',';
            values.push(MatchRoster[i].PlayerId);

            sql_query += ' $' + (values.length + 1) + ',';
            values.push(MatchRoster[i].Start);

            sql_query += ' $' + (values.length + 1) + ',';
            values.push(MatchRoster[i].Sub);

            sql_query += ' $' + (values.length + 1) + ',';
            values.push(MatchRoster[i].Mom);

            sql_query += ' $' + (values.length + 1) + ')';
            values.push(MatchRoster[i].Captain);
        }

        await requireRows(client, sql_query, values, 'Error inserting / editing match roster');
}
