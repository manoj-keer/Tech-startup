THE CREATORS
Build. Break. On Demand.
THE CREATORS is a digital technology and creative studio website for presenting services, receiving project enquiries, and providing account-based client and administrative experiences.
This repository contains the React frontend and Express API used by the application.
---
Contents
Overview
Technology Stack
Project Structure
Getting Started
Environment Configuration
Running the Application
Build and Quality Checks
Application Features
Authentication and Account Security
Password Recovery and Email Delivery
Cloudflare Turnstile
Google Sign-In
Database and Migrations
Deployment Overview
Security and Privacy
Troubleshooting
Contributing
---
Overview
THE CREATORS brings digital services and project enquiries into one place. The application includes a public-facing website, client account experiences, project-request functionality, and protected administrative features.
The application is designed to use server-side APIs for authentication-sensitive and data-sensitive operations. Public frontend code must never contain private credentials.
Technology Stack
Area	Technologies
Frontend	React, TypeScript, Vite
Styling	Tailwind CSS
API server	Node.js, Express
Database	PostgreSQL
Database connectivity	`pg`
Authentication utilities	`bcryptjs`, secure server-managed sessions
Google identity	Google OAuth / Google Auth Library
Email transport	Nodemailer with configured SMTP-compatible provider
Bot protection	Cloudflare Turnstile
Hosting model	Vercel frontend and a separately hosted Express API
Dependency versions and available scripts are defined in `package.json`.
Project Structure
```text
.
├── public/                 # Static assets
├── src/
│   ├── components/         # Shared UI and application components
│   ├── lib/                # API client, state, utilities and translations
│   ├── pages/              # Website and account pages
│   ├── types/              # Shared TypeScript types
│   ├── App.tsx              # Application routing and composition
│   └── main.tsx             # Frontend entry point
├── server/
│   ├── app.ts               # Express API and server-side application logic
│   ├── db.ts                # PostgreSQL connection and query helpers
│   ├── index.ts             # API server entry point
│   └── migrations/          # SQL schema migrations
├── index.html
├── package.json
├── tsconfig.json
├── tsconfig.server.json
├── vercel.json
└── README.md
```
Some generated or bundled directories may appear in downloaded development archives. The source directories are the primary locations for application development.
Getting Started
Prerequisites
Install:
Node.js (use a version supported by the Vite version in `package.json`)
npm
PostgreSQL, or an accessible PostgreSQL database
Git (optional, for version control)
Install dependencies
```bash
npm install
```
Configure environment variables
Create a local `.env` file using `.env.example` as a reference:
```bash
cp .env.example .env
```
On Windows PowerShell:
```powershell
Copy-Item .env.example .env
```
Edit `.env` locally and provide the required configuration for your development environment. Never commit the populated `.env` file.
See Environment Configuration for the variable names and their purpose.
Environment Configuration
Environment variables are configuration inputs, not values to publish. Add real values only in your local, hosting-provider, or secret-management settings.
Server and application
Variable	Purpose
`NODE_ENV`	Runtime environment, such as development or production
`PORT`	Port used by the Express server
`FRONTEND_URL`	Canonical frontend origin used by server-side links and origin configuration
`APP_URL`	Alternative application origin used by server configuration
`BACKEND_URL`	Backend origin used by the application configuration
`VITE_API_BASE_URL`	Optional public API base URL used by the frontend build
`VITE_BACKEND_URL`	Optional frontend build-time backend URL
Only put public, non-sensitive values in variables prefixed with `VITE_`. Vite exposes these values to browser code.
Database
Variable	Purpose

`DATABASE_URL`	PostgreSQL connection string; private server-side value
Keep the database connection string in the backend hosting environment or local `.env`. Never place it in frontend code, public build variables, screenshots, issue reports, or source control.
Session and application security
Variable	Purpose
`SESSION_SECRET`	Server-side secret used by security-related signing functionality
`JWT_SECRET`	Server-side secret used by compatible signing functionality
`REFERRAL_HMAC_SECRET`	Dedicated stable secret for referral attribution signatures
`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME`	One-time explicit administrator provisioning/rotation; never a default login
`DB_SSL_REJECT_UNAUTHORIZED`, `DB_SSL_CA`	Optional PostgreSQL TLS verification settings; verification is the default
Use independently generated, high-entropy values in production. Do not reuse passwords or publish secret values. Review the current server implementation before rotating secrets because rotation can affect signed data or active sessions.
Transactional email / password recovery
The current server supports SMTP-style configuration and recognizes these variable names:
Variable	Purpose
`SMTP_HOST`	SMTP server hostname
`SMTP_PORT`	SMTP server port
`SMTP_USER`	SMTP account username
`SMTP_PASS`	SMTP account password or provider-issued app password
`SMTP_FROM`	Sender identity displayed on outgoing email
`ADMIN_EMAIL`	Optional support/sender address; leave empty unless explicitly configured
Verification and password-recovery email
Email verification is required for password accounts. The server stores only hashes of verification/reset tokens, uses the configured `FRONTEND_URL` for links, and never returns raw tokens to the browser. Existing password-only accounts must verify or reset their email before signing in.
The server also contains compatibility aliases for some email providers:
Host: `EMAIL_HOST`, `MAIL_HOST`
Port: `EMAIL_PORT`, `MAIL_PORT`
Username: `EMAIL_USER`, `MAIL_USER`, `GMAIL_USER`
Password: `EMAIL_PASS`, `MAIL_PASS`, `GMAIL_APP_PASSWORD`
Optional provider API-key names recognized by the current server include `RESEND_API_KEY` and `SENDGRID_API_KEY`. Confirm the active provider path in the server implementation before configuring a provider.
Important: Never put SMTP passwords, app passwords, or provider API keys in variables prefixed with `VITE_`. Do not paste them into chat, README files, screenshots, commits, or public issue trackers.
Google Sign-In
Variable	Purpose
`GOOGLE_CLIENT_ID`	Server-side Google OAuth client identifier
`VITE_GOOGLE_CLIENT_ID`	Public Google client identifier used by the browser integration
The client ID is not a private secret, but OAuth client secrets (if used by a provider flow) must remain server-side. Configure authorized origins and callback URLs in the Google Cloud project to match the actual deployment.
Cloudflare Turnstile
Variable	Purpose
`TURNSTILE_SITE_KEY`	Public Turnstile site key
`VITE_TURNSTILE_SITE_KEY`	Public site key exposed to the Vite frontend
`TURNSTILE_SECRET_KEY`	Private server-side verification key
`TURNSTILE_STRICT`	Optional strict-mode configuration recognized by the server
The secret key must only be configured on the backend. Add the real development and production hostnames to the Turnstile widget configuration.
Optional integrations
Variable	Purpose
`DISCORD_WEBHOOK_URL`	Optional server-side Discord webhook integration
Treat webhook URLs as credentials. Keep them private and rotate them if exposed.
> The environment variable list above documents names found in the supplied project source and example configuration. The exact variables required depend on which features and deployment mode are enabled.
Running the Application
Start the combined development application
```bash
npm run dev
```
Start the frontend only
```bash
npm run dev:client
```
Start the backend only
```bash
npm run dev:server
```
The frontend API client supports an optional `VITE_API_BASE_URL`. When it is empty, the application uses relative `/api` paths, which are expected to be handled by the configured development proxy or production routing.
Build and Quality Checks
Run the available project checks:
```bash
npm run typecheck
npm test
npm run lint
npm run build
```
Additional scripts:
```bash
npm run typecheck:client
npm run typecheck:server
npm run build:client
npm run build:server
npm run preview
```
`lint` currently runs TypeScript checks; it is not a separate ESLint rule set in the supplied `package.json`.
The production build creates frontend output in `dist/` and server compilation output in `dist-server/`.
Application Features
The supplied source includes the following application areas:
Public homepage and service information
Contact and project enquiry forms
Client registration and login
Client dashboard and project-related views
Administrative pages and protected administrative API routes
Google Sign-In integration
Password recovery and password reset pages
Cloudflare Turnstile integration on supported authentication forms
English/Hindi interface support
Light/dark theme controls
Referral-related application functionality
The availability of a feature in source code does not by itself confirm that its external provider is configured or that the feature is operational in a deployed environment.
Authentication and Account Security
Authentication-sensitive operations are handled by the Express API.
The project includes:
Password hash verification using `bcryptjs`
Server-managed session handling
HTTP-only session cookies
Server-side authorization for protected administrative endpoints
Account status checks
Google identity verification through the Google authentication library
Do not trust client-side role values or treat a hidden frontend route as authorization. All privileged operations must be checked by the server.
Never expose passwords, password hashes, session cookies, OAuth credentials, reset tokens, or private provider keys in logs or client responses.
Password Recovery and Email Delivery
The password recovery flow uses the following server endpoints:
Method	Endpoint	Purpose
`POST`	`/api/auth/forgot`	Request a password-reset email
`POST`	`/api/auth/forgot-password`	Compatibility alias for reset requests
`GET`	`/api/auth/reset/validate`	Validate a reset token
`POST`	`/api/auth/reset`	Complete a password reset
`POST`	`/api/auth/reset-password`	Compatibility alias for completing a reset
The server implementation is designed to:
Generate a cryptographically random reset token.
Store a hash of the token rather than the raw token.
Apply a limited validity period.
Reject invalid, expired, or previously used tokens.
Avoid revealing whether an email address is registered.
Require the configured email transport before creating an active reset token; delivery failures are logged without revealing account existence.
Revoke existing sessions after a successful password reset.
Email delivery checklist
If reset messages do not arrive:
Confirm the backend has the required email-provider configuration.
Check the backend hosting logs for sanitized email transport errors.
Confirm the provider accepts the sender identity.
Check spam and provider suppression/bounce logs.
Confirm the configured frontend origin points to the deployed application.
Confirm the reset URL opens the correct application route.
Verify that the reset token is still valid and has not already been used.
An HTTP success response should not be interpreted as proof of inbox delivery. Provider acceptance and final inbox delivery are different stages.
Cloudflare Turnstile
Turnstile is used as an anti-abuse challenge on supported authentication flows.
Deployment checklist:
Configure the public site key for the frontend build.
Configure the private secret key only on the backend.
Register the exact hostnames used by local development and production.
Ensure the browser can load Cloudflare challenge resources.
Verify tokens on the server before accepting protected requests.
Do not disable verification or bypass the challenge to work around an integration error.
Google Sign-In
Google Sign-In requires a configured Google OAuth client and matching authorized origins.
Before enabling it in a deployment:
Configure the OAuth consent and client settings in Google Cloud.
Add the correct frontend origin.
Google Identity Services uses `POST /api/auth/google`; no `/api/auth/google/callback` route is required.
Configure the client ID in the appropriate server and frontend environment settings.
Test the complete sign-in flow using a safe test account.
Never place a Google client secret in frontend variables or browser code.
Database and Migrations
The project uses PostgreSQL. SQL migrations are located in `server/migrations/`.
The supplied migrations include the initial application tables and additional authentication/session and referral-related structures.
Before applying migrations to any shared or production database:
Back up the database using the hosting provider's supported process.
Review the migration SQL and its expected effects.
Confirm the target database and environment.
Apply changes through the approved deployment process.
Verify application behavior after the migration.
Do not drop, reset, or reseed a production database as a routine troubleshooting step. Preserve existing user accounts and project records.
Deployment Overview
The supplied `vercel.json` configures the frontend build and routes `/api/*` requests to the configured Express backend origin.
A typical deployment separates responsibilities:
Frontend hosting
Configure the frontend build command and output directory from `vercel.json`:
Build command: `npm run build:client`
Output directory: `dist`
The existing `/api` rewrite in `vercel.json` proxies same-origin API requests to the configured Render backend. For a direct cross-origin deployment, set `VITE_API_BASE_URL` to the exact Render backend origin (without `/api` or a trailing slash) instead. Keep `FRONTEND_URL` on the backend set to the exact Vercel origin in either mode.
Set only browser-safe build variables in the frontend hosting environment. In particular, never configure database credentials, SMTP passwords, Turnstile secret keys, or other private credentials as `VITE_*` variables.
Backend hosting
Deploy the Express server using the server build/start scripts:
```bash
npm run build:server
npm run start:server
```
Configure private server environment variables in the backend hosting provider's secret/environment settings.
The backend needs network access to the configured PostgreSQL database and email provider. Set `FRONTEND_URL` to the exact Vercel origin and configure OAuth/Turnstile hostnames for that domain. Production startup fails closed if the database, migrations, frontend origin, or referral HMAC secret is missing.

See [docs/SECURITY_ROLLOUT.md](docs/SECURITY_ROLLOUT.md) for backup, administrator rotation, existing-account verification, migration, staged rollout, and rollback steps.
Deployment settings can differ by hosting provider. Verify the provider's current Node.js runtime and start-command requirements before deployment.
Security and Privacy
Security is a shared responsibility across application code, deployment settings, and third-party providers.
Never commit or publish
`.env` or `.env.local` files
Database connection strings
SMTP passwords or app passwords
OAuth client secrets
Turnstile secret keys
API keys and webhook URLs
Session cookies or bearer tokens
Password reset links or raw reset tokens
User exports, private customer information, or production logs containing personal data
Repository hygiene
The supplied `.gitignore` excludes environment files. Keep this protection in place. Before committing, inspect staged files and verify that no secrets, private exports, or user data are included.
If a credential is accidentally exposed, revoke or rotate it with the relevant provider. Removing it from the latest commit alone does not make an exposed credential safe.
Responsible handling of personal data
Collect only information required for the application's purpose.
Avoid placing personal data in debug logs.
Restrict administrative data access to authorized users.
Use HTTPS in production.
Keep dependencies and hosting runtimes maintained.
Apply database backups and access controls appropriate to the deployment.
Follow applicable privacy and data-protection requirements.
Troubleshooting
API returns `401`
Check the endpoint response and server logs. A session lookup may return an unauthenticated result when no valid session cookie exists. Confirm whether the request was expected to be authenticated before treating it as a defect.
Password-reset email does not arrive
Check backend email configuration, provider acceptance/rejection, sender verification, bounce/suppression status, spam folder, and the generated frontend origin. Do not share SMTP credentials when requesting help.
Turnstile challenge fails
Check the registered hostname, public/private key pairing, browser access to Cloudflare challenge resources, and server-side Siteverify result. Do not bypass verification.
Frontend cannot reach the API
Check `VITE_API_BASE_URL`, Vercel routing, backend availability, CORS allowed origins, and the browser Network panel. Avoid posting request headers containing cookies or tokens.
Database connection fails
Check backend database configuration, provider status, network access, SSL requirements, and sanitized server logs. Never paste the full database URL into an issue or chat.
Contributing
When contributing:
Work on a focused change.
Preserve existing application behavior unless the change explicitly requires otherwise.
Avoid destructive database operations.
Add or update tests where practical.
Run the relevant type checks and production build.
Document required configuration by variable name only—never by secret value.
Do not commit, push, or deploy without the repository owner's approval.
---
Project Identity
THE CREATORS  
Build. Break. On Demand.
For project enquiries, use the contact options provided by the official application.
keermanoj99@gmail.com