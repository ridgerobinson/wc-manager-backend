import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

async function getSeasons(client, { GetAll = 0, SearchName = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `SELECT id SeasonId, name SeasonName FROM seasons WHERE TRUE`;
    let countQuery = 'SELECT COUNT(*) FROM seasons WHERE TRUE';
    const values = [];
    const countValues = [];

    if (SearchName !== '') {
        baseQuery += ' AND name LIKE $' + (values.length + 1);
        countQuery += ' AND name LIKE $' + (countValues.length + 1);
        values.push(`%${SearchName}%`);
        countValues.push(`%${SearchName}%`);
    }

    baseQuery += ' ORDER BY name ASC';

    const { rows: Seasons, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Seasons, IsMoreResults, TotalRecords };
}

async function insertEditSeason(client, { SeasonId, SeasonName }) {
    const Season = await upsert(client, {
        id: SeasonId,
        update: [ 'UPDATE seasons SET name = $1, updated_at = $2 WHERE id = $3 RETURNING *', [ SeasonName, new Date(), SeasonId ] ],
        insert: [ 'INSERT INTO seasons (name) VALUES ($1) RETURNING *', [ SeasonName ] ]
    }, 'Error inserting / editing season');

    return { Season };
}

export var seasonsController = () => {
    let api = Router();

    api.post('/seasons', authenticate, handle(req => withClient(client => getSeasons(client, req.body))));

    api.post('/deleteSeason', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM seasons WHERE id = $1', [ req.body.SeasonId ], 'Error deleting season');
    })));

    api.post('/insertEditSeason', authenticate, handle(req => withTransaction(client => insertEditSeason(client, req.body))));

    return api;
}
