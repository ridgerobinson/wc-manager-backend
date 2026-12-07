import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

async function getClubs(client, { GetAll = 0, MyClub = 0, SearchName = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `SELECT id ClubId, name ClubName, myclub MyClub FROM clubs WHERE TRUE`;
    let countQuery = 'SELECT COUNT(*) FROM clubs WHERE TRUE';
    const values = [];
    const countValues = [];

    if (+MyClub === 1) {
        baseQuery += ' AND myclub = 1';
        countQuery += ' AND myclub = 1';
    }

    if (SearchName !== '') {
        baseQuery += ' AND name LIKE $' + (values.length + 1);
        countQuery += ' AND name LIKE $' + (countValues.length + 1);
        values.push(`%${SearchName}%`);
        countValues.push(`%${SearchName}%`);
    }

    baseQuery += ' ORDER BY name ASC';

    const { rows: Clubs, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Clubs, IsMoreResults, TotalRecords };
}

async function insertEditClub(client, { ClubId, ClubName }) {
    const Club = await upsert(client, {
        id: ClubId,
        update: [ 'UPDATE clubs SET name = $1, updated_at = $2 WHERE id = $3 RETURNING *', [ ClubName, new Date(), ClubId ] ],
        insert: [ 'INSERT INTO clubs (name, myclub) VALUES ($1, 0) RETURNING *', [ ClubName ] ]
    }, 'Error inserting / editing club');

    return { Club };
}

export var clubsController = () => {
    let api = Router();

    api.post('/clubs', authenticate, handle(req => withClient(client => getClubs(client, req.body))));

    api.post('/deleteClub', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM clubs WHERE id = $1', [ req.body.ClubId ], 'Error deleting club');
    })));

    api.post('/insertEditClub', authenticate, handle(req => withTransaction(client => insertEditClub(client, req.body))));

    return api;
}
