import 'dotenv/config';
import pg from 'pg';
const { Pool } = pg;
const rawDbUrl = process.env.DATABASE_URL?.trim();
export const isDbConfigured = Boolean(rawDbUrl && rawDbUrl.length > 0);
function databaseSsl(connectionString) {
    if (process.env.NODE_ENV !== 'production')
        return undefined;
    let hostname = '';
    try {
        hostname = new URL(connectionString).hostname;
    }
    catch {
        // Let pg report an invalid connection string; do not silently disable TLS.
    }
    if (['localhost', '127.0.0.1', '::1'].includes(hostname))
        return undefined;
    return {
        // Certificate verification is the default. A provider-specific opt-out must
        // be explicit and documented rather than being the accidental default.
        rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
        ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA } : {}),
    };
}
let pool = null;
if (isDbConfigured && rawDbUrl) {
    try {
        pool = new Pool({
            connectionString: rawDbUrl,
            ssl: databaseSsl(rawDbUrl),
            max: 10,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 5000,
        });
        pool.on('error', (err) => {
            // Do not log the connection string or credentials.
            console.warn('[Database Pool Warning] Idle client encountered an error.');
        });
    }
    catch (err) {
        console.warn('[Database Init] Failed to initialize connection pool.');
        pool = null;
    }
}
else {
    console.info(`[Database Notice] DATABASE_URL is not set. ${process.env.NODE_ENV === 'production' ? 'Production storage is unavailable.' : 'Development volatile storage may be used.'}`);
}
export async function checkDbConnection() {
    if (!pool || !isDbConfigured) {
        return { ok: false, message: 'DATABASE_URL is not configured.' };
    }
    try {
        const client = await pool.connect();
        try {
            await client.query('SELECT 1');
            return { ok: true, message: 'Database connection verified.' };
        }
        finally {
            client.release();
        }
    }
    catch {
        // Do not expose internal hosts, ports, or driver details through /api/ready.
        return { ok: false, message: 'Database unreachable.' };
    }
}
export async function query(text, params) {
    if (!pool)
        throw new Error('Database is not configured.');
    return pool.query(text, params);
}
export { pool };
