# Security remediation and staged production rollout

This is an operator runbook, not a set of credentials. Keep all real values in the hosting provider's secret manager. Do not paste database URLs, SMTP passwords, reset links, session cookies, or administrator passwords into tickets or chat.

## 1. Prepare and back up

1. Put the reviewed changes on a release branch and run `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` in CI.
2. Take a provider-supported PostgreSQL backup and verify that it can be restored. Record the backup location and retention period outside source control.
3. Export a current list of administrator accounts and active sessions for the rollout record. Do not export password hashes or raw tokens.
4. Confirm the production database is the intended target and that the database user can apply the additive migrations.

## 2. Configure the backend before migration

Set these values in Render (or the equivalent backend secret store):

- `DATABASE_URL`: private PostgreSQL connection string.
- `FRONTEND_URL`: the exact public Vercel origin, for example `https://your-frontend.vercel.app` (no path).
- `REFERRAL_HMAC_SECRET`: an independent random value of at least 32 bytes. `SESSION_SECRET` may be used as a fallback, but a dedicated value is preferred.
- SMTP, Resend, or SendGrid settings required for verification and password recovery.
- `NODE_ENV=production`.
- Optional `DB_SSL_CA` / `DB_SSL_REJECT_UNAUTHORIZED` only after checking the database provider's TLS requirements. Certificate verification remains the default.

Production startup now fails instead of listening if the database, migrations, frontend origin, or referral signing secret is missing. Do not bypass this check to keep an old instance alive.

## 3. Rotate the administrator and remove demo access

The repository no longer contains default administrator/client passwords or seed inserts. Existing database rows are not deleted automatically.

1. Set `BOOTSTRAP_ADMIN_EMAIL` to the intended existing administrator's email and `BOOTSTRAP_ADMIN_PASSWORD` to a newly generated password of at least 16 characters. Set `BOOTSTRAP_ADMIN_NAME` if needed.
2. Run `npm run bootstrap:admin` as a one-off backend job with those environment variables. The command rotates the password, marks that administrator verified, and revokes that user's sessions. It does not log the password.
3. Ensure the same administrator email is explicitly listed in the backend's `ADMIN_EMAILS` or `BOOTSTRAP_ADMIN_EMAIL` setting if Google administrator sign-in should remain enabled.
4. If known demo rows (`usr_admin_001`, `usr_client_001`, or their demo projects) exist, review them against the backup and remove only confirmed demo records through an approved, audited cleanup. Do not delete customer data by email pattern.
5. Verify the rotated administrator can sign in and that the old administrator session no longer works.

## 4. Migrate and verify existing accounts

1. Deploy the backend migration step in a maintenance window. `server/migrate.ts` uses a PostgreSQL advisory lock and a `schema_migrations` table so each file is applied once.
2. Migration `004_security_and_verification.sql` adds `email_verified_at` and hashed email-verification tokens. Existing Google identities are treated as verified; password-only accounts remain unverified and their existing sessions are revoked.
3. Check `schema_migrations` and the backend logs. A failed migration must stop the production release; do not start with in-memory fallback data.
4. Ask every password-only user to sign in and use **Resend verification**, or use the password-reset flow. A reset link also proves control of the email address and marks the account verified. Google sign-in is another secure verification path because Google verifies the email before linking it.
5. Do not manually set `email_verified_at` without verifying ownership. Public project submissions remain unclaimed until the authenticated, verified user redeems a single-use emailed claim token through `/api/projects/claim`. A new link can be requested through `/api/projects/claim-request`; email matching alone never grants a claim.
6. Spot-check that unverified users cannot log in, old sessions are rejected, and each user sees only projects whose `client_id` is their own user ID.

## 5. Deploy the cross-origin frontend and backend

1. Build and deploy the Render backend first. Confirm `/api/health` and `/api/ready` succeed and that migrations are recorded.
2. Keep the existing Vercel `/api` rewrite for same-origin proxying. If you intentionally use direct cross-origin API calls instead, set the browser-safe build variable `VITE_API_BASE_URL` to the exact Render backend origin, for example `https://your-backend.onrender.com` (no `/api` suffix and no trailing slash). Do not put database, SMTP, Turnstile-secret, or session values in Vercel.
3. Deploy the Vercel frontend with `npm run build:client`. Verify the chosen API mode in the browser Network panel; the SPA fallback must not receive API requests.
4. Set `FRONTEND_URL` on Render to the exact Vercel origin. The backend allowlists that origin and the explicitly configured legacy origin; it does not trust arbitrary `.vercel.app`, `.run.app`, localhost, Host, or Referer values. This exact-origin check applies to both proxied and direct cross-origin requests.
5. Keep session and referral cookies `HttpOnly`, `Secure`, and `SameSite=None` for the HTTPS cross-origin flow. Verify a login, project submission, notification read, and password reset from the deployed Vercel origin.
6. Configure Google authorized JavaScript origins and Turnstile hostnames for the exact frontend origin. Google Identity Services uses `POST /api/auth/google`; the old documentation's `/api/auth/google/callback` route is not required.

## 6. Staged rollout and rollback

- **Stage A — backend only:** deploy to a staging Render service and a staging database. Run the migration and bootstrap checks there. Test verification, reset, project ownership, contact persistence, and exact CORS.
- **Stage B — production backend:** apply the backup-reviewed migration and administrator rotation, then deploy the backend. Keep the previous frontend available until the API smoke tests pass.
- **Stage C — production frontend:** keep the existing Vercel API proxy or set `VITE_API_BASE_URL` for direct cross-origin calls, deploy Vercel, and test the complete flow. Use a small internal user group before broader announcement.
- **Rollback:** stop the new backend release and restore the previous backend artifact and environment. Restore the PostgreSQL backup only if data corruption is confirmed; otherwise preserve new accounts and projects and reverse the application release. Do not roll back by reseeding demo accounts.
- **After rollout:** monitor sanitized logs for migration failures, 429s, email delivery failures, and unexpected 403s. Rotate any credential that may have been exposed during the review.

## Verification boundary

The repository tests use an in-memory development store and a local fake SMTP server. They cover exact CORS, verification, unverified-login blocking, project identity/ownership/claiming, duplicate-submission idempotency, attachment limits, reset-origin safety, token reuse, session revocation, contact persistence, rate limiting, production no-database fail-closed behavior, and origin/CSRF compatibility. Additional regressions reject SMTP delivery and verify that failed reset/resend attempts preserve the prior token and return identical known/unknown-account responses. They do not prove real email delivery or provider PostgreSQL behavior.

An ad hoc temporary PGlite PostgreSQL-compatible runtime check successfully applied all five migration files to a fresh schema and repeated them against an existing schema. It also checked the Google/password verification backfill, unverified-session revocation, and project claim columns. This is useful SQL validation, but it does not replace a provider-specific PostgreSQL backup/restore test. The deployed Vercel↔Render browser smoke tests and real SMTP delivery must still be performed in the staging/production steps above; no production deployment or migration against a real database was performed in this sandbox.
