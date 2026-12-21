import 'dotenv/config';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { isDbConfigured, pool, query } from './db.js';
import { isPlaceholderSecret } from './security-config.js';
/**
 * One-time, explicit administrator bootstrap.
 * No default password or demo account is stored in source control.
 */
async function bootstrapAdmin() {
    if (!isDbConfigured || !pool) {
        throw new Error('DATABASE_URL is required for administrator bootstrap.');
    }
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() || '';
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
    const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Studio Administrator';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        throw new Error('BOOTSTRAP_ADMIN_EMAIL must be a valid email address.');
    }
    if (password.length < 16 || password.length > 1024 || isPlaceholderSecret(password)) {
        throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be a non-placeholder password between 16 and 1024 characters.');
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await query('SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1', [email]);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (existing.rows.length > 0) {
            const userId = existing.rows[0].id;
            await client.query(`UPDATE users
         SET password_hash = $1, role = 'admin', suspended = false,
             email_verified_at = COALESCE(email_verified_at, NOW())
         WHERE id = $2`, [passwordHash, userId]);
            await client.query('UPDATE user_sessions SET revoked = true WHERE user_id = $1', [userId]);
        }
        else {
            const userId = `usr_${crypto.randomBytes(16).toString('hex')}`;
            const referralCode = `TCR-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
            await client.query(`INSERT INTO users
           (id, name, email, role, token_balance, suspended, password_hash, email_verified_at, referral_code)
         VALUES ($1, $2, $3, 'admin', 0, false, $4, NOW(), $5)`, [userId, name.slice(0, 120), email, passwordHash, referralCode]);
        }
        await client.query('COMMIT');
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
    finally {
        client.release();
    }
    console.info('Administrator bootstrap completed. The password was not logged.');
}
bootstrapAdmin()
    .catch((error) => {
    console.error('Administrator bootstrap failed. No password or connection details were logged.');
    process.exitCode = 1;
})
    .finally(async () => {
    if (pool)
        await pool.end();
});
