import fs from 'fs';
import path from 'path';
import { pool, isDbConfigured, checkDbConnection } from './db.js';
const MIGRATION_LOCK_NAME = 'the-creators-schema-migrations';
/**
 * Apply each SQL file once, in filename order, under a database advisory lock.
 * Existing databases without schema_migrations are safely migrated once; the
 * current SQL files are additive/idempotent for that one-time compatibility run.
 */
export async function runMigrations() {
    if (!isDbConfigured || !pool) {
        return { success: false, message: 'Migrations skipped: DATABASE_URL is not set.' };
    }
    const conn = await checkDbConnection();
    if (!conn.ok)
        return { success: false, message: `Migrations skipped: ${conn.message}` };
    const client = await pool.connect();
    let locked = false;
    try {
        await client.query('SELECT pg_advisory_lock(hashtext($1))', [MIGRATION_LOCK_NAME]);
        locked = true;
        await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      )
    `);
        const appliedResult = await client.query('SELECT name FROM schema_migrations');
        const applied = new Set(appliedResult.rows.map((row) => row.name));
        const migrationsDir = path.resolve(process.cwd(), 'server/migrations');
        if (!fs.existsSync(migrationsDir)) {
            return { success: false, message: 'Migrations directory not found.' };
        }
        const files = fs.readdirSync(migrationsDir)
            .filter((file) => file.endsWith('.sql'))
            .sort();
        for (const file of files) {
            if (applied.has(file))
                continue;
            const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
            try {
                await client.query('BEGIN');
                await client.query(sql);
                await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
                await client.query('COMMIT');
                applied.add(file);
                console.info(`[Migration] Applied ${file}`);
            }
            catch (error) {
                await client.query('ROLLBACK');
                throw error;
            }
        }
        return { success: true, message: 'All migrations executed successfully.' };
    }
    catch (error) {
        console.warn('[Migration Warning] Could not apply migrations.');
        return { success: false, message: 'Migration failed. Check the database migration logs.' };
    }
    finally {
        if (locked) {
            try {
                await client.query('SELECT pg_advisory_unlock(hashtext($1))', [MIGRATION_LOCK_NAME]);
            }
            catch {
                // Releasing the client also releases its session-level lock.
            }
        }
        client.release();
    }
}
