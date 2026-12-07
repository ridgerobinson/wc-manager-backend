import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient, withTransaction } from '../../database/database.js';
import { handle } from '../services/http.js';
import { paginate, requireRows, upsert } from './shared.js';

async function getTeams(client, { GetAll = 0, MyClub = 0, SearchName = '', PageNo = 1, PageSize = 10 }) {
    let baseQuery = `SELECT T.id TeamId, T.name TeamName, c.Id ClubId, c.name ClubName FROM teams T JOIN clubs C ON C.id = T.clubid WHERE TRUE`;
    let countQuery = 'SELECT COUNT(*) FROM teams T JOIN clubs C ON C.id = T.clubid WHERE TRUE';
    const values = [];
    const countValues = [];

    if (+MyClub === 1) {
        baseQuery += ' AND c.myclub = 1';
        countQuery += ' AND c.myclub = 1';
    }

    if (SearchName !== '') {
        baseQuery += ' AND t.name LIKE $' + (values.length + 1);
        countQuery += ' AND t.name LIKE $' + (countValues.length + 1);
        values.push(`%${SearchName}%`);
        countValues.push(`%${SearchName}%`);
    }

    baseQuery += ' ORDER BY t.name ASC';

    const { rows: Teams, IsMoreResults, TotalRecords } = await paginate(client, { baseQuery, countQuery, values, countValues, GetAll, PageNo, PageSize });

    return { Teams, IsMoreResults, TotalRecords };
}

async function insertEditTeam(client, { ClubId, TeamId, TeamName }) {
    const Team = await upsert(client, {
        id: TeamId,
        update: [ 'UPDATE teams SET name = $1, clubid = $2, updated_at = $3 WHERE id = $4 RETURNING *', [ TeamName, ClubId, new Date(), TeamId ] ],
        insert: [ 'INSERT INTO teams (name, clubid) VALUES ($1, $2) RETURNING *', [ TeamName, ClubId ] ]
    }, 'Error inserting / editing team');

    return { Team };
}

export var teamsController = () => {
    let api = Router();

    api.post('/teams', authenticate, handle(req => withClient(client => getTeams(client, req.body))));

    api.post('/deleteTeam', authenticate, handle(req => withTransaction(async client => {
        await requireRows(client, 'DELETE FROM teams WHERE id = $1', [ req.body.TeamId ], 'Error deleting team');
    })));

    api.post('/insertEditTeam', authenticate, handle(req => withTransaction(client => insertEditTeam(client, req.body))));

    return api;
}
