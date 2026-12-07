import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

import { Router } from 'express';

import { withClient } from '../../database/database.js';
import { handle, UserError } from '../services/http.js';
import { passwordVersion, TOKEN_LIFETIME } from '../middleware/auth.js';

async function login(client, { Email, Password }) {
    const MatchingUsers = (await client.query('SELECT * FROM users WHERE email = $1', [Email])).rows;
    if (MatchingUsers.length === 0) throw new UserError('Invalid email or password');

    const { password: SavedPassword, ...rest } = MatchingUsers[0];

    const isMatch = await bcrypt.compare(Password, SavedPassword);
    if (!isMatch) throw new UserError('Invalid email or password');

    const accessToken = jwt.sign({ UserId: MatchingUsers[0].id, pv: passwordVersion(SavedPassword) }, process.env.JWT_SECRET, { expiresIn: TOKEN_LIFETIME });

    return { accessToken, UserDetails: { ...rest } };
}

export var authController = () => {
    let api = Router();

    api.post('/login', handle(req => withClient(client => login(client, req.body))));

    return api;
}
