import { Router } from 'express';

// ALLOWED_ORIGINS: comma-separated list of front-end origins, e.g.
// "https://wc-manager.onrender.com,http://localhost:3000". Unset = local development only.
const DEFAULT_ORIGINS = [ 'http://localhost:3000', 'http://127.0.0.1:3000' ];

export const allowedOrigins = () => {
    const configured = (process.env.ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim().replace(/\/$/, '')).filter(Boolean);
    return configured.length ? configured : DEFAULT_ORIGINS;
};

export default () => {
    let api = Router();
    const origins = allowedOrigins();

    api.use(function (req, res, next) {
        const origin = req.header('Origin');

        if (origin && origins.includes(origin)) {
            res.header('Access-Control-Allow-Origin', origin);
            res.header('Vary', 'Origin');
            res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
            res.header('Access-Control-Allow-Methods', 'PUT, POST, PATCH, GET, DELETE, OPTIONS');
        }

        if (req.method === 'OPTIONS') return res.sendStatus(origin && origins.includes(origin) ? 204 : 403);

        next();
    });

    return api;
}
