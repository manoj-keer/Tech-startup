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
function normalizeDatabaseUrl(connectionString) {
    try {
        const url = new URL(connectionString);
        const sslMode = url.searchParams.get('sslmode')?.toLowerCase();
        // pg currently treats these modes as verify-full. Make that behavior
        // explicit so future pg/libpq semantics cannot silently weaken TLS.
        if (sslMode && ['prefer', 'require', 'verify-ca'].includes(sslMode)) {
            url.searchParams.set('sslmode', 'verify-full');
            return url.toString();
        }
    }
    catch {
        // Preserve the original value so pg can report invalid configuration.
    }
    return connectionString;
}
let pool = null;
if (isDbConfigured && rawDbUrl) {
    try {
        const connectionString = normalizeDatabaseUrl(rawDbUrl);
        pool = new Pool({
            connectionString,
            ssl: databaseSsl(connectionString),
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
