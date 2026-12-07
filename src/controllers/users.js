import { Router } from 'express';

import authenticate from '../middleware/auth.js';
import { withClient } from '../../database/database.js';
import { handle, UserError } from '../services/http.js';

async function getProfile(client, { UserId }) {
    const result = await client.query('SELECT id, firstname, lastname, email FROM users WHERE id = $1', [UserId]);

    if (result.rows.length === 0) throw new UserError('User does not exist');

    return { UserDetails: result.rows[0] };
}

export var usersController = () => {
    let api = Router();

    api.get('/profile', authenticate, handle(req => withClient(client => getProfile(client, req.body))));

    return api;
}
