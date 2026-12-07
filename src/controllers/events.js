import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

async function getColors(client) {
    const dataResult = await client.query(`SELECT id, hexcode FROM colors ORDER BY id ASC`);

    return { Colors: dataResult.rows };
}

async function getEvents(client, { CompetitionId = 0, GetAll = 0, PageNo = 1, PageSize = 10, SeasonId = 0, TeamId = 0 }) {
    let baseQuery = `
            SELECT E.id eventid, c.id CompetitionId, C.name CompetitionName, T.id TeamId, T.name TeamName, S.id SeasonId, S.name SeasonName, rosterlimit RosterLimit, CONCAT(C.name, ' - ', T.name, ' - ', S.name) EventName, E.color hexcode, E.isfirstteam IsFirstTeam
            FROM events E
            JOIN competitions C ON C.id = E.competitionid
            JOIN teams T ON T.id = E.teamid
            JOIN seasons S ON S.id = E.seasonid
            WHERE TRUE`;
    let countQuery = `SELECT COUNT(*) FROM events WHERE TRUE`;
    const values = [];
    const countValues = [];

    if (!!+CompetitionId) {
        baseQuery += ' AND E.competitionid = $' + (values.length + 1);
        countQuery += ' AND competitionid = $' + (countValues.length + 1);
        values.push(CompetitionId);
        countValues.push(CompetitionId);
    }

    if (!!+SeasonId) {
        baseQuery += ' AND E.seasonid = $' + (values.length + 1);
        countQuery += ' AND seasonid = $' + (countValues.length + 1);
        values.push(SeasonId);
        countValues.push(SeasonId);
    }

    if (!!+TeamId) {
        baseQuery += ' AND E.teamid = $' + (values.length + 1);
        countQuery += ' AND teamid = $' + (countValues.length + 1);
        values.push(TeamId);
        countValues.push(TeamId);
    }

    baseQuery += ' ORDER BY C.name ASC, T.name ASC, S.name ASC';

    const { rows: Events, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Events, IsMoreResults, TotalRecords };
}

async function insertEditEvent(client, { Color, CompetitionId, EventId, IsFirstTeam, RosterLimit, SeasonId, TeamId }) {
    const Event = await upsert(client, {
        id: EventId,
        update: [ 'UPDATE events SET competitionid = $1, teamid = $2, rosterlimit = $3, seasonid = $4, color = $5, isfirstteam = $6, updated_at = $7 WHERE id = $8 RETURNING *', [ CompetitionId, TeamId, RosterLimit, SeasonId, Color, IsFirstTeam, new Date(), EventId ] ],
        insert: [ 'INSERT INTO events (competitionid, teamid, rosterlimit, seasonid, color, isfirstteam) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [ CompetitionId, TeamId, RosterLimit, SeasonId, Color, IsFirstTeam ] ]
    }, 'Error inserting / editing event');

    return { Event };
}

export var eventsController = () => {
    let api = Router();

    api.post('/colors', authenticate, handle(() => withClient(getColors)));

    api.post('/deleteEvent', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM events WHERE id = $1', [ req.body.EventId ], 'Error deleting event');
    })));

    api.post('/events', authenticate, handle(req => withClient(client => getEvents(client, req.body))));

    api.post('/insertEditEvent', authenticate, handle(req => withTransaction(client => insertEditEvent(client, { ...req.body, IsFirstTeam: !!req.body.IsFirstTeam }))));

    return api;
}
