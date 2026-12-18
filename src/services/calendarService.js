import { google } from 'googleapis';
import dotenv from 'dotenv';
dotenv.config();

import { StartPool } from '../../database/database.js';
import { withRetry } from './retry.js';

// Serverless hosts (Vercel) have no key file on disk, so the service-account JSON can come
// from GOOGLE_SERVICE_ACCOUNT_JSON instead; GOOGLE_KEY_PATH still works locally.
const keyOptions = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
    ? { credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON) }
    : { keyFile: process.env.GOOGLE_KEY_PATH };

const auth = new google.auth.GoogleAuth({
    ...keyOptions,
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
});

const calendar = google.calendar({ version: 'v3', auth });
const CALENDAR_ID = process.env.GOOGLE_CALENDAR_ID;

export const deleteMatchFromCalendar = async ({ eventId }) => {
    if (!eventId) return;

    try {
        await calendar.events.delete({ calendarId: CALENDAR_ID, eventId: eventId });
    } catch (error) {
        console.error('Error deleting from Google Calendar:', error);
        throw error; 
    }
}

export const syncMatchToCalendar = async ({ eventId, gamenotes = '', matchDate, homeAway, opponentName, teamName, competitionName, eventColor, matchTypeName, locationName, matchStatusId }) => {
    let summary = `${teamName} - ${competitionName} ${homeAway.toLowerCase() === 'away' ? 'at' : 'vs'} ${opponentName} - ${matchTypeName}`;

    if (+matchStatusId === 5) summary = `[POSTPONED] - ${summary}`;

    if (gamenotes !== '') summary += ` (${gamenotes})`;

    const eventBody = {
        summary: summary,
        location: locationName,
        colorId: eventColor,
        start: {
            dateTime: new Date(matchDate).toISOString(),
            timeZone: 'America/New_York'
        },
        end: {
            // Adding 2 hours for match duration
            dateTime: new Date(new Date(matchDate).getTime() + 2 * 60 * 60 * 1000).toISOString(),
            timeZone: 'America/New_York'
        }
    }

    try {
        if (eventId) {
            const response = await calendar.events.update({ calendarId: CALENDAR_ID, eventId: eventId, resource: eventBody });

            return response.data;
        } else {
            // Insert new event
            const response = await calendar.events.insert({ calendarId: CALENDAR_ID, resource: eventBody });

            return response.data; // This contains the new event's ID
        }
    } catch (error) {
        console.error('Error syncing with Google Calendar:', error);
        throw error;
    }
}

const statusOf = error => error?.code || error?.response?.status;
const isGone = error => [ 404, 410 ].includes(+statusOf(error));
// Retry network problems, rate limits and Google outages; not bad requests or auth errors
const isTransient = error => { const status = +statusOf(error); return !status || status === 429 || status >= 500; };

async function saveCalendarId({ MatchId, eventId }) {
    const pool = await StartPool();
    try {
        await pool.query('UPDATE matches SET google_calendar_event_id = $1 WHERE id = $2', [ eventId, MatchId ]);
    } finally {
        pool.release();
    }
}

// Called after the match is committed, so a Google outage never blocks saving a match.
// Runs in the background with retries; failures are logged, not thrown.
export function syncMatchToCalendarInBackground({ MatchId, ...details }) {
    const run = async () => {
        let eventId = details.eventId;

        const data = await withRetry(async () => {
            try {
                return await syncMatchToCalendar({ ...details, eventId });
            } catch (error) {
                // The event was removed from Google Calendar by hand: create a fresh one
                if (eventId && isGone(error)) {
                    eventId = null;
                    return await syncMatchToCalendar({ ...details, eventId });
                }
                throw error;
            }
        }, {
            shouldRetry: isTransient,
            onRetry: (error, attempt) => console.warn(`Calendar sync for match ${MatchId} failed (attempt ${attempt}), retrying:`, error.message)
        });

        if (data?.id && data.id !== details.eventId) await saveCalendarId({ MatchId, eventId: data.id });
    };

    return run().catch(error => console.error(`Calendar sync for match ${MatchId} gave up:`, error.message));
}

export function deleteMatchFromCalendarInBackground({ MatchId, eventId }) {
    if (!eventId) return Promise.resolve();

    return withRetry(async () => {
        try {
            await deleteMatchFromCalendar({ eventId });
        } catch (error) {
            if (isGone(error)) return; // already gone
            throw error;
        }
    }, {
        shouldRetry: isTransient,
        onRetry: (error, attempt) => console.warn(`Calendar delete for match ${MatchId} failed (attempt ${attempt}), retrying:`, error.message)
    }).catch(error => console.error(`Calendar delete for match ${MatchId} gave up:`, error.message));
}
