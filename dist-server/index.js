import 'dotenv/config';
import path from 'path';
import fs from 'fs';
import express from 'express';
import { app } from './app.js';
import { runMigrations } from './migrate.js';
import { isDbConfigured, checkDbConnection } from './db.js';
import { assertProductionSecurityConfig } from './security-config.js';
// Port resolution:
// In the AI Studio / Cloud Run container environment:
// Nginx listens on 8080 (Cloud Run external ingress) and proxies all app traffic to http://localhost:3000 (DEFAULT_APP_PORT).
// When running in production (compiled dist-server/index.js or NODE_ENV=production or Cloud Run deployment),
// the Express server MUST listen on DEFAULT_APP_PORT (3000) so Nginx and Cloud Run health probes succeed.
// In direct/standalone environments without an internal Nginx proxy (e.g. Render, standard container), listen on PORT.
// In local dev mode with Vite already listening on 3000, fallback to SERVER_PORT or 5000.
const isCompiledProductionServer = !process.argv[1]?.includes('server/index.ts');
let PORT;
if (isCompiledProductionServer) {
    PORT = Number(process.env.DEFAULT_APP_PORT) || Number(process.env.PORT) || 3000;
}
else {
    PORT = Number(process.env.SERVER_PORT) || 5000;
}
async function bootstrap() {
    if (process.env.NODE_ENV === 'production')
        assertProductionSecurityConfig();
    console.info('====================================================');
    console.info('   THE CREATORS — Production Backend Core');
    console.info('   "Build. Break. On Demand."');
    console.info('====================================================');
    // Production must never serve authenticated traffic on volatile fallback data.
    if (process.env.NODE_ENV === 'production' && !isDbConfigured) {
        throw new Error('DATABASE_URL is required in production.');
    }
    if (isDbConfigured) {
        const conn = await checkDbConnection();
        if (!conn.ok) {
            if (process.env.NODE_ENV === 'production')
                throw new Error(conn.message);
            console.warn('[Database] PostgreSQL is unreachable.');
        }
        else {
            console.info('[Database] PostgreSQL connection established.');
            const migrations = await runMigrations();
            if (!migrations.success && process.env.NODE_ENV === 'production') {
                throw new Error('Migration failed.');
            }
        }
    }
    else {
        console.info('[Database] DATABASE_URL is not set. Development volatile mode only.');
    }
    // Serve frontend static build in production deployment if dist exists
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
        app.use(express.static(distPath));
        app.get('*', (req, res, next) => {
            if (req.path.startsWith('/api')) {
                return next();
            }
            const indexPath = path.join(distPath, 'index.html');
            if (fs.existsSync(indexPath)) {
                return res.sendFile(indexPath);
            }
            return next();
        });
    }
    // Fallback 404 for any remaining unhandled non-API paths
    app.use((_req, res) => {
        res.status(404).send('Not Found');
    });
    // Start Express listener
    const server = app.listen(PORT, '0.0.0.0', () => {
        console.info(`[Server] Express API listening on http://0.0.0.0:${PORT}`);
        console.info(`[Health] Liveness:  http://localhost:${PORT}/api/health`);
        console.info(`[Health] Readiness: http://localhost:${PORT}/api/ready`);
    });
    // Graceful termination
    const shutdown = (signal) => {
        console.info(`[Server] Received ${signal}. Shutting down gracefully...`);
        server.close(() => {
            console.info('[Server] HTTP server closed.');
            process.exit(0);
        });
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}
bootstrap().catch((err) => {
    console.error('[Fatal Bootstrap Error]: Startup failed. Check the required environment configuration and database connectivity.');
    process.exit(1);
});
