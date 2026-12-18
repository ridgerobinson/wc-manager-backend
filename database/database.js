import Postgres from 'pg';

const { Pool } = Postgres;

const poolConfig = new Pool({
    user: process.env.POSTGRES_USER,
    host: process.env.POSTGRES_HOST,
    database: process.env.POSTGRES_DATABASE,
    password: process.env.POSTGRES_PASSWORD,
    port: process.env.POSTGRES_PORT,
    // On Vercel each function instance has its own pool, so keep it small and let idle
    // connections close quickly; Supabase's transaction pooler (port 6543) does the real pooling.
    max: process.env.VERCEL ? 3 : 10,
    idleTimeoutMillis: process.env.VERCEL ? 5000 : 10000,
    connectionTimeoutMillis: 10000
});

// An idle connection dropped by the server (e.g. the pooler closing it) must not crash the process
poolConfig.on('error', error => console.error('Idle database connection error', error));

// Plain pooled connection; the caller must release it. Prefer withClient / withTransaction.
export async function StartPool() {
    return await poolConfig.connect();
}

// Runs fn with a pooled connection and always releases it
export async function withClient(fn) {
    const client = await poolConfig.connect();
    try {
        return await fn(client);
    } finally {
        client.release();
    }
}

// Runs fn inside BEGIN/COMMIT, rolling back if it throws
export async function withTransaction(fn) {
    return withClient(async client => {
        await client.query('BEGIN');
        try {
            const result = await fn(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        }
    });
}
