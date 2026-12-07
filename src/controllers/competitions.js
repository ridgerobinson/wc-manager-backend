import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

async function getCompetitions(client, { GetAll = 0, SearchName = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `SELECT id CompetitionId, name CompetitionName FROM competitions WHERE TRUE`;
    let countQuery = 'SELECT COUNT(*) FROM competitions WHERE TRUE';
    const values = [];
    const countValues = [];

    if (SearchName !== '') {
        baseQuery += ' AND name LIKE $' + (values.length + 1);
        countQuery += ' AND name LIKE $' + (countValues.length + 1);
        values.push(`%${SearchName}%`);
        countValues.push(`%${SearchName}%`);
    }

    baseQuery += ' ORDER BY name ASC';

    const { rows: Competitions, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Competitions, IsMoreResults, TotalRecords };
}

async function insertEditCompetition(client, { CompetitionId, CompetitionName }) {
    const Competition = await upsert(client, {
        id: CompetitionId,
        update: [ 'UPDATE competitions SET name = $1, updated_at = $2 WHERE id = $3 RETURNING *', [ CompetitionName, new Date(), CompetitionId ] ],
        insert: [ 'INSERT INTO competitions (name) VALUES ($1) RETURNING *', [ CompetitionName ] ]
    }, 'Error inserting / editing competition');

    return { Competition };
}

export var competitionsController = () => {
    let api = Router();

    api.post('/competitions', authenticate, handle(req => withClient(client => getCompetitions(client, req.body))));

    api.post('/deleteCompetition', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM competitions WHERE id = $1', [ req.body.CompetitionId ], 'Error deleting competition');
    })));

    api.post('/insertEditCompetition', authenticate, handle(req => withTransaction(client => insertEditCompetition(client, req.body))));

    return api;
}
