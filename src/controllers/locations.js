import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

async function getLocations(client, { GetAll = 0, SearchName = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `SELECT id LocationId, name LocationName FROM locations WHERE TRUE`;
    let countQuery = 'SELECT COUNT(*) FROM locations WHERE TRUE';
    const values = [];
    const countValues = [];

    if (SearchName !== '') {
        baseQuery += ' AND name LIKE $' + (values.length + 1);
        countQuery += ' AND name LIKE $' + (countValues.length + 1);
        values.push(`%${SearchName}%`);
        countValues.push(`%${SearchName}%`);
    }

    baseQuery += ' ORDER BY name ASC';

    const { rows: Locations, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Locations, IsMoreResults, TotalRecords };
}

async function insertEditLocation(client, { LocationId, LocationName }) {
    const Location = await upsert(client, {
        id: LocationId,
        update: [ 'UPDATE locations SET name = $1, updated_at = $2 WHERE id = $3 RETURNING *', [ LocationName, new Date(), LocationId ] ],
        insert: [ 'INSERT INTO locations (name) VALUES ($1) RETURNING *', [ LocationName ] ]
    }, 'Error inserting / editing location');

    return { Location };
}

export var locationsController = () => {
    let api = Router();

    api.post('/locations', authenticate, handle(req => withClient(client => getLocations(client, req.body))));

    api.post('/deleteLocation', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM locations WHERE id = $1', [ req.body.LocationId ], 'Error deleting location');
    })));

    api.post('/insertEditLocation', authenticate, handle(req => withTransaction(client => insertEditLocation(client, req.body))));

    return api;
}
