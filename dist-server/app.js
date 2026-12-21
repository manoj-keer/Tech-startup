import 'dotenv/config';
import 'express-async-errors';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import { OAuth2Client } from 'google-auth-library';
import { checkDbConnection, isDbConfigured, query, pool } from './db.js';
import { rateLimit } from './http.js';
import { referralSecretFromEnv } from './security-config.js';
export const app = express();
app.set('trust proxy', 1);
// Security & Parsing Middlewares
app.use(express.json({ limit: '6mb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use('/api/auth', rateLimit({ max: 120, scope: 'auth' }));
app.use('/api/projects', rateLimit({ max: 120, scope: 'projects' }));
app.use('/api/contact', rateLimit({ max: 20, scope: 'contact' }));
app.use(cookieParser());
// CORS configuration supporting development, preview, and separate Render/Vercel deployments
const rawFrontendUrl = process.env.FRONTEND_URL?.trim();
const rawAppUrl = process.env.APP_URL?.trim();
const allowedOrigins = new Set();
function addAllowedOrigin(value) {
    if (!value)
        return;
    try {
        const parsed = new URL(value);
        if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
            allowedOrigins.add(parsed.origin);
        }
    }
    catch {
        // Invalid environment configuration is ignored; startup documentation lists the required values.
    }
}
addAllowedOrigin(rawFrontendUrl);
// APP_URL was historically used for the public frontend. Keep explicit exact-origin compatibility.
addAllowedOrigin(rawAppUrl);
if (process.env.NODE_ENV !== 'production') {
    ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173', 'http://127.0.0.1:5173']
        .forEach(addAllowedOrigin);
}
// Production trusts only explicitly configured origins; never wildcard Vercel/Render hosts.
function isAllowedOrigin(origin) {
    try {
        const parsed = new URL(origin);
        return parsed.origin === origin && allowedOrigins.has(parsed.origin);
    }
    catch {
        return false;
    }
}
app.use(cors({
    origin: (origin, callback) => {
        // Non-browser server requests have no Origin. Browser requests must match exactly.
        if (!origin || isAllowedOrigin(origin))
            return callback(null, true);
        return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    exposedHeaders: ['Retry-After'],
    optionsSuccessStatus: 204,
}));
// CSRF protection for cookie-authenticated state changes. Bearer-only API clients
// remain supported; cookie requests must come from an explicitly allowed origin.
function checkCsrf(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method))
        return next();
    const origin = req.headers.origin;
    const referer = req.headers.referer;
    const bearer = req.headers.authorization?.startsWith('Bearer ');
    if (origin) {
        if (!isAllowedOrigin(origin))
            return res.status(403).json({ error: 'Cross-origin request rejected.' });
        return next();
    }
    const hasSessionCookie = Boolean(req.cookies?.tc_session);
    // Bearer-only clients and origin-less public/server requests remain supported.
    if (bearer && !hasSessionCookie)
        return next();
    if (referer) {
        try {
            if (isAllowedOrigin(new URL(referer).origin))
                return next();
        }
        catch {
            // Rejected below.
        }
        return res.status(403).json({ error: 'Cross-origin request rejected.' });
    }
    if (!hasSessionCookie)
        return next();
    return res.status(403).json({ error: 'A valid request origin is required for cookie-authenticated requests.' });
}
app.use(checkCsrf);
// Production must not silently turn a missing persistent store into demo/memory
// authentication or successful writes. Public health/configuration remains available.
app.use('/api', (req, res, next) => {
    const path = req.originalUrl.split('?')[0];
    const publicPaths = new Set(['/api/health', '/api/ready', '/api/services', '/api/auth/config']);
    if (process.env.NODE_ENV === 'production' && (!isDbConfigured || !pool) && !publicPaths.has(path)) {
        return res.status(503).json({ ok: false, error: 'Persistent storage is unavailable.' });
    }
    next();
});
// Session Cookie Name & Lifetime (30 days persistent session)
const SESSION_COOKIE = 'tc_session';
const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
// Referral Attribution Cookie Name & Lifetime (30 days)
const REFERRAL_COOKIE = 'tc_ref';
const REFERRAL_COOKIE_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const COMMISSION_RATE = 0.10; // Fixed 10% referral commission rate
// Trusted administrator emails provisioned exclusively via server-side configuration
// Rule: Public registration and Google Sign-In can NEVER grant admin privileges to an unverified email.
export const TRUSTED_ADMIN_EMAILS = [
    ...(process.env.ADMIN_EMAILS ? process.env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()) : []),
    ...(process.env.ADMIN_EMAIL ? [process.env.ADMIN_EMAIL.trim().toLowerCase()] : []),
    ...(process.env.BOOTSTRAP_ADMIN_EMAIL ? [process.env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase()] : []),
].filter(Boolean);
// Volatile state is only for local development. Production must fail closed
// when PostgreSQL is unavailable rather than authenticating against memory data.
const MEMORY_USERS = [];
const MEMORY_PROJECTS = [];
const MEMORY_LOGS = [];
const MEMORY_CONTACT_INQUIRIES = [];
const MEMORY_NOTIFICATIONS = [];
const MEMORY_PROJECT_CLAIMS = new Map();
const MEMORY_SESSIONS = new Map();
const MEMORY_PASSWORD_RESETS = new Map();
const MEMORY_EMAIL_VERIFICATIONS = new Map();
const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isValidEmailAddress(email) {
    return Boolean(email && email.length <= 254 && EMAIL_FORMAT_REGEX.test(email));
}
// Helper functions
async function hashPassword(plain) {
    return bcrypt.hash(plain, 12);
}
async function verifyPassword(plain, hash) {
    if (!plain || !hash || !hash.startsWith('$2'))
        return false;
    try {
        return bcrypt.compare(plain, hash);
    }
    catch {
        return false;
    }
}
function validateProjectAttachments(value) {
    if (value === undefined || value === null)
        return { attachments: [] };
    if (!Array.isArray(value))
        return { attachments: [], error: 'Attachments must be a list.' };
    if (value.length > 3)
        return { attachments: [], error: 'Maximum 3 attachments allowed.' };
    const attachments = [];
    let totalSize = 0;
    for (const entry of value) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
            return { attachments: [], error: 'Invalid attachment.' };
        const item = entry;
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        const size = Number(item.size);
        const mime = typeof item.mime === 'string' ? item.mime.slice(0, 120) : 'application/octet-stream';
        const data = typeof item.data === 'string' ? item.data : '';
        if (!name || name.length > 255 || !Number.isFinite(size) || size < 0 || size > 1024 * 1024) {
            return { attachments: [], error: 'Each attachment must be smaller than 1 MB and have a valid name.' };
        }
        if (data && (data.length > 1.5 * 1024 * 1024 || !data.startsWith('data:'))) {
            return { attachments: [], error: 'Attachment data is invalid or too large.' };
        }
        if (data) {
            const match = /^data:[^;]+;base64,([A-Za-z0-9+/=]+)$/.exec(data);
            if (!match || Buffer.from(match[1], 'base64').length > 1024 * 1024) {
                return { attachments: [], error: 'Attachment encoding is invalid.' };
            }
        }
        totalSize += size;
        if (totalSize > 3 * 1024 * 1024)
            return { attachments: [], error: 'Total attachment size exceeds 3 MB.' };
        attachments.push({ name, size, mime, ...(data ? { data } : {}) });
    }
    return { attachments };
}
function generateProjectId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let rand = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
        rand += chars[bytes[i] % chars.length];
    }
    return `TCR-2026-${rand}`;
}
function logAudit(actor, action, detail = null) {
    const entry = {
        id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        actor,
        action,
        detail,
        createdAt: new Date().toISOString(),
    };
    MEMORY_LOGS.unshift(entry);
    if (MEMORY_LOGS.length > 500)
        MEMORY_LOGS.length = 500;
    if (isDbConfigured) {
        query('INSERT INTO audit_logs (id, actor, action, detail) VALUES ($1, $2, $3, $4)', [entry.id, actor, action, detail]).catch(() => { });
    }
}
function isHttpsRequest(req) {
    const isProd = process.env.NODE_ENV === 'production';
    const origin = req?.headers.origin || req?.headers.referer || '';
    const forwardedProto = String(req?.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return isProd || Boolean(req?.secure) || forwardedProto === 'https' || origin.startsWith('https://');
}
function setSessionCookie(res, rawToken, req) {
    const useSecureNone = isHttpsRequest(req);
    res.cookie(SESSION_COOKIE, rawToken, {
        httpOnly: true,
        sameSite: useSecureNone ? 'none' : 'lax',
        secure: useSecureNone,
        path: '/',
        maxAge: SESSION_DURATION_MS,
    });
}
function clearSessionCookie(res, req) {
    const useSecureNone = isHttpsRequest(req);
    res.clearCookie(SESSION_COOKIE, {
        httpOnly: true,
        sameSite: useSecureNone ? 'none' : 'lax',
        secure: useSecureNone,
        path: '/',
    });
}
// Referral Code & Tamper-Resistant Attribution Helpers
function generateReferralCode(seed) {
    if (seed) {
        const hash = crypto.createHash('md5').update(seed).digest('hex').toUpperCase();
        return `TCR-${hash.slice(0, 8)}`;
    }
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let rand = '';
    const bytes = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) {
        rand += chars[bytes[i] % chars.length];
    }
    return `TCR-${rand}`;
}
async function ensureUserReferralCode(user) {
    if (user.referralCode) {
        return user.referralCode;
    }
    const candidate = generateReferralCode(`${user.id}:${user.email}`);
    if (isDbConfigured) {
        try {
            const existing = await query('SELECT referral_code FROM users WHERE id = $1 LIMIT 1', [user.id]);
            if (existing.rows[0]?.referral_code) {
                user.referralCode = existing.rows[0].referral_code;
                return user.referralCode;
            }
            const upd = await query(`UPDATE users
         SET referral_code = COALESCE(referral_code, $1)
         WHERE id = $2
         RETURNING referral_code`, [candidate, user.id]);
            if (upd.rows[0]?.referral_code) {
                user.referralCode = upd.rows[0].referral_code;
                return user.referralCode;
            }
        }
        catch {
            // Fallback to random code on collision
            const fallbackCode = generateReferralCode();
            try {
                await query('UPDATE users SET referral_code = $1 WHERE id = $2 AND referral_code IS NULL', [fallbackCode, user.id]);
                user.referralCode = fallbackCode;
                return fallbackCode;
            }
            catch {
                // Ignore
            }
        }
    }
    user.referralCode = candidate;
    return candidate;
}
const FALLBACK_PROCESS_HMAC_SECRET = crypto.randomBytes(32).toString('hex');
if (process.env.NODE_ENV === 'production' &&
    !referralSecretFromEnv()) {
    console.warn('[Security Notice] No usable referral signing secret is configured; production startup will fail closed.');
}
const SUPPORTED_PAYMENT_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'AUD', 'CAD', 'SGD'];
function normalizePaymentCurrency(raw, fallback = 'INR') {
    const code = String(raw || '').trim().toUpperCase();
    if (SUPPORTED_PAYMENT_CURRENCIES.includes(code)) {
        return code;
    }
    return fallback;
}
function formatMoneyWithCurrency(amount, currency) {
    const cleanCurrency = normalizePaymentCurrency(currency, 'INR');
    const num = Number.isFinite(amount) ? amount : 0;
    return `${cleanCurrency} ${num.toFixed(2)}`;
}
function getReferralHmacKey() {
    const secretSource = referralSecretFromEnv() ||
        (process.env.NODE_ENV === 'production' ? '' : FALLBACK_PROCESS_HMAC_SECRET);
    if (!secretSource)
        throw new Error('A non-placeholder REFERRAL_HMAC_SECRET or SESSION_SECRET is required in production.');
    return crypto.createHash('sha256').update(`tcr_ref_v1:${secretSource}`).digest();
}
function signReferralPayload(payload) {
    const dataB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', getReferralHmacKey()).update(dataB64).digest('base64url');
    return `${dataB64}.${sig}`;
}
function verifyReferralCookie(rawCookie) {
    if (!rawCookie || typeof rawCookie !== 'string' || !rawCookie.includes('.')) {
        return null;
    }
    const parts = rawCookie.split('.');
    if (parts.length !== 2)
        return null;
    const [dataB64, sig] = parts;
    try {
        const expectedSig = crypto.createHmac('sha256', getReferralHmacKey()).update(dataB64).digest('base64url');
        const sigBuf = Buffer.from(sig, 'utf-8');
        const expBuf = Buffer.from(expectedSig, 'utf-8');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
            return null;
        }
        const parsed = JSON.parse(Buffer.from(dataB64, 'base64url').toString('utf-8'));
        if (!parsed || typeof parsed.code !== 'string' || typeof parsed.referrerId !== 'string') {
            return null;
        }
        if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
            return null;
        }
        return parsed;
    }
    catch {
        return null;
    }
}
function setReferralCookie(res, token, req) {
    const useSecureNone = isHttpsRequest(req);
    res.cookie(REFERRAL_COOKIE, token, {
        httpOnly: true,
        sameSite: useSecureNone ? 'none' : 'lax',
        secure: useSecureNone,
        path: '/',
        maxAge: REFERRAL_COOKIE_DURATION_MS,
    });
}
function clearReferralCookie(res, req) {
    const useSecureNone = isHttpsRequest(req);
    res.clearCookie(REFERRAL_COOKIE, {
        httpOnly: true,
        sameSite: useSecureNone ? 'none' : 'lax',
        secure: useSecureNone,
        path: '/',
    });
}
function logServerError(context, error) {
    const name = error instanceof Error ? error.name : 'UnknownError';
    let code = '';
    if (error && typeof error === 'object' && 'code' in error) {
        code = String(error.code || '')
            .replace(/[^a-zA-Z0-9_.-]/g, '')
            .slice(0, 80);
    }
    console.error(context, `${name}${code ? ` (${code})` : ''}`);
}
function maskEmail(email) {
    const clean = String(email || '').trim();
    const [local, domain] = clean.split('@');
    if (!local || !domain)
        return '***';
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain}`;
}
/**
 * Creates a cryptographically random 32-byte opaque session token.
 * Only the SHA-256 hash is stored in PostgreSQL (user_sessions).
 * Sets persistent HttpOnly cookie on the response.
 */
async function createUserSession(user, req, res) {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const sessionId = `sess_${crypto.randomBytes(16).toString('hex')}`;
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const userAgent = req.headers['user-agent'] || null;
    const ipAddress = (req.ip || req.socket.remoteAddress || null);
    if (isDbConfigured) {
        try {
            await query(`INSERT INTO user_sessions (id, user_id, token_hash, user_agent, ip_address, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`, [sessionId, user.id, tokenHash, userAgent, ipAddress, expiresAt.toISOString()]);
        }
        catch (err) {
            if (process.env.NODE_ENV === 'production')
                throw err;
            logServerError('[Session Storage Warning] Using development memory session after DB insert failure', err);
        }
    }
    // Also maintain in-memory record for resilience
    MEMORY_SESSIONS.set(tokenHash, {
        sessionId,
        userId: user.id,
        expiresAt: expiresAt.getTime(),
        revoked: false,
    });
    setSessionCookie(res, rawToken, req);
    return rawToken;
}
/**
 * Resolves the authenticated user from the session cookie or Bearer header.
 * Validates expiration, revocation, and user suspension status against PostgreSQL.
 */
async function resolveAuthUser(req) {
    const rawToken = req.cookies[SESSION_COOKIE] ||
        (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null);
    if (!rawToken)
        return null;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    // Query PostgreSQL first when configured
    if (isDbConfigured) {
        try {
            const result = await query(`SELECT 
           s.id AS session_id,
           s.expires_at,
           s.revoked,
           u.id,
           u.name,
           u.email,
           u.phone,
           u.age,
           u.role,
           u.token_balance,
           u.suspended,
           u.google_id,
           u.avatar_url,
           u.referral_code,
           u.created_at,
           u.email_verified_at,
           u.password_hash
         FROM user_sessions s
         JOIN users u ON s.user_id = u.id
         WHERE s.token_hash = $1
         LIMIT 1`, [tokenHash]);
            if (result.rows.length > 0) {
                const row = result.rows[0];
                if (row.revoked)
                    return null;
                if (new Date(row.expires_at).getTime() < Date.now())
                    return null;
                if (row.suspended)
                    return null;
                if (!row.email_verified_at && !row.google_id)
                    return null;
                // Async touch session activity timestamp
                query('UPDATE user_sessions SET last_used_at = NOW() WHERE token_hash = $1', [tokenHash]).catch(() => { });
                return {
                    id: row.id,
                    name: row.name,
                    email: row.email,
                    phone: row.phone,
                    age: row.age,
                    role: row.role,
                    tokenBalance: row.token_balance,
                    suspended: Boolean(row.suspended),
                    googleId: row.google_id,
                    avatarUrl: row.avatar_url,
                    referralCode: row.referral_code,
                    emailVerified: Boolean(row.email_verified_at || row.google_id),
                    createdAt: new Date(row.created_at).toISOString(),
                    passwordHash: row.password_hash,
                };
            }
            // Session token not found in PostgreSQL when DB query succeeded
            return null;
        }
        catch (err) {
            if (process.env.NODE_ENV === 'production')
                return null;
            logServerError('[Session Lookup Warning] Using development memory check after DB failure', err);
        }
    }
    // Memory fallback (only when DATABASE_URL is not configured or DB query threw an exception)
    const memSession = MEMORY_SESSIONS.get(tokenHash);
    if (memSession) {
        if (memSession.revoked || memSession.expiresAt < Date.now())
            return null;
        const user = MEMORY_USERS.find((u) => u.id === memSession.userId);
        if (!user || user.suspended)
            return null;
        if (!user.emailVerified && !user.googleId)
            return null;
        return user;
    }
    return null;
}
// Authentication Middlewares
async function requireAuth(req, res, next) {
    const user = await resolveAuthUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Authentication required.' });
    }
    req.user = user;
    next();
}
async function requireAdmin(req, res, next) {
    const user = await resolveAuthUser(req);
    if (!user || user.role !== 'admin') {
        return res.status(403).json({ error: 'Administrator access required.' });
    }
    req.user = user;
    next();
}
/* -------------------------------------------------------------------------- */
/*                               HEALTH & READINESS                           */
/* -------------------------------------------------------------------------- */
app.get('/api/health', (_req, res) => {
    return res.status(200).json({
        status: 'ok',
        server: 'online',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
    });
});
app.get('/api/ready', async (_req, res) => {
    const dbStatus = await checkDbConnection();
    if (dbStatus.ok) {
        return res.status(200).json({
            status: 'ready',
            database: 'connected',
            timestamp: new Date().toISOString(),
        });
    }
    return res.status(503).json({
        status: 'degraded',
        database: 'disconnected',
        configured: isDbConfigured,
        message: isDbConfigured ? 'Database is configured but currently unreachable.' : 'DATABASE_URL is not configured.',
        timestamp: new Date().toISOString(),
    });
});
/* -------------------------------------------------------------------------- */
/*                               SERVICES CATALOG                             */
/* -------------------------------------------------------------------------- */
app.get('/api/services', (_req, res) => {
    const services = [
        { slug: 'website-development', name: 'Website Development', short: 'Websites', tagline: 'High-performance websites engineered to convert and scale.', enabled: true },
        { slug: 'application-development', name: 'Application Development', short: 'Apps', tagline: 'Web and mobile applications built for real production workloads.', enabled: true },
        { slug: 'software-development', name: 'Software Development', short: 'Software', tagline: 'Custom software, automation engines, and internal infrastructure.', enabled: true },
        { slug: 'video-editing', name: 'Video Editing', short: 'Video', tagline: 'Paced, polished video post-production that captures and retains attention.', enabled: true },
        { slug: 'game-mods', name: 'Game Mods & Plugins', short: 'Mods', tagline: 'Custom mods, scripts, and gameplay systems built to exact specification.', enabled: true },
        { slug: 'graphic-design', name: 'Graphic Design', short: 'Design', tagline: 'Visual identities and digital art direction that stand apart.', enabled: true },
        { slug: 'custom-demand', name: 'Custom Demand', short: 'Custom', tagline: 'Unique requirements? Scope your objective and we build the solution.', enabled: true },
    ];
    return res.json({
        ok: true,
        services,
        discordInvite: 'https://discord.gg/gyTKYGNZT9',
        instagramUrl: 'https://www.instagram.com/thecreators.pvt.ltd?utm_source=qr&psln=NzRmamxsN2hueTlv',
    });
});
/* -------------------------------------------------------------------------- */
/*                               CONTACT FORM                                 */
/* -------------------------------------------------------------------------- */
app.post('/api/contact', rateLimit({ max: 5 }), async (req, res) => {
    const { name, email, subject, message, companyWebsite } = req.body || {};
    if (companyWebsite)
        return res.json({ ok: true, message: 'Message received.' });
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
    const cleanMessage = typeof message === 'string' ? message.trim() : '';
    if (cleanName.length < 2 || cleanName.length > 120)
        return res.status(400).json({ error: 'Please enter your name.' });
    if (!isValidEmailAddress(cleanEmail))
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (cleanSubject.length < 3 || cleanSubject.length > 255)
        return res.status(400).json({ error: 'Please enter a valid subject.' });
    if (cleanMessage.length < 15 || cleanMessage.length > 10000)
        return res.status(400).json({ error: 'Message must be between 15 and 10000 characters.' });
    const id = `cnt_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    if (isDbConfigured) {
        try {
            await query('INSERT INTO contact_inquiries (id, name, email, subject, message) VALUES ($1, $2, $3, $4, $5)', [id, cleanName, cleanEmail, cleanSubject, cleanMessage]);
        }
        catch (error) {
            logServerError('[Contact Persistence Error]', error);
            return res.status(503).json({ ok: false, error: 'Your message could not be saved. Please try again later.' });
        }
    }
    else if (process.env.NODE_ENV === 'production') {
        return res.status(503).json({ ok: false, error: 'Persistent storage is unavailable. Please try again later.' });
    }
    else {
        MEMORY_CONTACT_INQUIRIES.unshift({ id, name: cleanName, email: cleanEmail, subject: cleanSubject, message: cleanMessage, createdAt: new Date().toISOString() });
        if (MEMORY_CONTACT_INQUIRIES.length > 500)
            MEMORY_CONTACT_INQUIRIES.length = 500;
    }
    // Notify the configured support inbox when available; persistence is the success criterion.
    const supportEmail = process.env.ADMIN_EMAIL?.trim() || process.env.SMTP_USER?.trim();
    if (supportEmail && getSmtpConfig().configured) {
        const notification = await deliverEmail(supportEmail, `New contact inquiry: ${cleanSubject}`, `From: ${cleanName} <${cleanEmail}>\n\n${cleanMessage}`, `<p>From: ${escapeHtml(cleanName)} &lt;${escapeHtml(cleanEmail)}&gt;</p><p>${escapeHtml(cleanMessage).replace(/\n/g, '<br>')}</p>`).catch(() => ({ accepted: false }));
        if (!notification.accepted)
            logAudit('System', 'contact.notification_failed', 'Inquiry persisted but support notification was not accepted');
    }
    logAudit(maskEmail(cleanEmail), 'contact.inquiry_persisted', `Subject: ${cleanSubject}`);
    return res.status(201).json({ ok: true, message: 'Your inquiry has been received. Our team will get back to you within 24 hours.' });
});
/* -------------------------------------------------------------------------- */
/*                               AUTHENTICATION                               */
/* -------------------------------------------------------------------------- */
const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes replay cache
const USED_TURNSTILE_TOKENS = new Map();
let turnstileUnconfiguredWarned = false;
function sanitizeEnvKey(raw) {
    if (!raw)
        return null;
    const cleaned = raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
    return cleaned || null;
}
function getTurnstileSiteKey() {
    return (sanitizeEnvKey(process.env.TURNSTILE_SITE_KEY) ||
        sanitizeEnvKey(process.env.VITE_TURNSTILE_SITE_KEY) ||
        null);
}
function getTurnstileSecretKey() {
    return sanitizeEnvKey(process.env.TURNSTILE_SECRET_KEY);
}
function sanitizeRemoteIp(rawIp) {
    if (!rawIp)
        return null;
    const trimmed = rawIp.trim().replace(/^::ffff:/i, '');
    if (!trimmed ||
        trimmed === '127.0.0.1' ||
        trimmed === '::1' ||
        trimmed === 'localhost' ||
        trimmed.includes(' ')) {
        return null;
    }
    return trimmed;
}
function cleanupUsedTurnstileTokens() {
    const now = Date.now();
    for (const [hash, expiresAt] of USED_TURNSTILE_TOKENS.entries()) {
        if (expiresAt <= now) {
            USED_TURNSTILE_TOKENS.delete(hash);
        }
    }
}
/**
 * Verifies a Cloudflare Turnstile token against Cloudflare's official Siteverify API.
 * Enforces single-use token consumption, timeouts, and safe failure handling.
 * Never logs raw tokens, secrets, or passwords.
 */
async function verifyTurnstileToken(req, res, actionName) {
    const siteKey = getTurnstileSiteKey();
    const secretKey = getTurnstileSecretKey();
    const isProd = process.env.NODE_ENV === 'production';
    const rawToken = typeof req.body?.turnstileToken === 'string'
        ? req.body.turnstileToken.trim()
        : typeof req.body?.['cf-turnstile-response'] === 'string'
            ? req.body['cf-turnstile-response'].trim()
            : '';
    // 1. Check for partial/broken configuration:
    // - If siteKey is set without secretKey, server cannot verify tokens
    // - If secretKey is set without siteKey on the server AND client sent no token, configuration is incomplete
    if ((siteKey && !secretKey) || (!siteKey && secretKey && !rawToken)) {
        logAudit('System', 'security.turnstile_misconfigured', `Action: ${actionName}`);
        res.status(503).json({
            error: 'Security verification is misconfigured on the server. Both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be configured.',
            code: 'TURNSTILE_MISCONFIGURED',
        });
        return false;
    }
    // 2. Handle unconfigured state when neither key is present
    if (!siteKey && !secretKey) {
        // If a client submitted a token anyway, fail safely because the server cannot verify it without a secret
        if (rawToken) {
            res.status(503).json({
                error: 'Security verification secret key is not configured on the server.',
                code: 'TURNSTILE_UNCONFIGURED',
            });
            return false;
        }
        // Never bypass Turnstile verification in production
        if (isProd || process.env.TURNSTILE_STRICT === 'true') {
            logAudit('System', 'security.turnstile_unconfigured_production', `Action: ${actionName}`);
            res.status(503).json({
                error: 'Cloudflare Turnstile is not configured on the server.',
                code: 'TURNSTILE_UNCONFIGURED',
            });
            return false;
        }
        if (!turnstileUnconfiguredWarned) {
            turnstileUnconfiguredWarned = true;
            console.warn('[Turnstile] Development mode: TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are not set. Set both environment variables to enable Cloudflare Turnstile verification.');
        }
        return true;
    }
    // 3. Turnstile is configured: token is strictly mandatory
    if (!rawToken) {
        res.status(400).json({
            error: 'Security verification is required. Please complete the Cloudflare Turnstile check.',
            code: 'TURNSTILE_TOKEN_MISSING',
        });
        return false;
    }
    if (rawToken.length > 2048) {
        res.status(400).json({
            error: 'Invalid security verification token.',
            code: 'TURNSTILE_TOKEN_INVALID',
        });
        return false;
    }
    // 4. Prevent token replay (tokens are strictly single-use)
    cleanupUsedTurnstileTokens();
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    if (USED_TURNSTILE_TOKENS.has(tokenHash)) {
        logAudit('System', 'security.turnstile_replay_blocked', `Action: ${actionName}`);
        res.status(400).json({
            error: 'Security verification token has already been used. Please complete the challenge again.',
            code: 'TURNSTILE_TOKEN_REUSED',
        });
        return false;
    }
    // 5. Verify with Cloudflare official Siteverify API with strict timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
        const forwardedFor = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
        const cfConnectingIp = String(req.headers['cf-connecting-ip'] || '').trim();
        const remoteIp = process.env.TURNSTILE_SEND_REMOTEIP === 'true'
            ? sanitizeRemoteIp(forwardedFor || cfConnectingIp || req.socket?.remoteAddress || '')
            : null;
        const formData = new URLSearchParams();
        formData.append('secret', secretKey);
        formData.append('response', rawToken);
        if (remoteIp) {
            formData.append('remoteip', remoteIp);
        }
        const verifyUrl = process.env.TURNSTILE_VERIFY_URL?.trim() || TURNSTILE_SITEVERIFY_URL;
        const cfRes = await fetch(verifyUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
            },
            body: formData.toString(),
            signal: controller.signal,
        });
        if (!cfRes.ok) {
            logAudit('System', 'security.turnstile_upstream_error', `Status: ${cfRes.status}, Action: ${actionName}`);
            res.status(503).json({
                error: 'Security verification service is temporarily unavailable. Please try again in a moment.',
                code: 'TURNSTILE_SERVICE_ERROR',
            });
            return false;
        }
        const data = (await cfRes.json());
        if (!data || data.success !== true) {
            const errorCodes = Array.isArray(data?.['error-codes'])
                ? data['error-codes'].map((c) => String(c).replace(/[^a-zA-Z0-9_-]/g, ''))
                : [];
            const codeSummary = errorCodes.join(', ') || 'unknown';
            logAudit('System', 'security.turnstile_rejected', `Action: ${actionName}, Codes: ${codeSummary}`);
            if (errorCodes.includes('timeout-or-duplicate')) {
                res.status(400).json({
                    error: 'Security verification token has expired or was already used. Please retry the challenge.',
                    code: 'TURNSTILE_TOKEN_EXPIRED',
                    turnstileErrorCodes: errorCodes,
                });
                return false;
            }
            if (errorCodes.includes('invalid-input-secret') || errorCodes.includes('missing-input-secret')) {
                res.status(503).json({
                    error: `Security verification is misconfigured on the server (${codeSummary}). Verify TURNSTILE_SECRET_KEY matches the active widget.`,
                    code: 'TURNSTILE_SERVER_CONFIG_ERROR',
                    turnstileErrorCodes: errorCodes,
                });
                return false;
            }
            res.status(400).json({
                error: `Security verification failed (${codeSummary}). Please complete the challenge and try again.`,
                code: 'TURNSTILE_VERIFICATION_FAILED',
                turnstileErrorCodes: errorCodes,
            });
            return false;
        }
        // Optional action match check if Cloudflare returned an action name
        if (data.action && data.action !== actionName && data.action !== 'auth') {
            logAudit('System', 'security.turnstile_action_mismatch', `Expected: ${actionName}, Got: ${data.action}`);
            res.status(400).json({
                error: 'Security verification action mismatch. Please retry.',
                code: 'TURNSTILE_ACTION_MISMATCH',
            });
            return false;
        }
        // Mark token hash as consumed
        USED_TURNSTILE_TOKENS.set(tokenHash, Date.now() + TURNSTILE_TOKEN_TTL_MS);
        return true;
    }
    catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        logAudit('System', 'security.turnstile_service_failure', `Action: ${actionName}, Reason: ${isAbort ? 'timeout' : 'network_error'}`);
        res.status(503).json({
            error: isAbort
                ? 'Security verification timed out. Please try again.'
                : 'Unable to reach security verification service. Please try again shortly.',
            code: isAbort ? 'TURNSTILE_TIMEOUT' : 'TURNSTILE_SERVICE_ERROR',
        });
        return false;
    }
    finally {
        clearTimeout(timeoutId);
    }
}
/**
 * Safe Client Turnstile Error Code Diagnostic Endpoint.
 * Records non-sensitive Cloudflare Turnstile widget error codes (e.g. 110200 hostname mismatch,
 * 110100 invalid sitekey, 300030 execution error) and hostname without logging tokens or secrets.
 */
app.post('/api/auth/turnstile-diagnostic', rateLimit({ max: 20 }), (req, res) => {
    const rawCode = typeof req.body?.errorCode === 'string' ? req.body.errorCode : '';
    const rawAction = typeof req.body?.action === 'string' ? req.body.action : 'auth';
    const rawHostname = typeof req.body?.hostname === 'string' ? req.body.hostname : '';
    const safeCode = rawCode.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 32) || 'unknown';
    const safeAction = rawAction.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'auth';
    const safeHostname = rawHostname.replace(/[^a-zA-Z0-9.:_-]/g, '').slice(0, 128) || 'unknown';
    logAudit('System', 'security.turnstile_client_error', `Code: ${safeCode}, Hostname: ${safeHostname}, Action: ${safeAction}`);
    return res.json({ ok: true, recordedCode: safeCode });
});
function getSmtpConfig() {
    const resendApiKey = sanitizeEnvKey(process.env.RESEND_API_KEY);
    const sendgridApiKey = sanitizeEnvKey(process.env.SENDGRID_API_KEY);
    const explicitHost = sanitizeEnvKey(process.env.SMTP_HOST) ||
        sanitizeEnvKey(process.env.EMAIL_HOST) ||
        sanitizeEnvKey(process.env.MAIL_HOST);
    const rawPort = Number(process.env.SMTP_PORT || process.env.EMAIL_PORT || process.env.MAIL_PORT || 587);
    const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 587;
    const pass = sanitizeEnvKey(process.env.SMTP_PASS) ||
        sanitizeEnvKey(process.env.EMAIL_PASS) ||
        sanitizeEnvKey(process.env.MAIL_PASS) ||
        sanitizeEnvKey(process.env.GMAIL_APP_PASSWORD);
    const adminEmail = sanitizeEnvKey(process.env.ADMIN_EMAIL);
    const explicitUser = sanitizeEnvKey(process.env.SMTP_USER) ||
        sanitizeEnvKey(process.env.EMAIL_USER) ||
        sanitizeEnvKey(process.env.MAIL_USER) ||
        sanitizeEnvKey(process.env.GMAIL_USER);
    const user = explicitUser ||
        (pass && adminEmail && adminEmail.toLowerCase().endsWith('@gmail.com') ? adminEmail : null);
    const host = explicitHost ||
        (pass && user && user.toLowerCase().endsWith('@gmail.com') ? 'smtp.gmail.com' : null);
    const allowLocalUnauth = process.env.NODE_ENV !== 'production' &&
        process.env.SMTP_ALLOW_UNAUTH === 'true' &&
        Boolean(host && (host === '127.0.0.1' || host === 'localhost'));
    const smtpConfigured = Boolean(host && ((user && pass) || allowLocalUnauth));
    const provider = smtpConfigured
        ? 'smtp'
        : resendApiKey
            ? 'resend'
            : sendgridApiKey
                ? 'sendgrid'
                : 'unconfigured';
    const configured = provider !== 'unconfigured';
    const defaultFromAddress = sanitizeEnvKey(process.env.SMTP_FROM) ||
        sanitizeEnvKey(process.env.EMAIL_FROM) ||
        sanitizeEnvKey(process.env.MAIL_FROM) ||
        (user && user.includes('@') ? `THE CREATORS <${user}>` : null) ||
        (adminEmail && adminEmail.includes('@') ? `THE CREATORS <${adminEmail}>` : null) ||
        'THE CREATORS <noreply@thecreators.tech>';
    return {
        configured,
        provider,
        host,
        port,
        secure: port === 465,
        user,
        pass,
        apiKey: resendApiKey || sendgridApiKey || null,
        from: defaultFromAddress,
        allowLocalUnauth,
    };
}
function createSmtpTransporter(smtp) {
    return nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.user && smtp.pass ? { user: smtp.user, pass: smtp.pass } : undefined,
        tls: smtp.allowLocalUnauth ? { rejectUnauthorized: false } : undefined,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
    });
}
function configuredFrontendOrigin() {
    const configured = process.env.FRONTEND_URL?.trim() || rawFrontendUrl ||
        (process.env.NODE_ENV !== 'production' ? process.env.APP_URL?.trim() || rawAppUrl : '');
    if (configured) {
        try {
            return new URL(configured).origin;
        }
        catch {
            // Fall through to a safe local/default origin rather than trusting a request header.
        }
    }
    if (process.env.NODE_ENV === 'production')
        throw new Error('FRONTEND_URL must be configured in production.');
    return 'http://localhost:3000';
}
function resolveResetFrontendOrigin() {
    // Never derive an emailed security link from Origin, Referer, or Host.
    return configuredFrontendOrigin();
}
function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char] || char);
}
async function deliverEmail(to, subject, text, html) {
    const smtp = getSmtpConfig();
    if (!smtp.configured)
        return { accepted: false, errorReason: 'unconfigured' };
    if (smtp.provider === 'resend' && smtp.apiKey) {
        try {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${smtp.apiKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: smtp.from, to: [to], subject, text, html }),
            });
            return response.ok
                ? { accepted: true }
                : { accepted: false, errorReason: `resend_http_${response.status}` };
        }
        catch {
            return { accepted: false, errorReason: 'resend_network_error' };
        }
    }
    if (smtp.provider === 'sendgrid' && smtp.apiKey) {
        try {
            const fromEmail = smtp.from.match(/<([^>]+)>/)?.[1] || smtp.from;
            const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
                method: 'POST',
                headers: { Authorization: `Bearer ${smtp.apiKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    personalizations: [{ to: [{ email: to }] }],
                    from: { email: fromEmail, name: 'THE CREATORS' },
                    subject,
                    content: [{ type: 'text/plain', value: text }, { type: 'text/html', value: html }],
                }),
            });
            return response.ok || response.status === 202
                ? { accepted: true }
                : { accepted: false, errorReason: `sendgrid_http_${response.status}` };
        }
        catch {
            return { accepted: false, errorReason: 'sendgrid_network_error' };
        }
    }
    if (!smtp.host)
        return { accepted: false, errorReason: 'unconfigured' };
    try {
        const transporter = createSmtpTransporter(smtp);
        const info = await transporter.sendMail({ from: smtp.from, to, subject, text, html });
        const acceptedCount = Array.isArray(info?.accepted) ? info.accepted.length : 0;
        return acceptedCount > 0
            ? { accepted: true }
            : { accepted: false, errorReason: 'recipient_rejected' };
    }
    catch (error) {
        const code = error && typeof error === 'object' && 'code' in error
            ? String(error.code)
            : 'smtp_error';
        return { accepted: false, errorReason: code };
    }
}
async function sendPasswordResetEmail(toEmail, recipientName, resetUrl) {
    const safeName = escapeHtml(recipientName || 'Client');
    const safeUrl = escapeHtml(resetUrl);
    const subject = 'Reset Your Password — THE CREATORS';
    const text = [
        `Hello ${recipientName || 'Client'},`, '',
        'We received a request to reset the password for your THE CREATORS account.',
        'Use the single-use link below to choose a new password (valid for 1 hour):', '',
        resetUrl, '',
        'If you did not request this, your password will remain unchanged.',
        '', '— THE CREATORS Security Team',
    ].join('\n');
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px">
    <h2>Reset Your Password</h2>
    <p>Hello ${safeName}, use the single-use link below. It expires in 1 hour.</p>
    <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#6d28d9;color:#fff;text-decoration:none">Reset Password</a></p>
    <p style="word-break:break-all">${safeUrl}</p>
    <p>If you did not request this, your password will remain unchanged.</p>
  </div>`;
    return deliverEmail(toEmail, subject, text, html);
}
async function sendEmailVerificationEmail(toEmail, recipientName, verificationUrl) {
    const safeName = escapeHtml(recipientName || 'there');
    const safeUrl = escapeHtml(verificationUrl);
    const subject = 'Verify Your Email — THE CREATORS';
    const text = `Hello ${recipientName || 'there'},\n\nVerify your email to activate your THE CREATORS account:\n${verificationUrl}\n\nThis single-use link expires in 24 hours. If you did not create an account, ignore this message.`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px">
    <h2>Verify Your Email</h2><p>Hello ${safeName}, confirm your email to activate your account.</p>
    <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#6d28d9;color:#fff;text-decoration:none">Verify Email</a></p>
    <p style="word-break:break-all">${safeUrl}</p><p>This single-use link expires in 24 hours.</p>
  </div>`;
    return deliverEmail(toEmail, subject, text, html);
}
async function sendEmailVerificationForUser(user) {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const tokenId = `evt_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const verificationUrl = `${configuredFrontendOrigin()}/verify-email?token=${encodeURIComponent(rawToken)}`;
    let dbClient = null;
    let transactionOpen = false;
    let memoryChanged = false;
    const previousMemory = new Map();
    const restoreMemory = () => {
        if (!memoryChanged)
            return;
        for (const [hash, usedAt] of previousMemory) {
            const existing = MEMORY_EMAIL_VERIFICATIONS.get(hash);
            if (existing)
                existing.usedAt = usedAt;
        }
        MEMORY_EMAIL_VERIFICATIONS.delete(tokenHash);
    };
    try {
        if (isDbConfigured) {
            if (!pool)
                return { accepted: false, errorReason: 'database_unavailable' };
            dbClient = await pool.connect();
            await dbClient.query('BEGIN');
            transactionOpen = true;
            await dbClient.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email-verification:${user.id}`]);
            await dbClient.query('UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
            await dbClient.query('INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [tokenId, user.id, tokenHash, expiresAt.toISOString()]);
        }
        const now = new Date().toISOString();
        for (const existing of MEMORY_EMAIL_VERIFICATIONS.values()) {
            if (existing.userId === user.id && !existing.usedAt) {
                previousMemory.set(existing.tokenHash, existing.usedAt);
                existing.usedAt = now;
            }
        }
        MEMORY_EMAIL_VERIFICATIONS.set(tokenHash, {
            userId: user.id, tokenHash, expiresAt: expiresAt.getTime(), usedAt: null,
        });
        memoryChanged = true;
        const result = await sendEmailVerificationEmail(user.email, user.name, verificationUrl);
        if (dbClient && transactionOpen) {
            if (result.accepted) {
                await dbClient.query('COMMIT');
            }
            else {
                await dbClient.query('ROLLBACK');
            }
            transactionOpen = false;
        }
        if (!result.accepted)
            restoreMemory();
        return result;
    }
    catch (error) {
        if (dbClient && transactionOpen)
            await dbClient.query('ROLLBACK').catch(() => { });
        restoreMemory();
        throw error;
    }
    finally {
        dbClient?.release();
    }
}
async function sendProjectClaimEmail(target, rawToken) {
    const claimUrl = `${configuredFrontendOrigin()}/claim-project?token=${encodeURIComponent(rawToken)}`;
    const safeName = escapeHtml(target.clientName || 'there');
    const safeUrl = escapeHtml(claimUrl);
    const subject = 'Claim Your Project Request — THE CREATORS';
    const text = `Hello ${target.clientName || 'there'},\n\nUse this single-use link to claim project ${target.projectId} with the verified email ${target.clientEmail}:\n${claimUrl}\n\nThe link expires in 24 hours. Sign in with that email before opening it.`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px">
    <h2>Claim Project ${escapeHtml(target.projectId)}</h2>
    <p>Hello ${safeName}, use this single-use link to claim your project request.</p>
    <p><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#6d28d9;color:#fff;text-decoration:none">Claim Project</a></p>
    <p style="word-break:break-all">${safeUrl}</p>
    <p>Sign in with ${escapeHtml(target.clientEmail)} before opening the link. It expires in 24 hours.</p>
  </div>`;
    return deliverEmail(target.clientEmail, subject, text, html);
}
async function issueProjectClaim(target) {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    let dbClient = null;
    let transactionOpen = false;
    let memoryChanged = false;
    const previousMemory = new Map();
    const restoreMemory = () => {
        if (!memoryChanged)
            return;
        for (const [hash, usedAt] of previousMemory) {
            const existing = MEMORY_PROJECT_CLAIMS.get(hash);
            if (existing)
                existing.usedAt = usedAt;
        }
        MEMORY_PROJECT_CLAIMS.delete(tokenHash);
    };
    try {
        if (isDbConfigured) {
            if (!pool)
                return { accepted: false, errorReason: 'database_unavailable' };
            dbClient = await pool.connect();
            await dbClient.query('BEGIN');
            transactionOpen = true;
            await dbClient.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`project-claim:${target.id}`]);
            const existing = await dbClient.query('SELECT client_id FROM projects WHERE id = $1 FOR UPDATE', [target.id]);
            if (existing.rowCount !== 1 || existing.rows[0].client_id !== null) {
                await dbClient.query('ROLLBACK');
                transactionOpen = false;
                return { accepted: false, errorReason: 'not_claimable' };
            }
            await dbClient.query(`UPDATE projects SET claim_token_hash = $1, claim_expires_at = $2, claim_used_at = NULL
         WHERE id = $3`, [tokenHash, expiresAt.toISOString(), target.id]);
        }
        const now = new Date().toISOString();
        for (const existing of MEMORY_PROJECT_CLAIMS.values()) {
            if (existing.projectId === target.id && !existing.usedAt) {
                previousMemory.set(existing.tokenHash, existing.usedAt);
                existing.usedAt = now;
            }
        }
        MEMORY_PROJECT_CLAIMS.set(tokenHash, {
            projectId: target.id, tokenHash, expiresAt: expiresAt.getTime(), usedAt: null,
        });
        memoryChanged = true;
        const result = await sendProjectClaimEmail(target, rawToken);
        if (dbClient && transactionOpen) {
            if (result.accepted) {
                await dbClient.query('COMMIT');
            }
            else {
                await dbClient.query('ROLLBACK');
            }
            transactionOpen = false;
        }
        if (!result.accepted)
            restoreMemory();
        return result;
    }
    catch (error) {
        if (dbClient && transactionOpen)
            await dbClient.query('ROLLBACK').catch(() => { });
        restoreMemory();
        throw error;
    }
    finally {
        dbClient?.release();
    }
}
app.get('/api/auth/config', (_req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || process.env.VITE_GOOGLE_CLIENT_ID?.trim() || null;
    const turnstileSiteKey = getTurnstileSiteKey();
    const turnstileSecretKey = getTurnstileSecretKey();
    const isProd = process.env.NODE_ENV === 'production';
    const turnstileEnabled = Boolean(turnstileSiteKey && turnstileSecretKey);
    const turnstileMisconfigured = Boolean((turnstileSiteKey && !turnstileSecretKey) || (!turnstileSiteKey && turnstileSecretKey));
    const smtp = getSmtpConfig();
    return res.json({
        ok: true,
        googleClientId: clientId,
        isConfigured: Boolean(clientId),
        emailResetConfigured: smtp.configured,
        turnstileSiteKey: turnstileEnabled ? turnstileSiteKey : null,
        turnstileEnabled,
        turnstileRequired: turnstileEnabled || turnstileMisconfigured || isProd || process.env.TURNSTILE_STRICT === 'true',
        turnstileMode: turnstileEnabled
            ? 'enforced'
            : turnstileMisconfigured
                ? 'misconfigured'
                : isProd || process.env.TURNSTILE_STRICT === 'true'
                    ? 'unconfigured-production'
                    : 'development-bypass',
    });
});
/**
 * Production Google Sign-In & Verification Endpoint
 * Validates official Google ID token credential, checks email_verified === true,
 * links or registers PostgreSQL user with 'client' role, and issues a 30-day persistent session.
 */
app.post('/api/auth/google', rateLimit({ max: 10 }), async (req, res) => {
    const { credential } = req.body || {};
    if (!credential || typeof credential !== 'string') {
        return res.status(400).json({ error: 'Google credential ID token is required.' });
    }
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || process.env.VITE_GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
        return res.status(503).json({
            error: 'Google OAuth is not configured on the server. Please set GOOGLE_CLIENT_ID in your environment variables.',
            requiredEnv: ['GOOGLE_CLIENT_ID'],
        });
    }
    let payload;
    try {
        const oauth2Client = new OAuth2Client(clientId);
        const ticket = await oauth2Client.verifyIdToken({
            idToken: credential,
            audience: clientId,
        });
        payload = ticket.getPayload();
    }
    catch (err) {
        logServerError('[Google Auth] ID Token verification failed', err);
        return res.status(401).json({ error: 'Google ID token verification failed. The credential may be invalid or expired.' });
    }
    if (!payload) {
        return res.status(401).json({ error: 'Invalid Google credential payload.' });
    }
    // Strict email verification enforcement
    if (!payload.email_verified) {
        return res.status(400).json({ error: 'Your Google account email has not been verified by Google. Please verify your email with Google first.' });
    }
    if (!payload.sub) {
        return res.status(400).json({ error: 'Missing unique subject identifier in Google credential.' });
    }
    const googleId = payload.sub;
    const cleanEmail = String(payload.email || '').trim().toLowerCase();
    const googleName = String(payload.name || cleanEmail.split('@')[0]).trim();
    const avatarUrl = payload.picture ? String(payload.picture).trim() : null;
    if (!cleanEmail || !cleanEmail.includes('@')) {
        return res.status(400).json({ error: 'Google credential did not supply a valid email address.' });
    }
    let user = null;
    if (isDbConfigured) {
        try {
            // 1. Look up existing user by Google sub identifier
            const byGoogle = await query('SELECT * FROM users WHERE google_id = $1 LIMIT 1', [googleId]);
            if (byGoogle.rows.length > 0) {
                const row = byGoogle.rows[0];
                if (row.email.trim().toLowerCase() !== cleanEmail) {
                    logAudit(maskEmail(cleanEmail), 'auth.google_identity_mismatch', 'Google subject email does not match the stored account email');
                    return res.status(403).json({ error: 'The Google identity email does not match this account.' });
                }
                if (row.suspended) {
                    logAudit(cleanEmail, 'auth.google_login_blocked', 'Suspended account attempted Google sign-in');
                    return res.status(403).json({ error: 'This account has been suspended. Please contact support.' });
                }
                // Strict verification: Verify admin role against server TRUSTED_ADMIN_EMAILS
                let validatedRole = row.role;
                if (validatedRole === 'admin') {
                    const isExplicitAdmin = TRUSTED_ADMIN_EMAILS.includes(cleanEmail);
                    if (!isExplicitAdmin) {
                        logAudit(cleanEmail, 'security.admin_elevation_blocked', 'Google identity has admin role in DB but email is not in TRUSTED_ADMIN_EMAILS; forcing client role');
                        console.warn(`[Security Alert] Non-whitelisted Google login attempted admin session: ${maskEmail(cleanEmail)}`);
                        validatedRole = 'client';
                        await query("UPDATE users SET role = 'client' WHERE id = $1", [row.id]).catch(() => { });
                    }
                }
                // Update avatar if not present
                if (!row.avatar_url && avatarUrl) {
                    await query('UPDATE users SET avatar_url = $1 WHERE id = $2', [avatarUrl, row.id]).catch(() => { });
                    row.avatar_url = avatarUrl;
                }
                user = {
                    id: row.id,
                    name: row.name,
                    email: row.email,
                    phone: row.phone,
                    age: row.age,
                    role: validatedRole,
                    tokenBalance: row.token_balance,
                    suspended: Boolean(row.suspended),
                    googleId: row.google_id,
                    avatarUrl: row.avatar_url,
                    emailVerified: Boolean(row.email_verified_at || row.google_id),
                    createdAt: new Date(row.created_at).toISOString(),
                    passwordHash: row.password_hash,
                };
                logAudit(cleanEmail, 'auth.google_login', `Logged in via verified Google identity (${validatedRole})`);
            }
            else {
                // 2. Safe account linking: Check if an existing account with the same verified email exists
                const byEmail = await query('SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]);
                if (byEmail.rows.length > 0) {
                    const row = byEmail.rows[0];
                    if (row.suspended) {
                        logAudit(cleanEmail, 'auth.google_login_blocked', 'Suspended account attempted Google sign-in');
                        return res.status(403).json({ error: 'This account has been suspended. Please contact support.' });
                    }
                    // A verified email can link a new identity, but it must not silently
                    // replace a different Google identity already bound to the account.
                    if (row.google_id && row.google_id !== googleId) {
                        logAudit(maskEmail(cleanEmail), 'auth.google_identity_conflict', 'Account already has a different Google identity');
                        return res.status(403).json({ error: 'This account is already linked to a different Google identity.' });
                    }
                    // CRITICAL SECURITY RULE:
                    // An email match alone MUST NOT automatically link to an Administrator account!
                    if (row.role === 'admin') {
                        const isExplicitAdmin = TRUSTED_ADMIN_EMAILS.includes(cleanEmail);
                        if (!isExplicitAdmin) {
                            logAudit(cleanEmail, 'security.admin_elevation_blocked', `Google Sign-in email ${cleanEmail} attempted to link to admin account but is not in TRUSTED_ADMIN_EMAILS`);
                            return res.status(403).json({ error: 'Administrator accounts cannot be automatically linked via Google Sign-In. Please sign in with administrator credentials.' });
                        }
                        // Prevent takeover if admin already has a different Google ID
                        if (row.google_id && row.google_id !== googleId) {
                            logAudit(cleanEmail, 'security.admin_takeover_blocked', `Google Sign-in sub ${googleId} attempted takeover of admin account ${cleanEmail}`);
                            return res.status(403).json({ error: 'This administrator account is already linked to a different Google account. Please log in with primary admin credentials.' });
                        }
                    }
                    // Safely link Google identity
                    await query('UPDATE users SET google_id = $1, avatar_url = COALESCE(avatar_url, $2), email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $3', [googleId, avatarUrl, row.id]);
                    let validatedRole = row.role;
                    if (validatedRole === 'admin' && !TRUSTED_ADMIN_EMAILS.includes(cleanEmail)) {
                        validatedRole = 'client';
                    }
                    user = {
                        id: row.id,
                        name: row.name,
                        email: row.email,
                        phone: row.phone,
                        age: row.age,
                        role: validatedRole,
                        tokenBalance: row.token_balance,
                        suspended: Boolean(row.suspended),
                        googleId,
                        avatarUrl: row.avatar_url || avatarUrl,
                        emailVerified: true,
                        createdAt: new Date(row.created_at).toISOString(),
                        passwordHash: row.password_hash,
                    };
                    logAudit(cleanEmail, 'auth.google_linked', `Linked verified Google identity to existing user account (${validatedRole})`);
                }
                else {
                    // 3. New public sign-up: Public Google sign-ups ALWAYS receive the ordinary 'client' role (never admin)
                    const newUserId = `usr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
                    const unusablePasswordHash = `*GOOGLE_AUTH_LOCKED*${crypto.randomBytes(32).toString('hex')}`;
                    const defaultTokens = 0;
                    const referralCode = generateReferralCode(`${newUserId}:${cleanEmail}`);
                    await query(`INSERT INTO users (id, name, email, google_id, avatar_url, role, token_balance, suspended, password_hash, referral_code, email_verified_at)
             VALUES ($1, $2, $3, $4, $5, 'client', $6, false, $7, $8, NOW())`, [newUserId, googleName, cleanEmail, googleId, avatarUrl, defaultTokens, unusablePasswordHash, referralCode]);
                    // Welcome notification
                    const notifId = `notif_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
                    await query(`INSERT INTO user_notifications (id, user_id, title, body)
             VALUES ($1, $2, $3, $4)`, [notifId, newUserId, 'Welcome to THE CREATORS', 'Your client dashboard is active. Submit project briefs and track milestones in real time.']).catch(() => { });
                    user = {
                        id: newUserId,
                        name: googleName,
                        email: cleanEmail,
                        role: 'client',
                        tokenBalance: defaultTokens,
                        suspended: false,
                        googleId,
                        avatarUrl,
                        referralCode,
                        emailVerified: true,
                        createdAt: new Date().toISOString(),
                        passwordHash: unusablePasswordHash,
                    };
                    logAudit(cleanEmail, 'auth.google_signup', 'New client registered via verified Google Identity');
                }
            }
        }
        catch (dbErr) {
            logServerError('[Google Auth DB Error]', dbErr);
            return res.status(500).json({ error: 'Database error processing Google authentication.' });
        }
    }
    else {
        // In-memory fallback
        let mem = MEMORY_USERS.find((u) => u.email.toLowerCase() === cleanEmail);
        if (!mem) {
            mem = {
                id: `usr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
                name: googleName,
                email: cleanEmail,
                role: 'client',
                tokenBalance: 100,
                suspended: false,
                googleId,
                avatarUrl,
                emailVerified: true,
                createdAt: new Date().toISOString(),
                passwordHash: `*GOOGLE_LOCKED*${crypto.randomBytes(32).toString('hex')}`,
            };
            MEMORY_USERS.unshift(mem);
        }
        else {
            if (mem.suspended) {
                return res.status(403).json({ error: 'This account has been suspended. Please contact support.' });
            }
            if (mem.googleId && mem.googleId !== googleId) {
                return res.status(403).json({ error: 'This account is already linked to a different Google identity.' });
            }
            mem.googleId = googleId;
            mem.emailVerified = true;
            if (avatarUrl)
                mem.avatarUrl = avatarUrl;
        }
        user = mem;
    }
    if (!user) {
        return res.status(500).json({ error: 'Failed to establish user account.' });
    }
    // Create persistent session
    await createUserSession(user, req, res);
    const { passwordHash: _, ...publicUser } = user;
    return res.json({
        ok: true,
        user: publicUser,
        message: `Signed in successfully as ${publicUser.name}.`,
    });
});
app.post('/api/auth/register', rateLimit({ max: 5 }), async (req, res) => {
    const { name, email, password, phone, age } = req.body || {};
    if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120) {
        return res.status(400).json({ error: 'Full name must be between 2 and 120 characters.' });
    }
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!isValidEmailAddress(cleanEmail))
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (!password || typeof password !== 'string' || password.length < 8 || password.length > 1024) {
        return res.status(400).json({ error: 'Password must be between 8 and 1024 characters.' });
    }
    if (!(await verifyTurnstileToken(req, res, 'register')))
        return;
    const existing = isDbConfigured
        ? await query('SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail])
        : { rows: MEMORY_USERS.filter((user) => user.email.toLowerCase() === cleanEmail) };
    if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'An account with this email already exists. Try logging in or resending verification.' });
    }
    const id = `usr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const pwHash = await hashPassword(password);
    const referralCode = generateReferralCode(`${id}:${cleanEmail}`);
    const newUser = {
        id,
        name: name.trim(),
        email: cleanEmail,
        phone: phone ? String(phone).trim().slice(0, 40) : null,
        age: age && Number.isInteger(Number(age)) && Number(age) >= 0 && Number(age) <= 120 ? Number(age) : null,
        role: 'client',
        tokenBalance: 0,
        suspended: false,
        googleId: null,
        avatarUrl: null,
        referralCode,
        emailVerified: false,
        createdAt: new Date().toISOString(),
        passwordHash: pwHash,
    };
    if (isDbConfigured) {
        await query(`INSERT INTO users (id, name, email, phone, age, role, token_balance, suspended, password_hash, referral_code)
       VALUES ($1, $2, $3, $4, $5, 'client', 0, false, $6, $7)`, [id, newUser.name, cleanEmail, newUser.phone, newUser.age, pwHash, referralCode]);
    }
    else {
        MEMORY_USERS.unshift(newUser);
    }
    let emailSent = false;
    try {
        const delivery = await sendEmailVerificationForUser(newUser);
        emailSent = delivery.accepted;
    }
    catch (error) {
        logServerError('[Email Verification Error]', error);
    }
    logAudit(maskEmail(cleanEmail), 'auth.register_unverified', emailSent ? 'Verification email dispatched' : 'Verification email delivery failed');
    // No password hash, user profile, or authenticated session is returned here.
    return res.status(201).json({
        ok: true,
        requiresEmailVerification: true,
        emailSent,
        message: emailSent
            ? 'Account created. Check your inbox to verify your email before signing in.'
            : 'Account created, but the verification email could not be sent. Use Resend verification after email service is configured.',
    });
});
app.post('/api/auth/verify-email', rateLimit({ max: 20 }), async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken || rawToken.length > 2048)
        return res.status(400).json({ error: 'A valid verification token is required.' });
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    if (isDbConfigured && pool) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const result = await client.query('SELECT id, user_id, expires_at, used_at FROM email_verification_tokens WHERE token_hash = $1 FOR UPDATE', [tokenHash]);
            const token = result.rows[0];
            if (!token || token.used_at || new Date(token.expires_at).getTime() < Date.now()) {
                await client.query('ROLLBACK');
                return res.status(400).json({ ok: false, error: 'This verification link is invalid, used, or expired.' });
            }
            await client.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $1', [token.user_id]);
            await client.query('UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [token.user_id]);
            await client.query('COMMIT');
            const memoryUser = MEMORY_USERS.find((user) => user.id === token.user_id);
            if (memoryUser)
                memoryUser.emailVerified = true;
            return res.json({ ok: true, message: 'Email verified. You can now sign in.' });
        }
        catch (error) {
            await client.query('ROLLBACK').catch(() => { });
            logServerError('[Email Verification DB Error]', error);
            return res.status(500).json({ ok: false, error: 'Unable to verify email right now.' });
        }
        finally {
            client.release();
        }
    }
    const token = MEMORY_EMAIL_VERIFICATIONS.get(tokenHash);
    if (!token || token.usedAt || token.expiresAt < Date.now()) {
        return res.status(400).json({ ok: false, error: 'This verification link is invalid, used, or expired.' });
    }
    token.usedAt = new Date().toISOString();
    const user = MEMORY_USERS.find((candidate) => candidate.id === token.userId);
    if (user)
        user.emailVerified = true;
    return res.json({ ok: true, message: 'Email verified. You can now sign in.' });
});
app.post('/api/auth/resend-verification', rateLimit({ max: 5 }), async (req, res) => {
    const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmailAddress(cleanEmail))
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (!getSmtpConfig().configured) {
        return res.status(503).json({ ok: false, error: 'Email service is unavailable. Please try again later.' });
    }
    let target = null;
    try {
        if (isDbConfigured) {
            const result = await query('SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]);
            const row = result.rows[0];
            if (row) {
                target = {
                    id: row.id, name: row.name, email: row.email, phone: row.phone, age: row.age, role: row.role,
                    tokenBalance: row.token_balance, suspended: row.suspended, googleId: row.google_id,
                    avatarUrl: row.avatar_url, referralCode: row.referral_code,
                    emailVerified: Boolean(row.email_verified_at || row.google_id),
                    createdAt: new Date(row.created_at).toISOString(), passwordHash: row.password_hash,
                };
            }
        }
        else {
            target = MEMORY_USERS.find((user) => user.email.toLowerCase() === cleanEmail) || null;
        }
    }
    catch (error) {
        logServerError('[Resend Verification Lookup Error]', error);
        return res.status(500).json({ ok: false, error: 'Unable to process the verification request right now.' });
    }
    if (target && !target.emailVerified && !target.suspended) {
        try {
            const delivery = await sendEmailVerificationForUser(target);
            if (!delivery.accepted) {
                logAudit(maskEmail(cleanEmail), 'auth.verification_email_failed', 'Verification email delivery failed');
            }
        }
        catch (error) {
            logServerError('[Resend Verification Email Error]', error);
            logAudit(maskEmail(cleanEmail), 'auth.verification_email_failed', 'Verification email delivery failed');
        }
    }
    else {
        logAudit('System', 'auth.verification_noop', 'Verification request had no actionable unverified account');
    }
    // Do not reveal account existence or delivery success through this endpoint.
    return res.json({
        ok: true,
        message: 'If an unverified account exists for that email, a verification link may have been sent. If you do not receive it, try again later.',
    });
});
app.post('/api/auth/login', rateLimit({ max: 10 }), async (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Email and password are required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
    }
    if (!isValidEmailAddress(cleanEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length > 1024) {
        return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!(await verifyTurnstileToken(req, res, 'login'))) {
        return;
    }
    let user = null;
    if (isDbConfigured) {
        try {
            const result = await query('SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]);
            if (result.rows.length === 0) {
                logAudit(maskEmail(cleanEmail), 'auth.login_failed', 'Account not found');
                return res.status(401).json({ error: 'Invalid email or password.' });
            }
            const row = result.rows[0];
            const isMatch = await verifyPassword(password, row.password_hash);
            if (!isMatch) {
                logAudit(maskEmail(cleanEmail), 'auth.login_failed', 'Incorrect password');
                return res.status(401).json({ error: 'Invalid email or password.' });
            }
            if (!row.email_verified_at && !row.google_id) {
                return res.status(403).json({
                    error: 'Please verify your email before signing in. Check your inbox or request a new verification link.',
                    code: 'EMAIL_VERIFICATION_REQUIRED',
                });
            }
            if (row.suspended) {
                logAudit(maskEmail(cleanEmail), 'auth.login_blocked', 'Account suspended');
                return res.status(403).json({ error: 'This account has been suspended. Please contact support.' });
            }
            user = {
                id: row.id,
                name: row.name,
                email: row.email,
                phone: row.phone,
                age: row.age,
                role: row.role,
                tokenBalance: row.token_balance,
                suspended: Boolean(row.suspended),
                googleId: row.google_id,
                avatarUrl: row.avatar_url,
                referralCode: row.referral_code,
                emailVerified: Boolean(row.email_verified_at || row.google_id),
                createdAt: new Date(row.created_at).toISOString(),
                passwordHash: row.password_hash,
            };
        }
        catch (err) {
            logServerError('[Login DB Error]', err);
            return res.status(500).json({ error: 'Database error processing login.' });
        }
    }
    else {
        const memUser = MEMORY_USERS.find((u) => u.email.toLowerCase() === cleanEmail);
        if (!memUser) {
            logAudit(maskEmail(cleanEmail), 'auth.login_failed', 'Account not found');
            return res.status(401).json({ error: 'Invalid email or password.' });
        }
        const isMatch = await verifyPassword(password, memUser.passwordHash);
        if (!isMatch) {
            logAudit(maskEmail(cleanEmail), 'auth.login_failed', 'Incorrect password');
            return res.status(401).json({ error: 'Invalid email or password.' });
        }
        if (!memUser.emailVerified && !memUser.googleId) {
            return res.status(403).json({ error: 'Please verify your email before signing in.', code: 'EMAIL_VERIFICATION_REQUIRED' });
        }
        if (memUser.suspended) {
            logAudit(maskEmail(cleanEmail), 'auth.login_blocked', 'Account suspended');
            return res.status(403).json({ error: 'This account has been suspended. Please contact support.' });
        }
        user = memUser;
    }
    if (!user)
        return res.status(500).json({ error: 'Unable to establish account session.' });
    // Create persistent session
    await ensureUserReferralCode(user);
    await createUserSession(user, req, res);
    logAudit(maskEmail(cleanEmail), 'auth.login_success', `Role: ${user.role}`);
    const { passwordHash: _, ...publicUser } = user;
    return res.json({
        ok: true,
        user: publicUser,
    });
});
app.post('/api/auth/logout', async (req, res) => {
    const rawToken = req.cookies[SESSION_COOKIE] ||
        (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null);
    if (rawToken) {
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const mem = MEMORY_SESSIONS.get(tokenHash);
        if (mem)
            mem.revoked = true;
        if (isDbConfigured) {
            try {
                await query('UPDATE user_sessions SET revoked = true WHERE token_hash = $1', [tokenHash]);
            }
            catch {
                // Ignore DB revocation error on logout
            }
        }
    }
    clearSessionCookie(res, req);
    return res.json({ ok: true, message: 'Logged out successfully.' });
});
app.get('/api/auth/me', async (req, res) => {
    const user = await resolveAuthUser(req);
    if (!user) {
        if (req.cookies?.[SESSION_COOKIE]) {
            clearSessionCookie(res, req);
        }
        return res.status(200).json({ ok: false, authenticated: false, user: null });
    }
    await ensureUserReferralCode(user);
    const { passwordHash: _, ...publicUser } = user;
    return res.json({ ok: true, authenticated: true, user: publicUser });
});
app.patch('/api/auth/profile', requireAuth, async (req, res) => {
    const user = req.user;
    const { name, phone, age } = req.body || {};
    const cleanName = typeof name === 'string' ? name.trim() : user.name;
    if (cleanName.length < 2 || cleanName.length > 120) {
        return res.status(400).json({ error: 'Full name must be between 2 and 120 characters.' });
    }
    const cleanPhone = phone === undefined ? user.phone || null : typeof phone === 'string' ? phone.trim().slice(0, 40) || null : null;
    let cleanAge = user.age ?? null;
    if (age !== undefined) {
        if (age === null || age === '')
            cleanAge = null;
        else if (Number.isInteger(Number(age)) && Number(age) >= 0 && Number(age) <= 120)
            cleanAge = Number(age);
        else
            return res.status(400).json({ error: 'Age must be between 0 and 120.' });
    }
    if (isDbConfigured) {
        await query('UPDATE users SET name = $1, phone = $2, age = $3 WHERE id = $4', [cleanName, cleanPhone, cleanAge, user.id]);
    }
    else {
        const memoryUser = MEMORY_USERS.find((candidate) => candidate.id === user.id);
        if (memoryUser)
            Object.assign(memoryUser, { name: cleanName, phone: cleanPhone, age: cleanAge });
    }
    Object.assign(user, { name: cleanName, phone: cleanPhone, age: cleanAge });
    const { passwordHash: _, ...publicUser } = user;
    return res.json({ ok: true, user: publicUser, message: 'Profile updated successfully.' });
});
app.get('/api/notifications', requireAuth, async (req, res) => {
    const user = req.user;
    if (isDbConfigured) {
        const result = await query('SELECT id, title, body, read, project_id, created_at FROM user_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [user.id]);
        return res.json({
            ok: true,
            notifications: result.rows.map((row) => ({
                id: row.id, userId: user.id, title: row.title, body: row.body, read: Boolean(row.read),
                projectId: row.project_id, createdAt: new Date(row.created_at).toISOString(),
            })),
        });
    }
    return res.json({ ok: true, notifications: MEMORY_NOTIFICATIONS.filter((item) => item.userId === user.id) });
});
app.patch('/api/notifications/read-all', requireAuth, async (req, res) => {
    const user = req.user;
    if (isDbConfigured) {
        await query('UPDATE user_notifications SET read = true WHERE user_id = $1', [user.id]);
    }
    else {
        for (const item of MEMORY_NOTIFICATIONS)
            if (item.userId === user.id)
                item.read = true;
    }
    return res.json({ ok: true, message: 'All notifications marked as read.' });
});
async function issuePasswordReset(target) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const resetId = `rst_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const resetUrl = `${resolveResetFrontendOrigin()}/reset-password?token=${encodeURIComponent(rawToken)}`;
    let dbClient = null;
    let transactionOpen = false;
    let memoryChanged = false;
    const previousMemory = new Map();
    const restoreMemory = () => {
        if (!memoryChanged)
            return;
        for (const [hash, usedAt] of previousMemory) {
            const existing = MEMORY_PASSWORD_RESETS.get(hash);
            if (existing)
                existing.usedAt = usedAt;
        }
        MEMORY_PASSWORD_RESETS.delete(tokenHash);
    };
    try {
        if (isDbConfigured) {
            if (!pool)
                return { accepted: false, errorReason: 'database_unavailable' };
            dbClient = await pool.connect();
            await dbClient.query('BEGIN');
            transactionOpen = true;
            await dbClient.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`password-reset:${target.id}`]);
            await dbClient.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [target.id]);
            await dbClient.query('INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [resetId, target.id, tokenHash, expiresAt.toISOString()]);
        }
        const now = new Date().toISOString();
        for (const existing of MEMORY_PASSWORD_RESETS.values()) {
            if (existing.userId === target.id && !existing.usedAt) {
                previousMemory.set(existing.tokenHash, existing.usedAt);
                existing.usedAt = now;
            }
        }
        MEMORY_PASSWORD_RESETS.set(tokenHash, {
            id: resetId, userId: target.id, tokenHash, expiresAt: expiresAt.getTime(), usedAt: null,
        });
        memoryChanged = true;
        const result = await sendPasswordResetEmail(target.email, target.name, resetUrl);
        if (dbClient && transactionOpen) {
            if (result.accepted) {
                await dbClient.query('COMMIT');
            }
            else {
                await dbClient.query('ROLLBACK');
            }
            transactionOpen = false;
        }
        if (!result.accepted)
            restoreMemory();
        return result;
    }
    catch (error) {
        if (dbClient && transactionOpen)
            await dbClient.query('ROLLBACK').catch(() => { });
        restoreMemory();
        throw error;
    }
    finally {
        dbClient?.release();
    }
}
/**
 * Password recovery request endpoint.
 * Strictly requires a configured SMTP email provider before claiming an email was sent.
 * Never returns reset tokens in API responses and never exposes whether an email is registered.
 */
async function handleForgotPassword(req, res) {
    const { email } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!isValidEmailAddress(cleanEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!(await verifyTurnstileToken(req, res, 'forgot_password')))
        return;
    if (!getSmtpConfig().configured) {
        logAudit('System', 'auth.password_reset_unconfigured', 'Password reset requested while SMTP email service is unconfigured');
        return res.status(503).json({
            ok: false,
            emailDispatched: false,
            code: 'EMAIL_SERVICE_UNCONFIGURED',
            error: 'Password reset email service is not configured on the server. Please configure the email provider.',
        });
    }
    let targetUser = null;
    try {
        if (isDbConfigured) {
            const result = await query('SELECT id, name, email, suspended FROM users WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]);
            targetUser = result.rows[0] || null;
        }
        else {
            const memUser = MEMORY_USERS.find((user) => user.email.toLowerCase() === cleanEmail);
            if (memUser) {
                targetUser = { id: memUser.id, name: memUser.name, email: memUser.email, suspended: memUser.suspended };
            }
        }
    }
    catch (error) {
        logServerError('[Password Reset Lookup Error]', error);
        return res.status(500).json({ ok: false, error: 'Server error processing password reset request.' });
    }
    if (targetUser && !targetUser.suspended) {
        try {
            const delivery = await issuePasswordReset(targetUser);
            if (!delivery.accepted) {
                logAudit(maskEmail(cleanEmail), 'auth.password_reset_email_failed', 'Password reset email delivery failed');
            }
        }
        catch (error) {
            logServerError('[Password Reset Email Error]', error);
            logAudit(maskEmail(cleanEmail), 'auth.password_reset_email_failed', 'Password reset email delivery failed');
        }
    }
    else {
        logAudit('System', 'auth.password_reset_noop', 'Password reset requested for non-existent or suspended email');
    }
    // A null delivery flag deliberately avoids revealing account existence. The
    // request is accepted even when delivery fails; the user is told to retry.
    return res.json({
        ok: true,
        emailDispatched: null,
        message: 'If an account with that email exists, password reset instructions may be sent. Check your inbox; if you do not receive them, try again later.',
    });
}
app.post('/api/auth/forgot', rateLimit({ max: 5 }), handleForgotPassword);
app.post('/api/auth/forgot-password', rateLimit({ max: 5 }), handleForgotPassword);
async function handleResetPassword(req, res) {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword = typeof req.body?.password === 'string'
        ? req.body.password
        : typeof req.body?.newPassword === 'string'
            ? req.body.newPassword
            : '';
    if (!rawToken || !newPassword || newPassword.length < 8) {
        return res.status(400).json({ error: 'Valid token and a new password of at least 8 characters are required.' });
    }
    if (newPassword.length > 1024) {
        return res.status(400).json({ error: 'Password exceeds maximum permitted length.' });
    }
    if (!(await verifyTurnstileToken(req, res, 'reset_password'))) {
        return;
    }
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    if (isDbConfigured && pool) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const rRes = await client.query('SELECT * FROM password_resets WHERE token_hash = $1 FOR UPDATE', [tokenHash]);
            if (rRes.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Invalid or unrecognized password reset token.' });
            }
            const resetRow = rRes.rows[0];
            if (resetRow.used_at) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'This password reset token has already been used.' });
            }
            if (new Date(resetRow.expires_at).getTime() < Date.now()) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'This password reset token has expired.' });
            }
            const pwHash = await hashPassword(newPassword);
            await client.query('UPDATE users SET password_hash = $1, email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = $2', [pwHash, resetRow.user_id]);
            await client.query('UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [resetRow.user_id]);
            await client.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [resetRow.user_id]);
            // Security measure: Revoke all existing active sessions when password is reset
            await client.query('UPDATE user_sessions SET revoked = true WHERE user_id = $1', [resetRow.user_id]);
            await client.query('COMMIT');
            // Sync in-memory caches
            const memReset = MEMORY_PASSWORD_RESETS.get(tokenHash);
            if (memReset)
                memReset.usedAt = new Date().toISOString();
            const memUser = MEMORY_USERS.find((u) => u.id === resetRow.user_id);
            if (memUser) {
                memUser.passwordHash = pwHash;
                memUser.emailVerified = true;
            }
            for (const sess of MEMORY_SESSIONS.values()) {
                if (sess.userId === resetRow.user_id)
                    sess.revoked = true;
            }
            logAudit(resetRow.user_id, 'auth.password_reset_success', 'Password reset completed; active sessions revoked');
            return res.json({
                ok: true,
                message: 'Your password has been updated successfully. You can now log in.',
            });
        }
        catch (err) {
            await client.query('ROLLBACK');
            logServerError('[Password Reset Error]', err);
            return res.status(500).json({ error: 'Server error processing password reset.' });
        }
        finally {
            client.release();
        }
    }
    // In-memory mode when DATABASE_URL is not configured
    const memReset = MEMORY_PASSWORD_RESETS.get(tokenHash);
    if (!memReset) {
        return res.status(400).json({ error: 'Invalid or unrecognized password reset token.' });
    }
    if (memReset.usedAt) {
        return res.status(400).json({ error: 'This password reset token has already been used.' });
    }
    if (memReset.expiresAt < Date.now()) {
        return res.status(400).json({ error: 'This password reset token has expired.' });
    }
    const memUser = MEMORY_USERS.find((u) => u.id === memReset.userId);
    if (!memUser) {
        return res.status(400).json({ error: 'Account associated with this reset token was not found.' });
    }
    const pwHash = await hashPassword(newPassword);
    memUser.passwordHash = pwHash;
    memUser.emailVerified = true;
    const nowIso = new Date().toISOString();
    memReset.usedAt = nowIso;
    for (const r of MEMORY_PASSWORD_RESETS.values()) {
        if (r.userId === memUser.id && !r.usedAt) {
            r.usedAt = nowIso;
        }
    }
    for (const sess of MEMORY_SESSIONS.values()) {
        if (sess.userId === memUser.id) {
            sess.revoked = true;
        }
    }
    logAudit(memUser.id, 'auth.password_reset_success', 'Password reset completed; active sessions revoked');
    return res.json({
        ok: true,
        message: 'Your password has been updated successfully. You can now log in.',
    });
}
app.post('/api/auth/reset', rateLimit({ max: 10 }), handleResetPassword);
app.post('/api/auth/reset-password', rateLimit({ max: 10 }), handleResetPassword);
app.get('/api/auth/reset/validate', async (req, res) => {
    const rawToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!rawToken) {
        return res.status(400).json({
            ok: false,
            valid: false,
            reason: 'missing',
            error: 'Reset token is required.',
        });
    }
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    if (isDbConfigured) {
        try {
            const rRes = await query('SELECT expires_at, used_at FROM password_resets WHERE token_hash = $1 LIMIT 1', [tokenHash]);
            if (rRes.rows.length === 0) {
                return res.status(400).json({
                    ok: false,
                    valid: false,
                    reason: 'invalid',
                    error: 'Invalid or unrecognized password reset token.',
                });
            }
            const row = rRes.rows[0];
            if (row.used_at) {
                return res.status(400).json({
                    ok: false,
                    valid: false,
                    reason: 'used',
                    error: 'This password reset token has already been used.',
                });
            }
            if (new Date(row.expires_at).getTime() < Date.now()) {
                return res.status(400).json({
                    ok: false,
                    valid: false,
                    reason: 'expired',
                    error: 'This password reset token has expired.',
                });
            }
            return res.json({ ok: true, valid: true });
        }
        catch {
            return res.status(500).json({
                ok: false,
                valid: false,
                reason: 'server_error',
                error: 'Unable to validate password reset token.',
            });
        }
    }
    const memReset = MEMORY_PASSWORD_RESETS.get(tokenHash);
    if (!memReset) {
        return res.status(400).json({
            ok: false,
            valid: false,
            reason: 'invalid',
            error: 'Invalid or unrecognized password reset token.',
        });
    }
    if (memReset.usedAt) {
        return res.status(400).json({
            ok: false,
            valid: false,
            reason: 'used',
            error: 'This password reset token has already been used.',
        });
    }
    if (memReset.expiresAt < Date.now()) {
        return res.status(400).json({
            ok: false,
            valid: false,
            reason: 'expired',
            error: 'This password reset token has expired.',
        });
    }
    return res.json({ ok: true, valid: true });
});
app.post('/api/auth/change-password', requireAuth, rateLimit({ max: 10 }), async (req, res) => {
    const user = req.user;
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || typeof currentPassword !== 'string' || !newPassword || typeof newPassword !== 'string') {
        return res.status(400).json({ error: 'Current password and new password are required.' });
    }
    if (newPassword.length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    }
    if (newPassword.length > 1024) {
        return res.status(400).json({ error: 'New password exceeds maximum permitted length.' });
    }
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    const pwHash = await hashPassword(newPassword);
    const rawSessionToken = req.cookies[SESSION_COOKIE] || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '');
    const currentSessionHash = rawSessionToken ? crypto.createHash('sha256').update(rawSessionToken).digest('hex') : '';
    if (isDbConfigured && pool) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [pwHash, user.id]);
            await client.query('UPDATE user_sessions SET revoked = true WHERE user_id = $1 AND token_hash <> $2', [user.id, currentSessionHash]);
            await client.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
            await client.query('COMMIT');
        }
        catch (err) {
            await client.query('ROLLBACK').catch(() => { });
            logServerError('[Change Password DB Error]', err);
            return res.status(500).json({ error: 'Failed to update password.' });
        }
        finally {
            client.release();
        }
    }
    const memUser = MEMORY_USERS.find((u) => u.id === user.id);
    if (memUser)
        memUser.passwordHash = pwHash;
    for (const [hash, session] of MEMORY_SESSIONS.entries()) {
        if (session.userId === user.id && hash !== currentSessionHash)
            session.revoked = true;
    }
    logAudit(user.id, 'user.password_change', 'Password updated from account settings');
    return res.json({ ok: true, message: 'Password updated successfully.' });
});
/* -------------------------------------------------------------------------- */
/*                               PROJECTS                                     */
/* -------------------------------------------------------------------------- */
app.get('/api/projects', async (req, res) => {
    const user = await resolveAuthUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Authentication required.' });
    }
    if (isDbConfigured) {
        try {
            const q = user.role === 'admin'
                ? `SELECT p.*, COALESCE(
               json_agg(
                 json_build_object(
                   'id', u.id,
                   'authorName', u.author_name,
                   'authorRole', u.author_role,
                   'message', u.message,
                   'createdAt', u.created_at
                 ) ORDER BY u.created_at ASC
               ) FILTER (WHERE u.id IS NOT NULL),
               '[]'::json
             ) AS updates
             FROM projects p
             LEFT JOIN project_updates u ON u.project_id = p.id
             GROUP BY p.id
             ORDER BY p.created_at DESC`
                : `SELECT p.*, COALESCE(
               json_agg(
                 json_build_object(
                   'id', u.id,
                   'authorName', u.author_name,
                   'authorRole', u.author_role,
                   'message', u.message,
                   'createdAt', u.created_at
                 ) ORDER BY u.created_at ASC
               ) FILTER (WHERE u.id IS NOT NULL),
               '[]'::json
             ) AS updates
             FROM projects p
             LEFT JOIN project_updates u ON u.project_id = p.id
             WHERE p.client_id = $1
             GROUP BY p.id
             ORDER BY p.created_at DESC`;
            const params = user.role === 'admin' ? [] : [user.id];
            const result = await query(q, params);
            const projects = result.rows.map((row) => ({
                id: row.id,
                projectId: row.project_id,
                clientId: row.client_id,
                clientName: row.client_name,
                clientEmail: row.client_email,
                clientPhone: row.client_phone,
                age: row.age,
                service: row.service,
                title: row.title,
                description: row.description,
                requirements: row.requirements,
                budget: row.budget,
                deadline: row.deadline,
                references: row.references_text,
                attachments: row.attachments || [],
                extra: row.extra || {},
                status: row.status,
                progress: row.progress,
                tokenCharged: row.token_charged,
                createdAt: new Date(row.created_at).toISOString(),
                updatedAt: new Date(row.updated_at).toISOString(),
                updates: (row.updates || []).map((u) => ({
                    ...u,
                    createdAt: new Date(u.createdAt).toISOString(),
                })),
            }));
            return res.json({ ok: true, projects });
        }
        catch (err) {
            logServerError('[Projects Query DB Error]', err);
            if (process.env.NODE_ENV === 'production') {
                return res.status(503).json({ ok: false, error: 'Projects are temporarily unavailable.' });
            }
        }
    }
    const userProjects = user.role === 'admin'
        ? MEMORY_PROJECTS
        : MEMORY_PROJECTS.filter((p) => p.clientId === user.id);
    return res.json({ ok: true, projects: userProjects });
});
app.post('/api/projects', rateLimit({ max: 10 }), async (req, res) => {
    const body = req.body || {};
    const user = await resolveAuthUser(req);
    const clientName = user ? user.name : String(body.name || '').trim();
    const clientEmail = user ? user.email : String(body.email || '').trim().toLowerCase();
    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const service = String(body.service || 'website-development').trim();
    if (!clientName || clientName.length < 2 || clientName.length > 120) {
        return res.status(400).json({ error: 'Full name must be between 2 and 120 characters.' });
    }
    if (!clientEmail || clientEmail.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
        return res.status(400).json({ error: 'A valid email address is required.' });
    }
    if (!title || title.length < 3 || title.length > 255) {
        return res.status(400).json({ error: 'Project title must be between 3 and 255 characters.' });
    }
    if (!description || description.length < 15) {
        return res.status(400).json({ error: 'Please describe your project (minimum 15 characters).' });
    }
    if (description.length > 20000) {
        return res.status(400).json({ error: 'Project description is too long.' });
    }
    if (service.length > 80) {
        return res.status(400).json({ error: 'Invalid service selection.' });
    }
    const attachmentValidation = validateProjectAttachments(body.attachments);
    if (attachmentValidation.error)
        return res.status(400).json({ error: attachmentValidation.error });
    const now = new Date().toISOString();
    const projectId = generateProjectId();
    // A stable internal ID makes an identical retry idempotent without trusting a
    // browser-supplied ID or adding another client-controlled credential.
    const submissionHash = crypto.createHash('sha256').update(JSON.stringify({
        userId: user?.id || null,
        email: clientEmail,
        body,
    })).digest('hex');
    const id = `proj_${submissionHash.slice(0, 48)}`;
    const updateId = `upd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const newProject = {
        id,
        projectId,
        // Never trust a clientId submitted in the request body; derive it from the validated session.
        clientId: user?.id || null,
        clientName,
        clientEmail,
        clientPhone: body.phone ? String(body.phone).trim().slice(0, 40) : null,
        age: body.age && Number.isInteger(Number(body.age)) && Number(body.age) >= 0 && Number(body.age) <= 120 ? Number(body.age) : null,
        service,
        title,
        description,
        requirements: body.requirements ? String(body.requirements).trim().slice(0, 20000) : null,
        budget: body.budget ? String(body.budget).trim().slice(0, 80) : "Custom — Let's Discuss",
        deadline: body.deadline ? String(body.deadline).trim().slice(0, 80) : null,
        references: body.references ? String(body.references).trim().slice(0, 2000) : null,
        attachments: attachmentValidation.attachments,
        extra: body.extra && typeof body.extra === 'object' && !Array.isArray(body.extra) ? body.extra : {},
        status: 'submitted',
        progress: 0,
        tokenCharged: 0,
        createdAt: now,
        updatedAt: now,
        updates: [
            {
                id: updateId,
                authorName: 'The Creators Intake',
                authorRole: 'admin',
                message: 'Project brief received. Our team will review your specifications.',
                createdAt: now,
            },
        ],
    };
    const signedReferral = verifyReferralCookie(req.cookies[REFERRAL_COOKIE]);
    let attributedReferrer = null;
    if (isDbConfigured && pool) {
        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [id]);
            const existingSubmission = await client.query('SELECT id, project_id, client_id FROM projects WHERE id = $1', [id]);
            const duplicate = existingSubmission.rows[0];
            if (duplicate) {
                if ((duplicate.client_id && !user) || (duplicate.client_id && user && duplicate.client_id !== user.id && user.role !== 'admin')) {
                    await client.query('ROLLBACK');
                    return res.status(409).json({ ok: false, error: 'This project request has already been claimed.' });
                }
                await client.query('ROLLBACK');
                return res.json({
                    ok: true,
                    projectId: duplicate.project_id,
                    project: { ...newProject, id: duplicate.id, projectId: duplicate.project_id },
                    referralAttributed: false,
                    claimEmailSent: null,
                    duplicate: true,
                    message: `Project request ${duplicate.project_id} was already received.`,
                });
            }
            // Server-side referral attribution check (tamper-resistant, no self-referral, no claiming existing clients, serialized against concurrent duplicate submissions)
            if (signedReferral) {
                // Acquire transaction-scoped advisory locks on normalized client identity to prevent concurrent race attribution
                const lockKeys = new Set([`ref_client_email:${clientEmail.toLowerCase()}`]);
                if (newProject.clientId) {
                    lockKeys.add(`ref_client_id:${newProject.clientId}`);
                }
                if (user?.email) {
                    lockKeys.add(`ref_user_email:${user.email.toLowerCase()}`);
                }
                for (const lockKey of Array.from(lockKeys).sort()) {
                    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
                }
                const refUserRes = await client.query('SELECT id, email, referral_code, suspended FROM users WHERE id = $1 AND UPPER(referral_code) = $2 LIMIT 1', [signedReferral.referrerId, signedReferral.code.toUpperCase()]);
                if (refUserRes.rows.length > 0) {
                    const referrer = refUserRes.rows[0];
                    const isSelfById = Boolean(newProject.clientId && referrer.id === newProject.clientId);
                    const isSelfByEmail = referrer.email.toLowerCase() === clientEmail.toLowerCase() ||
                        (user?.email ? referrer.email.toLowerCase() === user.email.toLowerCase() : false);
                    if (!referrer.suspended && !isSelfById && !isSelfByEmail) {
                        const authUserEmail = user?.email ? user.email.toLowerCase() : null;
                        // Check whether this client (by user ID, submitted email, or session email) already has prior projects or prior referral attribution
                        const priorProjectsRes = await client.query(`SELECT COUNT(*) AS cnt FROM projects
               WHERE (client_id = $1 AND $1 IS NOT NULL)
                  OR LOWER(client_email) = LOWER($2)
                  OR ($3::text IS NOT NULL AND LOWER(client_email) = LOWER($3))`, [newProject.clientId, clientEmail, authUserEmail]);
                        const priorProjectsCount = parseInt(priorProjectsRes.rows[0]?.cnt || '0', 10);
                        const priorReferralsRes = await client.query(`SELECT COUNT(*) AS cnt FROM referrals
               WHERE (client_user_id = $1 AND $1 IS NOT NULL)
                  OR LOWER(client_email) = LOWER($2)
                  OR ($3::text IS NOT NULL AND LOWER(client_email) = LOWER($3))`, [newProject.clientId, clientEmail, authUserEmail]);
                        const priorReferralsCount = parseInt(priorReferralsRes.rows[0]?.cnt || '0', 10);
                        // Check if a registered user account existed before the referral link was visited (with 5-min clock buffer)
                        let isPreExistingUserAccount = false;
                        if (user?.createdAt) {
                            const userCreatedMs = new Date(user.createdAt).getTime();
                            if (userCreatedMs < signedReferral.iat - 5 * 60 * 1000) {
                                isPreExistingUserAccount = true;
                            }
                        }
                        const existingAccountByEmail = await client.query('SELECT created_at FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [clientEmail]);
                        if (existingAccountByEmail.rows.length > 0) {
                            const acctCreatedMs = new Date(existingAccountByEmail.rows[0].created_at).getTime();
                            if (acctCreatedMs < signedReferral.iat - 5 * 60 * 1000) {
                                isPreExistingUserAccount = true;
                            }
                        }
                        if (priorProjectsCount === 0 && priorReferralsCount === 0 && !isPreExistingUserAccount) {
                            attributedReferrer = {
                                id: referrer.id,
                                email: referrer.email,
                                code: referrer.referral_code,
                            };
                            newProject.referredByUserId = referrer.id;
                            newProject.referralCodeUsed = referrer.referral_code;
                        }
                    }
                }
            }
            await client.query(`INSERT INTO projects (
           id, project_id, client_id, client_name, client_email, client_phone, age,
           service, title, description, requirements, budget, deadline, references_text,
           attachments, extra, status, progress, token_charged, referred_by_user_id, referral_code_used
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb, $17, $18, $19, $20, $21)`, [
                id,
                projectId,
                newProject.clientId,
                clientName,
                clientEmail,
                newProject.clientPhone,
                newProject.age,
                service,
                title,
                description,
                newProject.requirements,
                newProject.budget,
                newProject.deadline,
                newProject.references,
                JSON.stringify(newProject.attachments),
                JSON.stringify(newProject.extra),
                newProject.status,
                newProject.progress,
                newProject.tokenCharged,
                newProject.referredByUserId || null,
                newProject.referralCodeUsed || null,
            ]);
            await client.query(`INSERT INTO project_updates (id, project_id, author_name, author_role, message)
         VALUES ($1, $2, $3, $4, $5)`, [updateId, id, newProject.updates[0].authorName, newProject.updates[0].authorRole, newProject.updates[0].message]);
            if (attributedReferrer) {
                const referralId = `ref_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
                await client.query(`INSERT INTO referrals (
             id, referrer_user_id, referral_code, project_id, project_public_id,
             client_user_id, client_name, client_email,
             eligible_payment_amount, commission_rate, commission_amount, currency, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, 0, 'INR', 'pending')
           ON CONFLICT (project_id) DO NOTHING`, [
                    referralId,
                    attributedReferrer.id,
                    attributedReferrer.code,
                    id,
                    projectId,
                    newProject.clientId,
                    clientName,
                    clientEmail,
                    COMMISSION_RATE,
                ]);
                const refNotifId = `notif_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
                await client.query(`INSERT INTO user_notifications (id, user_id, title, body, project_id)
           VALUES ($1, $2, $3, $4, $5)`, [
                    refNotifId,
                    attributedReferrer.id,
                    'New Referred Project Request Attributed',
                    `Project ${projectId} (${service}) was submitted via your referral link (${attributedReferrer.code}). Your 10% commission will be calculated and unlocked once the client completes an eligible project payment.`,
                    projectId,
                ]);
            }
            await client.query('COMMIT');
        }
        catch (err) {
            if (client) {
                try {
                    await client.query('ROLLBACK');
                }
                catch { /* preserve original database error */ }
            }
            logServerError('[Project Submission DB Error]', err);
            return res.status(503).json({ error: 'Project request could not be saved right now. Please try again shortly.' });
        }
        finally {
            client?.release();
        }
    }
    else if (process.env.NODE_ENV === 'production') {
        return res.status(503).json({ error: 'Project submission is temporarily unavailable because persistent storage is not configured.' });
    }
    else {
        // Development-only fallback; do not use volatile memory as production persistence.
        const duplicate = MEMORY_PROJECTS.find((project) => project.id === id);
        if (duplicate) {
            if ((duplicate.clientId && !user) || (duplicate.clientId && user && duplicate.clientId !== user.id && user.role !== 'admin')) {
                return res.status(409).json({ ok: false, error: 'This project request has already been claimed.' });
            }
            return res.json({
                ok: true,
                projectId: duplicate.projectId,
                project: duplicate,
                referralAttributed: false,
                claimEmailSent: null,
                duplicate: true,
                message: `Project request ${duplicate.projectId} was already received.`,
            });
        }
        MEMORY_PROJECTS.unshift(newProject);
    }
    let claimEmailSent = null;
    if (!user) {
        try {
            const claimDelivery = await issueProjectClaim({
                id: newProject.id,
                projectId: newProject.projectId,
                clientEmail: newProject.clientEmail,
                clientName: newProject.clientName,
            });
            claimEmailSent = claimDelivery.accepted;
            if (!claimDelivery.accepted) {
                logAudit(maskEmail(clientEmail), 'project.claim_email_failed', `Project ${projectId} remains unclaimed`);
            }
        }
        catch (error) {
            claimEmailSent = false;
            logServerError('[Project Claim Email Error]', error);
            logAudit(maskEmail(clientEmail), 'project.claim_email_failed', `Project ${projectId} remains unclaimed`);
        }
    }
    logAudit(clientEmail, 'project.submit', `${projectId} (${service}) — ${title}`);
    if (attributedReferrer) {
        clearReferralCookie(res, req);
        logAudit(clientEmail, 'referral.project_attributed', `Project ${projectId} attributed to referrer ${attributedReferrer.email} (${attributedReferrer.code})`);
    }
    return res.status(201).json({
        ok: true,
        projectId,
        project: newProject,
        referralAttributed: Boolean(attributedReferrer),
        claimEmailSent,
        duplicate: false,
        message: user
            ? `Project request ${projectId} received successfully.`
            : claimEmailSent
                ? `Project request ${projectId} received. Check your email for a secure claim link.`
                : `Project request ${projectId} received, but the claim email could not be sent. Request a new claim link later.`,
    });
});
app.post('/api/projects/claim-request', rateLimit({ max: 5 }), async (req, res) => {
    const projectKey = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    if (!projectKey)
        return res.status(400).json({ error: 'A project ID is required.' });
    const publicId = projectKey.toUpperCase();
    let target = null;
    if (isDbConfigured) {
        const result = await query(`SELECT id, project_id, client_email, client_name FROM projects
       WHERE (id = $1 OR project_id = $2) AND client_id IS NULL LIMIT 1`, [projectKey, publicId]);
        const row = result.rows[0];
        if (row)
            target = { id: row.id, projectId: row.project_id, clientEmail: row.client_email, clientName: row.client_name };
    }
    else {
        const project = MEMORY_PROJECTS.find((item) => !item.clientId && (item.id === projectKey || item.projectId === publicId));
        if (project)
            target = { id: project.id, projectId: project.projectId, clientEmail: project.clientEmail, clientName: project.clientName };
    }
    if (target) {
        try {
            const delivery = await issueProjectClaim(target);
            if (!delivery.accepted) {
                return res.status(502).json({ ok: false, error: 'Unable to send a new claim link. Please try again later.' });
            }
        }
        catch {
            return res.status(502).json({ ok: false, error: 'Unable to send a new claim link. Please try again later.' });
        }
    }
    return res.json({ ok: true, message: 'If the project is available to claim, a secure link has been sent to its email address.' });
});
app.post('/api/projects/claim', requireAuth, rateLimit({ max: 10 }), async (req, res) => {
    const user = req.user;
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken || rawToken.length > 2048)
        return res.status(400).json({ error: 'A valid project claim token is required.' });
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    if (isDbConfigured && pool) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const result = await client.query(`SELECT id, project_id, client_id, client_email, claim_expires_at, claim_used_at
         FROM projects WHERE claim_token_hash = $1 FOR UPDATE`, [tokenHash]);
            const project = result.rows[0];
            if (!project || project.client_id || project.claim_used_at || !project.claim_expires_at ||
                new Date(project.claim_expires_at).getTime() < Date.now()) {
                await client.query('ROLLBACK');
                return res.status(400).json({ ok: false, error: 'This project claim link is invalid, used, or expired.' });
            }
            if (project.client_email.toLowerCase() !== user.email.toLowerCase()) {
                await client.query('ROLLBACK');
                return res.status(403).json({ ok: false, error: 'Sign in with the email address used for this project.' });
            }
            const updated = await client.query('UPDATE projects SET client_id = $1, claim_used_at = NOW() WHERE id = $2 AND client_id IS NULL', [user.id, project.id]);
            if (updated.rowCount !== 1) {
                await client.query('ROLLBACK');
                return res.status(409).json({ ok: false, error: 'This project has already been claimed.' });
            }
            await client.query('UPDATE referrals SET client_user_id = $1 WHERE project_id = $2 AND client_user_id IS NULL', [user.id, project.id]);
            await client.query('COMMIT');
            return res.json({ ok: true, claimed: true, projectId: project.project_id });
        }
        catch (error) {
            await client.query('ROLLBACK').catch(() => { });
            logServerError('[Project Claim DB Error]', error);
            return res.status(500).json({ ok: false, error: 'Unable to claim this project right now.' });
        }
        finally {
            client.release();
        }
    }
    if (process.env.NODE_ENV === 'production')
        return res.status(503).json({ error: 'Persistent storage is unavailable.' });
    const claim = MEMORY_PROJECT_CLAIMS.get(tokenHash);
    const project = claim ? MEMORY_PROJECTS.find((item) => item.id === claim.projectId) : undefined;
    if (!claim || !project || claim.usedAt || claim.expiresAt < Date.now() || project.clientId) {
        return res.status(400).json({ ok: false, error: 'This project claim link is invalid, used, or expired.' });
    }
    if (project.clientEmail.toLowerCase() !== user.email.toLowerCase()) {
        return res.status(403).json({ ok: false, error: 'Sign in with the email address used for this project.' });
    }
    project.clientId = user.id;
    claim.usedAt = new Date().toISOString();
    return res.json({ ok: true, claimed: true, projectId: project.projectId });
});
app.get('/api/projects/:id', async (req, res) => {
    const user = await resolveAuthUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Authentication required.' });
    }
    const pId = req.params.id?.toUpperCase();
    if (isDbConfigured) {
        try {
            const result = await query(`SELECT p.*, COALESCE(
           json_agg(
             json_build_object(
               'id', u.id,
               'authorName', u.author_name,
               'authorRole', u.author_role,
               'message', u.message,
               'createdAt', u.created_at
             ) ORDER BY u.created_at ASC
           ) FILTER (WHERE u.id IS NOT NULL),
           '[]'::json
         ) AS updates
         FROM projects p
         LEFT JOIN project_updates u ON u.project_id = p.id
         WHERE (p.id = $1 OR p.project_id = $2)
         GROUP BY p.id`, [req.params.id, pId]);
            if (result.rows.length === 0) {
                return res.status(404).json({ error: 'Project not found.' });
            }
            const row = result.rows[0];
            const isOwner = row.client_id === user.id;
            if (user.role !== 'admin' && !isOwner) {
                return res.status(403).json({ error: 'Access denied.' });
            }
            const project = {
                id: row.id,
                projectId: row.project_id,
                clientId: row.client_id,
                clientName: row.client_name,
                clientEmail: row.client_email,
                clientPhone: row.client_phone,
                age: row.age,
                service: row.service,
                title: row.title,
                description: row.description,
                requirements: row.requirements,
                budget: row.budget,
                deadline: row.deadline,
                references: row.references_text,
                attachments: row.attachments || [],
                extra: row.extra || {},
                status: row.status,
                progress: row.progress,
                tokenCharged: row.token_charged,
                createdAt: new Date(row.created_at).toISOString(),
                updatedAt: new Date(row.updated_at).toISOString(),
                updates: (row.updates || []).map((u) => ({
                    ...u,
                    createdAt: new Date(u.createdAt).toISOString(),
                })),
            };
            return res.json({ ok: true, project });
        }
        catch (err) {
            logServerError('[Project Detail DB Error]', err);
            if (process.env.NODE_ENV === 'production') {
                return res.status(503).json({ ok: false, error: 'This project is temporarily unavailable.' });
            }
        }
    }
    const project = MEMORY_PROJECTS.find((p) => p.projectId === pId || p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: 'Project not found.' });
    }
    if (user.role !== 'admin' && project.clientId !== user.id) {
        return res.status(403).json({ error: 'Access denied.' });
    }
    return res.json({ ok: true, project });
});
/* -------------------------------------------------------------------------- */
/*                               ADMIN APIS                                   */
/* -------------------------------------------------------------------------- */
app.get('/api/admin/stats', requireAdmin, async (_req, res) => {
    if (isDbConfigured) {
        try {
            const usersCountRes = await query(`
        SELECT 
          COUNT(*) AS total_users,
          COUNT(*) FILTER (WHERE role = 'client') AS total_clients,
          COUNT(*) FILTER (WHERE role = 'admin') AS total_admins,
          COUNT(*) FILTER (WHERE not suspended) AS active_users,
          COUNT(*) FILTER (WHERE suspended) AS suspended_users,
          COUNT(*) FILTER (WHERE google_id IS NOT NULL) AS google_users
        FROM users
      `);
            const projectsCountRes = await query(`
        SELECT 
          COUNT(*) AS total_projects,
          COUNT(*) FILTER (WHERE status = 'submitted') AS submitted,
          COUNT(*) FILTER (WHERE status = 'approved') AS approved,
          COUNT(*) FILTER (WHERE status = 'in_progress') AS in_progress,
          COUNT(*) FILTER (WHERE status = 'delivered') AS delivered,
          COUNT(*) FILTER (WHERE status = 'completed') AS completed,
          COUNT(*) FILTER (WHERE status = 'rejected') AS rejected
        FROM projects
      `);
            const recentProjectsRes = await query(`
        SELECT id, project_id, client_name, client_email, title, service, status, progress, created_at
        FROM projects
        ORDER BY created_at DESC
        LIMIT 5
      `);
            const recentUsersRes = await query(`
        SELECT id, name, email, role, token_balance, suspended, (google_id IS NOT NULL) AS is_google, created_at
        FROM users
        ORDER BY created_at DESC
        LIMIT 5
      `);
            const recentLogsRes = await query(`
        SELECT id, actor, action, detail, created_at
        FROM audit_logs
        ORDER BY created_at DESC
        LIMIT 8
      `);
            const uRow = usersCountRes.rows[0];
            const pRow = projectsCountRes.rows[0];
            return res.json({
                ok: true,
                stats: {
                    totalUsers: Number(uRow.total_users),
                    clients: Number(uRow.total_clients),
                    admins: Number(uRow.total_admins),
                    activeUsers: Number(uRow.active_users),
                    suspendedUsers: Number(uRow.suspended_users),
                    googleUsers: Number(uRow.google_users),
                    projects: Number(pRow.total_projects),
                    byStatus: {
                        submitted: Number(pRow.submitted),
                        approved: Number(pRow.approved),
                        in_progress: Number(pRow.in_progress),
                        delivered: Number(pRow.delivered),
                        completed: Number(pRow.completed),
                        rejected: Number(pRow.rejected),
                    },
                    recentProjects: recentProjectsRes.rows,
                    recentUsers: recentUsersRes.rows,
                    recentActivity: recentLogsRes.rows,
                },
            });
        }
        catch (err) {
            logServerError('[Admin Stats DB Error]', err);
            return res.status(500).json({ error: 'Failed to aggregate admin statistics.' });
        }
    }
    const clients = MEMORY_USERS.filter((u) => u.role === 'client');
    return res.json({
        ok: true,
        stats: {
            totalUsers: MEMORY_USERS.length,
            clients: clients.length,
            admins: MEMORY_USERS.filter((u) => u.role === 'admin').length,
            activeUsers: MEMORY_USERS.filter((u) => !u.suspended).length,
            suspendedUsers: MEMORY_USERS.filter((u) => u.suspended).length,
            googleUsers: 0,
            projects: MEMORY_PROJECTS.length,
            byStatus: {
                submitted: MEMORY_PROJECTS.filter((p) => p.status === 'submitted').length,
                approved: MEMORY_PROJECTS.filter((p) => p.status === 'approved').length,
                in_progress: MEMORY_PROJECTS.filter((p) => p.status === 'in_progress').length,
                delivered: MEMORY_PROJECTS.filter((p) => p.status === 'delivered').length,
                completed: MEMORY_PROJECTS.filter((p) => p.status === 'completed').length,
                rejected: MEMORY_PROJECTS.filter((p) => p.status === 'rejected').length,
            },
            recentProjects: MEMORY_PROJECTS.slice(0, 5),
            recentActivity: MEMORY_LOGS.slice(0, 8),
            recentUsers: clients.slice(0, 5).map(({ passwordHash: _, ...pub }) => pub),
        },
    });
});
app.get('/api/admin/users', requireAdmin, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const role = String(req.query.role || 'all').trim().toLowerCase();
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const provider = String(req.query.provider || 'all').trim().toLowerCase();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const offset = (page - 1) * limit;
    if (isDbConfigured) {
        try {
            const conditions = [];
            const params = [];
            if (q) {
                params.push(`%${q}%`);
                conditions.push(`(LOWER(name) LIKE $${params.length} OR LOWER(email) LIKE $${params.length} OR id LIKE $${params.length})`);
            }
            if (role === 'client' || role === 'admin') {
                params.push(role);
                conditions.push(`role = $${params.length}`);
            }
            if (status === 'active') {
                conditions.push('suspended = false');
            }
            else if (status === 'suspended') {
                conditions.push('suspended = true');
            }
            if (provider === 'google') {
                conditions.push('google_id IS NOT NULL');
            }
            else if (provider === 'email') {
                conditions.push('google_id IS NULL');
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
            const countRes = await query(`SELECT COUNT(*) AS total FROM users ${whereClause}`, params);
            const total = parseInt(countRes.rows[0].total, 10);
            const queryParams = [...params, limit, offset];
            const limitParamIdx = params.length + 1;
            const offsetParamIdx = params.length + 2;
            const usersRes = await query(`
        SELECT 
          id, name, email, phone, age, role, token_balance, suspended, 
          avatar_url, created_at, email_verified_at, google_id,
          (google_id IS NOT NULL) AS is_google,
          (CASE WHEN google_id IS NOT NULL THEN 'google' ELSE 'email' END) AS provider
        FROM users
        ${whereClause}
        ORDER BY created_at DESC
        LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}
      `, queryParams);
            return res.json({
                ok: true,
                users: usersRes.rows.map((row) => ({
                    id: row.id,
                    name: row.name,
                    email: row.email,
                    phone: row.phone,
                    age: row.age,
                    role: row.role,
                    tokenBalance: row.token_balance,
                    suspended: Boolean(row.suspended),
                    avatarUrl: row.avatar_url,
                    emailVerified: Boolean(row.email_verified_at || row.google_id),
                    createdAt: row.created_at,
                    isGoogle: Boolean(row.is_google),
                    provider: row.provider,
                })),
                pagination: {
                    page,
                    limit,
                    total,
                    totalPages: Math.ceil(total / limit) || 1,
                },
            });
        }
        catch (err) {
            logServerError('[Admin Users Query Error]', err);
            return res.status(500).json({ error: 'Database error fetching users list.' });
        }
    }
    // Memory fallback
    const filtered = MEMORY_USERS
        .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
        .filter((u) => role === 'all' || u.role === role)
        .filter((u) => status === 'all' || (status === 'active' ? !u.suspended : u.suspended))
        .map(({ passwordHash: _, ...pub }) => pub);
    return res.json({
        ok: true,
        users: filtered.slice(offset, offset + limit),
        pagination: {
            page,
            limit,
            total: filtered.length,
            totalPages: Math.ceil(filtered.length / limit) || 1,
        },
    });
});
// Backward compatibility alias for /api/admin/clients
app.get('/api/admin/clients', requireAdmin, (req, res) => {
    return res.redirect(307, `/api/admin/users?${new URLSearchParams(req.query).toString()}`);
});
app.patch('/api/admin/users/:id/status', requireAdmin, async (req, res) => {
    const targetUserId = req.params.id;
    const { suspended } = req.body || {};
    const adminActor = req.user;
    if (typeof suspended !== 'boolean') {
        return res.status(400).json({ error: 'Invalid suspended parameter. Must be boolean.' });
    }
    if (targetUserId === adminActor.id && suspended) {
        return res.status(400).json({ error: 'You cannot suspend your own administrative account.' });
    }
    if (isDbConfigured) {
        try {
            const uRes = await query('SELECT * FROM users WHERE id = $1', [targetUserId]);
            if (uRes.rows.length === 0) {
                return res.status(404).json({ error: 'User not found.' });
            }
            const target = uRes.rows[0];
            if (target.role === 'admin' && suspended) {
                const activeAdminsRes = await query("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND NOT suspended");
                const activeAdmins = parseInt(activeAdminsRes.rows[0].count, 10);
                if (activeAdmins <= 1) {
                    return res.status(400).json({ error: 'Cannot suspend the last active administrator.' });
                }
            }
            await query('UPDATE users SET suspended = $1 WHERE id = $2', [suspended, targetUserId]);
            if (suspended) {
                await query('UPDATE user_sessions SET revoked = true WHERE user_id = $1', [targetUserId]);
            }
            logAudit(adminActor.email, suspended ? 'admin.user_suspend' : 'admin.user_reinstate', `${target.email} (${target.id})`);
            return res.json({
                ok: true,
                userId: targetUserId,
                suspended,
                message: `User account ${suspended ? 'suspended and sessions revoked' : 'reinstated'}.`,
            });
        }
        catch (err) {
            logServerError('[Admin Status Update Error]', err);
            return res.status(500).json({ error: 'Failed to update user status.' });
        }
    }
    return res.status(503).json({ error: 'Database service unavailable.' });
});
app.patch('/api/admin/users/:id/role', requireAdmin, async (req, res) => {
    const targetUserId = req.params.id;
    const { role } = req.body || {};
    const adminActor = req.user;
    if (role !== 'client' && role !== 'admin') {
        return res.status(400).json({ error: "Role must be 'client' or 'admin'." });
    }
    if (targetUserId === adminActor.id && role !== 'admin') {
        return res.status(400).json({ error: 'You cannot demote your own administrator account.' });
    }
    if (isDbConfigured) {
        try {
            const uRes = await query('SELECT * FROM users WHERE id = $1', [targetUserId]);
            if (uRes.rows.length === 0) {
                return res.status(404).json({ error: 'User not found.' });
            }
            const target = uRes.rows[0];
            if (target.role === 'admin' && role === 'client') {
                const activeAdminsRes = await query("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND NOT suspended");
                const activeAdmins = parseInt(activeAdminsRes.rows[0].count, 10);
                if (activeAdmins <= 1) {
                    return res.status(400).json({ error: 'Cannot demote the last active administrator.' });
                }
            }
            await query('UPDATE users SET role = $1 WHERE id = $2', [role, targetUserId]);
            logAudit(adminActor.email, 'admin.role_change', `${target.email}: ${target.role} -> ${role}`);
            return res.json({
                ok: true,
                userId: targetUserId,
                role,
                message: `User role updated to ${role}.`,
            });
        }
        catch (err) {
            logServerError('[Admin Role Update Error]', err);
            return res.status(500).json({ error: 'Failed to update user role.' });
        }
    }
    return res.status(503).json({ error: 'Database service unavailable.' });
});
app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req, res) => {
    const targetUserId = req.params.id;
    const adminActor = req.user;
    if (!isDbConfigured)
        return res.status(503).json({ error: 'Database service unavailable.' });
    const uRes = await query('SELECT id, email, name FROM users WHERE id = $1', [targetUserId]);
    const target = uRes.rows[0];
    if (!target)
        return res.status(404).json({ error: 'User not found.' });
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const resetId = `rst_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await query('UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [targetUserId]);
    await query('INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [resetId, targetUserId, tokenHash, expiresAt.toISOString()]);
    const resetUrl = `${configuredFrontendOrigin()}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const delivery = await sendPasswordResetEmail(target.email, target.name, resetUrl);
    if (!delivery.accepted) {
        await query('DELETE FROM password_resets WHERE id = $1', [resetId]).catch(() => { });
        return res.status(502).json({ ok: false, error: 'Unable to deliver the password reset email.' });
    }
    logAudit(adminActor.email, 'admin.password_reset_link_sent', `Sent single-use reset link to ${target.email}`);
    return res.json({
        ok: true,
        user: { id: target.id, email: target.email, name: target.name },
        expiresInMinutes: 60,
        message: 'A single-use password reset link was sent to the account email. It expires in 60 minutes.',
    });
});
app.get('/api/admin/projects', requireAdmin, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const offset = (page - 1) * limit;
    if (isDbConfigured) {
        try {
            const conditions = [];
            const params = [];
            if (q) {
                params.push(`%${q}%`);
                conditions.push(`(LOWER(p.title) LIKE $${params.length} OR LOWER(p.project_id) LIKE $${params.length} OR LOWER(p.client_name) LIKE $${params.length} OR LOWER(p.client_email) LIKE $${params.length})`);
            }
            if (status !== 'all') {
                params.push(status);
                conditions.push(`p.status = $${params.length}`);
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
            const countRes = await query(`SELECT COUNT(*) AS total FROM projects p ${whereClause}`, params);
            const total = parseInt(countRes.rows[0].total, 10);
            const queryParams = [...params, limit, offset];
            const limitParamIdx = params.length + 1;
            const offsetParamIdx = params.length + 2;
            const result = await query(`SELECT p.*, COALESCE(
           json_agg(
             json_build_object(
               'id', u.id,
               'authorName', u.author_name,
               'authorRole', u.author_role,
               'message', u.message,
               'createdAt', u.created_at
             ) ORDER BY u.created_at ASC
           ) FILTER (WHERE u.id IS NOT NULL),
           '[]'::json
         ) AS updates
         FROM projects p
         LEFT JOIN project_updates u ON u.project_id = p.id
         ${whereClause}
         GROUP BY p.id
         ORDER BY p.created_at DESC
         LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`, queryParams);
            const projects = result.rows.map((row) => ({
                id: row.id,
                projectId: row.project_id,
                clientId: row.client_id,
                clientName: row.client_name,
                clientEmail: row.client_email,
                clientPhone: row.client_phone,
                age: row.age,
                service: row.service,
                title: row.title,
                description: row.description,
                requirements: row.requirements,
                budget: row.budget,
                deadline: row.deadline,
                references: row.references_text,
                attachments: row.attachments || [],
                extra: row.extra || {},
                status: row.status,
                progress: row.progress,
                tokenCharged: row.token_charged,
                createdAt: new Date(row.created_at).toISOString(),
                updatedAt: new Date(row.updated_at).toISOString(),
                updates: (row.updates || []).map((u) => ({
                    ...u,
                    createdAt: new Date(u.createdAt).toISOString(),
                })),
            }));
            return res.json({
                ok: true,
                projects,
                pagination: {
                    page,
                    limit,
                    total,
                    totalPages: Math.ceil(total / limit) || 1,
                },
            });
        }
        catch (err) {
            logServerError('[Admin Projects Query Error]', err);
            return res.status(500).json({ error: 'Database error fetching admin projects.' });
        }
    }
    // Memory fallback
    const filtered = MEMORY_PROJECTS
        .filter((p) => !q || p.title.toLowerCase().includes(q) || p.projectId.toLowerCase().includes(q) || p.clientName.toLowerCase().includes(q) || p.clientEmail.toLowerCase().includes(q))
        .filter((p) => status === 'all' || p.status === status);
    return res.json({
        ok: true,
        projects: filtered.slice(offset, offset + limit),
        pagination: {
            page,
            limit,
            total: filtered.length,
            totalPages: Math.ceil(filtered.length / limit) || 1,
        },
    });
});
app.patch('/api/admin/projects/:id', requireAdmin, async (req, res) => {
    const targetProjectId = req.params.id;
    const { status, progress, message } = req.body || {};
    const adminActor = req.user;
    const VALID_STATUSES = ['submitted', 'approved', 'in_progress', 'delivered', 'completed', 'rejected'];
    if (status && !VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` });
    }
    const numProgress = progress !== undefined ? Math.max(0, Math.min(100, parseInt(String(progress), 10))) : undefined;
    if (isDbConfigured && pool) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const pRes = await client.query('SELECT * FROM projects WHERE id = $1 OR project_id = $1 FOR UPDATE', [targetProjectId]);
            if (pRes.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Project not found.' });
            }
            const project = pRes.rows[0];
            const newStatus = status || project.status;
            const newProgress = numProgress !== undefined ? numProgress : project.progress;
            await client.query('UPDATE projects SET status = $1, progress = $2, updated_at = NOW() WHERE id = $3', [newStatus, newProgress, project.id]);
            if (message && typeof message === 'string' && message.trim().length > 0) {
                const updId = `upd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
                await client.query('INSERT INTO project_updates (id, project_id, author_name, author_role, message, created_at) VALUES ($1, $2, $3, $4, $5, NOW())', [updId, project.id, adminActor.name, 'admin', message.trim()]);
            }
            await client.query('COMMIT');
            logAudit(adminActor.email, 'admin.project_update', `${project.project_id} -> status: ${newStatus}, progress: ${newProgress}%`);
            return res.json({
                ok: true,
                projectId: project.project_id,
                status: newStatus,
                progress: newProgress,
                message: 'Project updated successfully.',
            });
        }
        catch (err) {
            await client.query('ROLLBACK');
            logServerError('[Admin Project Update Error]', err);
            return res.status(500).json({ error: 'Failed to update project.' });
        }
        finally {
            client.release();
        }
    }
    return res.status(503).json({ error: 'Database service unavailable.' });
});
app.delete('/api/admin/projects/:id', requireAdmin, async (req, res) => {
    const targetProjectId = req.params.id;
    const adminActor = req.user;
    if (isDbConfigured) {
        try {
            const pRes = await query('SELECT * FROM projects WHERE id = $1 OR project_id = $1', [targetProjectId]);
            if (pRes.rows.length === 0) {
                return res.status(404).json({ error: 'Project not found.' });
            }
            const project = pRes.rows[0];
            await query('DELETE FROM projects WHERE id = $1', [project.id]);
            logAudit(adminActor.email, 'admin.project_delete', `${project.project_id} (${project.title})`);
            return res.json({ ok: true, message: `Project ${project.project_id} deleted successfully.` });
        }
        catch (err) {
            logServerError('[Admin Project Delete Error]', err);
            return res.status(500).json({ error: 'Failed to delete project.' });
        }
    }
    const idx = MEMORY_PROJECTS.findIndex((p) => p.id === targetProjectId || p.projectId === targetProjectId);
    if (idx !== -1) {
        const deleted = MEMORY_PROJECTS.splice(idx, 1)[0];
        logAudit(adminActor.email, 'admin.project_delete', `${deleted.projectId} (${deleted.title})`);
        return res.json({ ok: true, message: `Project ${deleted.projectId} deleted.` });
    }
    return res.status(404).json({ error: 'Project not found.' });
});
app.get('/api/admin/logs', requireAdmin, async (req, res) => {
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    if (isDbConfigured) {
        try {
            const countRes = await query('SELECT COUNT(*) AS total FROM audit_logs');
            const logsRes = await query('SELECT id, actor, action, detail, created_at FROM audit_logs ORDER BY created_at DESC LIMIT $1 OFFSET $2', [limit, offset]);
            return res.json({
                ok: true,
                logs: logsRes.rows,
                total: parseInt(countRes.rows[0].total, 10),
                limit,
                offset,
            });
        }
        catch (err) {
            logServerError('[Admin Logs Query Error]', err);
            return res.status(500).json({ error: 'Failed to fetch audit logs.' });
        }
    }
    return res.json({ ok: true, logs: MEMORY_LOGS, total: MEMORY_LOGS.length, limit, offset });
});
app.get('/api/admin/system', requireAdmin, async (_req, res) => {
    let dbStatus = 'disconnected';
    let dbLatencyMs = null;
    let activeSessionsCount = 0;
    if (isDbConfigured) {
        try {
            const start = Date.now();
            await query('SELECT 1');
            dbLatencyMs = Date.now() - start;
            dbStatus = 'connected';
            const sRes = await query('SELECT COUNT(*) AS count FROM user_sessions WHERE NOT revoked AND expires_at > NOW()');
            activeSessionsCount = parseInt(sRes.rows[0].count, 10) || 0;
        }
        catch {
            dbStatus = 'error';
        }
    }
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || process.env.VITE_GOOGLE_CLIENT_ID?.trim();
    return res.json({
        ok: true,
        system: {
            serverTime: new Date().toISOString(),
            uptimeSeconds: Math.floor(process.uptime()),
            nodeVersion: process.version,
            environment: process.env.NODE_ENV || 'development',
            database: {
                configured: isDbConfigured,
                status: dbStatus,
                latencyMs: dbLatencyMs,
                activeSessionsCount,
            },
            googleAuth: {
                configured: Boolean(clientId),
                clientIdPrefix: clientId ? clientId.slice(0, 12) + '...' : null,
            },
        },
    });
});
// Backward compatibility for legacy POST /api/admin/clients
app.post('/api/admin/clients', requireAdmin, (req, res) => {
    const { clientId, action, amount, reason, suspended } = req.body || {};
    if (action === 'suspend') {
        if (!clientId || typeof suspended !== 'boolean') {
            return res.status(400).json({ error: 'A clientId and boolean suspended value are required.' });
        }
        req.method = 'PATCH';
        req.url = `/api/admin/users/${encodeURIComponent(String(clientId))}/status`;
        req.originalUrl = req.url;
        return app._router.handle(req, res);
    }
    return res.status(400).json({ error: 'Unknown action.' });
});
/* -------------------------------------------------------------------------- */
/*                               REFERRALS & EARNINGS                         */
/* -------------------------------------------------------------------------- */
/**
 * Visitor Referral Attribution Endpoint:
 * Validates a referral code, blocks self-referrals and existing-client overrides,
 * and sets a tamper-resistant HMAC-SHA256 signed HttpOnly cookie (`tc_ref`).
 */
app.post('/api/referrals/track', rateLimit({ max: 20 }), async (req, res) => {
    const { code } = req.body || {};
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode || !/^TCR-[A-Z0-9]{4,16}$/.test(cleanCode)) {
        return res.status(400).json({ error: 'Invalid referral code format.' });
    }
    const currentUser = await resolveAuthUser(req);
    if (isDbConfigured) {
        try {
            const refRes = await query('SELECT id, name, email, suspended, referral_code FROM users WHERE UPPER(referral_code) = $1 LIMIT 1', [cleanCode]);
            if (refRes.rows.length === 0 || refRes.rows[0].suspended) {
                return res.status(404).json({ error: 'Referral code not found or inactive.' });
            }
            const referrer = refRes.rows[0];
            // Block self-referral
            if (currentUser &&
                (currentUser.id === referrer.id || currentUser.email.toLowerCase() === referrer.email.toLowerCase())) {
                return res.status(400).json({ error: 'You cannot apply your own referral link.' });
            }
            // Prevent claiming an existing client who already has projects or prior referral attribution
            if (currentUser) {
                const priorProj = await query('SELECT COUNT(*) AS cnt FROM projects WHERE client_id = $1 OR LOWER(client_email) = LOWER($2)', [currentUser.id, currentUser.email]);
                const priorRef = await query('SELECT COUNT(*) AS cnt FROM referrals WHERE client_user_id = $1 OR LOWER(client_email) = LOWER($2)', [currentUser.id, currentUser.email]);
                if (parseInt(priorProj.rows[0]?.cnt || '0', 10) > 0 ||
                    parseInt(priorRef.rows[0]?.cnt || '0', 10) > 0) {
                    return res.status(200).json({
                        ok: true,
                        attributed: false,
                        message: 'Existing client accounts with prior project history cannot be re-attributed.',
                    });
                }
            }
            // First-touch tamper protection: if visitor already has a valid signed referral cookie for another active referrer, keep original attribution
            const existingCookie = verifyReferralCookie(req.cookies[REFERRAL_COOKIE]);
            if (existingCookie && existingCookie.referrerId !== referrer.id) {
                const existingRefUser = await query('SELECT id, name, suspended, referral_code FROM users WHERE id = $1 LIMIT 1', [existingCookie.referrerId]);
                if (existingRefUser.rows.length > 0 && !existingRefUser.rows[0].suspended) {
                    return res.status(200).json({
                        ok: true,
                        attributed: true,
                        referralCode: existingRefUser.rows[0].referral_code,
                        referrerName: existingRefUser.rows[0].name.split(' ')[0],
                        message: 'Existing referral attribution preserved.',
                    });
                }
            }
            const nowMs = Date.now();
            const signedToken = signReferralPayload({
                code: referrer.referral_code,
                referrerId: referrer.id,
                iat: nowMs,
                exp: nowMs + REFERRAL_COOKIE_DURATION_MS,
            });
            setReferralCookie(res, signedToken, req);
            return res.status(200).json({
                ok: true,
                attributed: true,
                referralCode: referrer.referral_code,
                referrerName: referrer.name.split(' ')[0],
            });
        }
        catch (err) {
            logServerError('[Referral Track Error]', err);
            return res.status(500).json({ error: 'Unable to record referral attribution.' });
        }
    }
    return res.status(503).json({ error: 'Database service unavailable.' });
});
/**
 * Authenticated User Referral Summary & Attributed Projects
 */
app.get('/api/referrals/me', requireAuth, async (req, res) => {
    const user = req.user;
    const referralCode = await ensureUserReferralCode(user);
    const origin = req.headers.origin ||
        process.env.FRONTEND_URL?.replace(/\/$/, '') ||
        process.env.APP_URL?.replace(/\/$/, '') ||
        `${req.protocol}://${req.get('host')}`;
    const referralLink = `${origin}/refer-and-earn?ref=${encodeURIComponent(referralCode)}`;
    if (isDbConfigured) {
        try {
            const rowsRes = await query(`SELECT
           r.id,
           r.project_public_id,
           r.client_name,
           r.client_email,
           r.eligible_payment_amount,
           r.commission_rate,
           r.commission_amount,
           r.currency,
           r.status,
           r.payout_reference,
           r.approved_at,
           r.paid_at,
           r.rejected_at,
           r.created_at,
           p.title AS project_title,
           p.service AS project_service,
           p.status AS project_status
         FROM referrals r
         LEFT JOIN projects p ON p.id = r.project_id
         WHERE r.referrer_user_id = $1
         ORDER BY r.created_at DESC`, [user.id]);
            const round2 = (n) => Math.round(n * 100) / 100;
            let pendingReferralsCount = 0;
            let eligibleCompletedReferrals = 0;
            const byCurrency = {};
            const referrals = rowsRes.rows.map((r) => {
                const payment = Number(r.eligible_payment_amount) || 0;
                const commission = Number(r.commission_amount) || 0;
                const rate = Number(r.commission_rate) || COMMISSION_RATE;
                const rowCurrency = normalizePaymentCurrency(r.currency, 'INR');
                if (!byCurrency[rowCurrency]) {
                    byCurrency[rowCurrency] = {
                        currency: rowCurrency,
                        eligiblePayments: 0,
                        pendingCommission: 0,
                        approvedCommission: 0,
                        paidCommission: 0,
                        totalCommissionEarned: 0,
                    };
                }
                if (r.status === 'pending') {
                    pendingReferralsCount += 1;
                    byCurrency[rowCurrency].pendingCommission = round2(byCurrency[rowCurrency].pendingCommission + commission);
                }
                else if (r.status === 'approved') {
                    eligibleCompletedReferrals += 1;
                    byCurrency[rowCurrency].eligiblePayments = round2(byCurrency[rowCurrency].eligiblePayments + payment);
                    byCurrency[rowCurrency].approvedCommission = round2(byCurrency[rowCurrency].approvedCommission + commission);
                    byCurrency[rowCurrency].totalCommissionEarned = round2(byCurrency[rowCurrency].approvedCommission + byCurrency[rowCurrency].paidCommission);
                }
                else if (r.status === 'paid') {
                    eligibleCompletedReferrals += 1;
                    byCurrency[rowCurrency].eligiblePayments = round2(byCurrency[rowCurrency].eligiblePayments + payment);
                    byCurrency[rowCurrency].paidCommission = round2(byCurrency[rowCurrency].paidCommission + commission);
                    byCurrency[rowCurrency].totalCommissionEarned = round2(byCurrency[rowCurrency].approvedCommission + byCurrency[rowCurrency].paidCommission);
                }
                return {
                    id: r.id,
                    projectPublicId: r.project_public_id,
                    projectTitle: r.project_title || 'Custom Engineering Brief',
                    projectService: r.project_service || 'custom-demand',
                    projectStatus: (r.project_status || 'submitted'),
                    clientName: r.client_name,
                    clientEmailMasked: maskEmail(r.client_email),
                    eligiblePaymentAmount: round2(payment),
                    commissionRate: rate,
                    commissionAmount: round2(commission),
                    currency: rowCurrency,
                    status: r.status,
                    payoutReference: r.payout_reference,
                    approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
                    paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
                    rejectedAt: r.rejected_at ? new Date(r.rejected_at).toISOString() : null,
                    createdAt: new Date(r.created_at).toISOString(),
                };
            });
            const activeCurrencies = Object.keys(byCurrency).filter((c) => byCurrency[c].eligiblePayments > 0 || byCurrency[c].approvedCommission > 0 || byCurrency[c].paidCommission > 0);
            const primaryCurrency = activeCurrencies.length === 1 ? activeCurrencies[0] : activeCurrencies[0] || 'INR';
            const primaryBucket = byCurrency[primaryCurrency] || {
                pendingCommission: 0,
                approvedCommission: 0,
                paidCommission: 0,
                totalCommissionEarned: 0,
            };
            return res.json({
                ok: true,
                referralCode,
                referralLink,
                summary: {
                    totalAttributedProjects: referrals.length,
                    eligibleCompletedReferrals,
                    pendingReferralsCount,
                    pendingCommission: round2(primaryBucket.pendingCommission),
                    approvedCommission: round2(primaryBucket.approvedCommission),
                    paidCommission: round2(primaryBucket.paidCommission),
                    totalCommissionEarned: round2(primaryBucket.totalCommissionEarned),
                    commissionRatePercent: 10,
                    currency: primaryCurrency,
                    byCurrency,
                },
                referrals,
            });
        }
        catch (err) {
            logServerError('[Referrals Me Query Error]', err);
            return res.status(500).json({ error: 'Failed to load your referrals.' });
        }
    }
    return res.json({
        ok: true,
        referralCode,
        referralLink,
        summary: {
            totalAttributedProjects: 0,
            eligibleCompletedReferrals: 0,
            pendingReferralsCount: 0,
            pendingCommission: 0,
            approvedCommission: 0,
            paidCommission: 0,
            totalCommissionEarned: 0,
            commissionRatePercent: 10,
            currency: 'INR',
            byCurrency: {},
        },
        referrals: [],
    });
});
/**
 * Admin Referrals List & Summary Metrics
 */
app.get('/api/admin/referrals', requireAdmin, async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all').trim().toLowerCase();
    if (isDbConfigured) {
        try {
            const conditions = [];
            const params = [];
            if (q) {
                params.push(`%${q}%`);
                conditions.push(`(LOWER(r.project_public_id) LIKE $${params.length} OR LOWER(r.referral_code) LIKE $${params.length} OR LOWER(r.client_name) LIKE $${params.length} OR LOWER(r.client_email) LIKE $${params.length} OR LOWER(u.name) LIKE $${params.length} OR LOWER(u.email) LIKE $${params.length})`);
            }
            if (['pending', 'approved', 'paid', 'rejected'].includes(statusFilter)) {
                params.push(statusFilter);
                conditions.push(`r.status = $${params.length}`);
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
            const rowsRes = await query(`SELECT
           r.*,
           u.name AS referrer_name,
           u.email AS referrer_email,
           p.title AS project_title,
           p.service AS project_service,
           p.status AS project_status,
           p.budget AS project_budget
         FROM referrals r
         JOIN users u ON u.id = r.referrer_user_id
         LEFT JOIN projects p ON p.id = r.project_id
         ${whereClause}
         ORDER BY r.created_at DESC`, params);
            const summaryRes = await query(`
        SELECT
          COUNT(*) AS total_attributed,
          COUNT(*) FILTER (WHERE status = 'pending') AS pending_count,
          COUNT(*) FILTER (WHERE status = 'approved') AS approved_count,
          COUNT(*) FILTER (WHERE status = 'paid') AS paid_count,
          COUNT(*) FILTER (WHERE status = 'rejected') AS rejected_count
        FROM referrals
      `);
            const currencyRes = await query(`
        SELECT
          UPPER(COALESCE(currency, 'INR')) AS currency,
          COALESCE(SUM(eligible_payment_amount) FILTER (WHERE status IN ('approved', 'paid')), 0) AS eligible_payments,
          COALESCE(SUM(commission_amount) FILTER (WHERE status = 'approved'), 0) AS approved_unpaid,
          COALESCE(SUM(commission_amount) FILTER (WHERE status = 'paid'), 0) AS paid_comm
        FROM referrals
        WHERE status IN ('approved', 'paid')
        GROUP BY UPPER(COALESCE(currency, 'INR'))
      `);
            const sRow = summaryRes.rows[0] || {};
            const round2 = (n) => Math.round(n * 100) / 100;
            const byCurrency = {};
            for (const cRow of currencyRes.rows) {
                const cCode = normalizePaymentCurrency(cRow.currency, 'INR');
                byCurrency[cCode] = {
                    currency: cCode,
                    eligiblePayments: round2(Number(cRow.eligible_payments) || 0),
                    approvedUnpaidCommission: round2(Number(cRow.approved_unpaid) || 0),
                    paidCommission: round2(Number(cRow.paid_comm) || 0),
                };
            }
            const activeCurrencies = Object.keys(byCurrency);
            const primaryCurrency = activeCurrencies.length === 1 ? activeCurrencies[0] : activeCurrencies[0] || 'INR';
            const primaryTotals = byCurrency[primaryCurrency] || {
                eligiblePayments: 0,
                approvedUnpaidCommission: 0,
                paidCommission: 0,
            };
            const referrals = rowsRes.rows.map((row) => ({
                id: row.id,
                referrerUserId: row.referrer_user_id,
                referrerName: row.referrer_name,
                referrerEmail: row.referrer_email,
                referralCode: row.referral_code,
                projectId: row.project_id,
                projectPublicId: row.project_public_id,
                projectTitle: row.project_title || 'Custom Engineering Brief',
                projectService: row.project_service || 'custom-demand',
                projectStatus: row.project_status || 'submitted',
                projectBudget: row.project_budget || null,
                clientUserId: row.client_user_id,
                clientName: row.client_name,
                clientEmail: row.client_email,
                eligiblePaymentAmount: round2(Number(row.eligible_payment_amount) || 0),
                commissionRate: Number(row.commission_rate) || COMMISSION_RATE,
                commissionAmount: round2(Number(row.commission_amount) || 0),
                currency: normalizePaymentCurrency(row.currency, 'INR'),
                status: row.status,
                payoutReference: row.payout_reference,
                adminNotes: row.admin_notes,
                approvedBy: row.approved_by,
                approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
                paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
                rejectedAt: row.rejected_at ? new Date(row.rejected_at).toISOString() : null,
                createdAt: new Date(row.created_at).toISOString(),
                updatedAt: new Date(row.updated_at).toISOString(),
            }));
            return res.json({
                ok: true,
                summary: {
                    totalAttributedProjects: parseInt(sRow.total_attributed || '0', 10),
                    pendingCount: parseInt(sRow.pending_count || '0', 10),
                    approvedCount: parseInt(sRow.approved_count || '0', 10),
                    paidCount: parseInt(sRow.paid_count || '0', 10),
                    rejectedCount: parseInt(sRow.rejected_count || '0', 10),
                    totalEligiblePayments: primaryTotals.eligiblePayments,
                    totalApprovedUnpaidCommission: primaryTotals.approvedUnpaidCommission,
                    totalPaidCommission: primaryTotals.paidCommission,
                    currency: primaryCurrency,
                    byCurrency,
                },
                referrals,
            });
        }
        catch (err) {
            logServerError('[Admin Referrals Query Error]', err);
            return res.status(500).json({ error: 'Database error fetching referrals.' });
        }
    }
    return res.status(503).json({ error: 'Database service unavailable.' });
});
/**
 * Admin Referral Commission Verification, Approval (10%), Rejection & Payout Endpoint
 */
app.patch('/api/admin/referrals/:id', requireAdmin, async (req, res) => {
    const referralId = req.params.id;
    const { action, eligiblePaymentAmount, currency, payoutReference, adminNotes } = req.body || {};
    const adminActor = req.user;
    if (!['approve', 'reject', 'mark_paid'].includes(action)) {
        return res.status(400).json({ error: "Invalid action. Must be 'approve', 'reject', or 'mark_paid'." });
    }
    if (isDbConfigured && pool) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const rRes = await client.query('SELECT * FROM referrals WHERE id = $1 FOR UPDATE', [referralId]);
            if (rRes.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Referral record not found.' });
            }
            const current = rRes.rows[0];
            const cleanNotes = typeof adminNotes === 'string' && adminNotes.trim().length > 0 ? adminNotes.trim().slice(0, 1000) : null;
            if (action === 'approve') {
                if (current.status === 'approved' || current.status === 'paid') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({
                        error: `Commission for referral ${current.project_public_id} has already been ${current.status}. Duplicate commission approval is not permitted.`,
                    });
                }
                const numPayment = Number(eligiblePaymentAmount);
                if (!Number.isFinite(numPayment) || numPayment <= 0 || numPayment > 10000000) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({
                        error: 'A valid positive eligible payment amount actually received is required to approve a commission.',
                    });
                }
                if (currency !== undefined &&
                    !SUPPORTED_PAYMENT_CURRENCIES.includes(String(currency).trim().toUpperCase())) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({
                        error: `Unsupported payment currency. Supported currencies: ${SUPPORTED_PAYMENT_CURRENCIES.join(', ')}.`,
                    });
                }
                const verifiedCurrency = normalizePaymentCurrency(currency, normalizePaymentCurrency(current.currency, 'INR'));
                const verifiedPayment = Math.round(numPayment * 100) / 100;
                // Strictly enforce 10% commission calculation on the server in the exact payment currency (no conversion)
                const calculatedCommission = Math.round(verifiedPayment * COMMISSION_RATE * 100) / 100;
                const approveUpdate = await client.query(`UPDATE referrals
           SET eligible_payment_amount = $1,
               commission_rate = $2,
               commission_amount = $3,
               currency = $4,
               status = 'approved',
               admin_notes = COALESCE($5, admin_notes),
               approved_by = $6,
               approved_at = NOW(),
               rejected_at = NULL,
               updated_at = NOW()
           WHERE id = $7 AND status IN ('pending', 'rejected')`, [verifiedPayment, COMMISSION_RATE, calculatedCommission, verifiedCurrency, cleanNotes, adminActor.email, referralId]);
                if (approveUpdate.rowCount !== 1) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Referral status changed concurrently; approval was not applied.' });
                }
                const notifId = `notif_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
                await client.query(`INSERT INTO user_notifications (id, user_id, title, body, project_id)
           VALUES ($1, $2, $3, $4, $5)`, [
                    notifId,
                    current.referrer_user_id,
                    'Referral Commission Approved (10%)',
                    `Your 10% referral commission of ${formatMoneyWithCurrency(calculatedCommission, verifiedCurrency)} (on verified project payment of ${formatMoneyWithCurrency(verifiedPayment, verifiedCurrency)}) for project ${current.project_public_id} has been approved.`,
                    current.project_public_id,
                ]);
                await client.query('COMMIT');
                logAudit(adminActor.email, 'admin.referral_approve', `Project ${current.project_public_id}: verified payment ${formatMoneyWithCurrency(verifiedPayment, verifiedCurrency)} -> 10% commission ${formatMoneyWithCurrency(calculatedCommission, verifiedCurrency)}`);
            }
            else if (action === 'mark_paid') {
                if (current.status === 'paid') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'This referral commission has already been marked as paid.' });
                }
                if (current.status !== 'approved') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Only approved commissions can be marked as paid.' });
                }
                const cleanPayoutRef = typeof payoutReference === 'string' && payoutReference.trim().length > 0
                    ? payoutReference.trim().slice(0, 160)
                    : `PAYOUT-${new Date().toISOString().slice(0, 10)}`;
                const paidUpdate = await client.query(`UPDATE referrals
           SET status = 'paid',
               payout_reference = $1,
               admin_notes = COALESCE($2, admin_notes),
               paid_at = NOW(),
               updated_at = NOW()
           WHERE id = $3 AND status = 'approved'`, [cleanPayoutRef, cleanNotes, referralId]);
                if (paidUpdate.rowCount !== 1) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Referral status changed concurrently; payout update was not applied.' });
                }
                const rowCurrency = normalizePaymentCurrency(current.currency, 'INR');
                const commAmt = Number(current.commission_amount) || 0;
                const notifId = `notif_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
                await client.query(`INSERT INTO user_notifications (id, user_id, title, body, project_id)
           VALUES ($1, $2, $3, $4, $5)`, [
                    notifId,
                    current.referrer_user_id,
                    'Referral Commission Paid',
                    `Your approved commission of ${formatMoneyWithCurrency(commAmt, rowCurrency)} for project ${current.project_public_id} has been paid (Ref: ${cleanPayoutRef}).`,
                    current.project_public_id,
                ]);
                await client.query('COMMIT');
                logAudit(adminActor.email, 'admin.referral_paid', `Project ${current.project_public_id}: paid ${formatMoneyWithCurrency(commAmt, rowCurrency)} (Ref: ${cleanPayoutRef})`);
            }
            else if (action === 'reject') {
                if (current.status === 'paid') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Cannot reject a referral commission that has already been paid.' });
                }
                const rejectUpdate = await client.query(`UPDATE referrals
           SET status = 'rejected',
               eligible_payment_amount = 0,
               commission_amount = 0,
               admin_notes = COALESCE($1, admin_notes),
               rejected_at = NOW(),
               updated_at = NOW()
           WHERE id = $2 AND status IN ('pending', 'approved')`, [cleanNotes, referralId]);
                if (rejectUpdate.rowCount !== 1 && current.status !== 'rejected') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: 'Referral status changed concurrently; rejection was not applied.' });
                }
                await client.query('COMMIT');
                logAudit(adminActor.email, 'admin.referral_reject', `Project ${current.project_public_id} referral marked as rejected${cleanNotes ? `: ${cleanNotes}` : ''}`);
            }
            // Fetch updated row with joined details
            const updatedRes = await query(`SELECT
           r.*,
           u.name AS referrer_name,
           u.email AS referrer_email,
           p.title AS project_title,
           p.service AS project_service,
           p.status AS project_status,
           p.budget AS project_budget
         FROM referrals r
         JOIN users u ON u.id = r.referrer_user_id
         LEFT JOIN projects p ON p.id = r.project_id
         WHERE r.id = $1`, [referralId]);
            const row = updatedRes.rows[0];
            const round2 = (n) => Math.round(n * 100) / 100;
            return res.json({
                ok: true,
                referral: {
                    id: row.id,
                    referrerUserId: row.referrer_user_id,
                    referrerName: row.referrer_name,
                    referrerEmail: row.referrer_email,
                    referralCode: row.referral_code,
                    projectId: row.project_id,
                    projectPublicId: row.project_public_id,
                    projectTitle: row.project_title || 'Custom Engineering Brief',
                    projectService: row.project_service || 'custom-demand',
                    projectStatus: row.project_status || 'submitted',
                    projectBudget: row.project_budget || null,
                    clientUserId: row.client_user_id,
                    clientName: row.client_name,
                    clientEmail: row.client_email,
                    eligiblePaymentAmount: round2(Number(row.eligible_payment_amount) || 0),
                    commissionRate: Number(row.commission_rate) || COMMISSION_RATE,
                    commissionAmount: round2(Number(row.commission_amount) || 0),
                    currency: normalizePaymentCurrency(row.currency, 'INR'),
                    status: row.status,
                    payoutReference: row.payout_reference,
                    adminNotes: row.admin_notes,
                    approvedBy: row.approved_by,
                    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
                    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
                    rejectedAt: row.rejected_at ? new Date(row.rejected_at).toISOString() : null,
                    createdAt: new Date(row.created_at).toISOString(),
                    updatedAt: new Date(row.updated_at).toISOString(),
                },
                message: action === 'approve'
                    ? 'Referral commission verified and approved at 10%.'
                    : action === 'mark_paid'
                        ? 'Commission marked as paid.'
                        : 'Referral marked as rejected.',
            });
        }
        catch (err) {
            await client.query('ROLLBACK');
            logServerError('[Admin Referral Update Error]', err);
            return res.status(500).json({ error: 'Database error updating referral status.' });
        }
        finally {
            client.release();
        }
    }
    return res.status(503).json({ error: 'Database service unavailable.' });
});
// 404 handler for API routes
app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
});
// Global Error Handler
app.use((err, _req, res, _next) => {
    logServerError('[API Error]', err);
    return res.status(500).json({ error: 'An unexpected server error occurred.' });
});
