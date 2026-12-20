import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { initSocket } from './socket';
import authRoutes from './routes/auth';
import salesRoutes from './routes/sales';
import inventoryRoutes from './routes/inventory';
import invoicesRoutes from './routes/invoices';
import reportsRoutes from './routes/reports';
import syncRoutes from './routes/sync';
import maintenanceRoutes from './routes/maintenance';
import activityRoutes from './routes/activity';
import notificationRoutes from './routes/notifications';
import adminRoutes from './routes/admin';
import customersRoutes from './routes/customers';
import whatsappRoutes from './routes/whatsapp';
import socialRoutes from './routes/social';
import cashDrawerRoutes from './routes/cashDrawer';
import managerRoutes from './routes/manager';
import mcpRoutes from './routes/mcp';
import { oauthRouter, wellKnownRouter } from './routes/oauth';
import { ensureLocalDefaults } from './bootstrap';
import { prisma } from './lib/prisma';
import { buildCorsOptions, validateStartupSecurityConfig } from './lib/security';
import { processDueSocialPosts } from './services/socialPublisher';
import { syncAllPostInsights } from './services/socialInsights';

dotenv.config();
validateStartupSecurityConfig();

const app = express();
app.set('trust proxy', 1);
const httpServer = createServer(app); // Create HTTP server
const io = initSocket(httpServer); // Initialize Socket.IO

const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
}));
const publicMcpCors = cors({
    origin: '*',
    credentials: false,
    allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'x-mcp-token'],
    exposedHeaders: ['Mcp-Session-Id', 'WWW-Authenticate'],
});

app.use('/.well-known', publicMcpCors);
app.use('/oauth', publicMcpCors);
app.use('/mcp', publicMcpCors);
app.use('/api', cors(buildCorsOptions()));
app.use(
    express.json({
        limit: '50mb',
        verify: (req, _res, buf) => {
            (req as any).rawBody = buf;
        },
    })
);
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Routes
app.get('/', (req, res) => {
    res.json({
        message: '🚀 Zain POS API is running',
        endpoints: ['/api/auth', '/api/sales', '/api/inventory', '/api/invoices', '/api/reports'],
        health: '/health'
    });
});

app.use('/api/auth', authRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/invoices', invoicesRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/sync', syncRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/activity', activityRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/customers', customersRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/social', socialRoutes);
app.use('/api/cash-drawer', cashDrawerRoutes);
app.use('/api/manager', managerRoutes);
app.use('/.well-known', wellKnownRouter);
app.use('/oauth', oauthRouter);
app.use('/mcp', mcpRoutes);

const socialSchedulerPrisma = prisma;
const INSIGHTS_SYNC_INTERVAL_MS = 6 * 60 * 60_000; // Every 6 hours so serverless Postgres can auto-suspend between runs
let lastInsightsSyncMs = Date.now();
setInterval(() => {
    processDueSocialPosts(socialSchedulerPrisma).catch((err) =>
        console.warn('Social scheduler tick error:', err?.message || err)
    );
    const now = Date.now();
    if (now - lastInsightsSyncMs >= INSIGHTS_SYNC_INTERVAL_MS) {
        lastInsightsSyncMs = now;
        syncAllPostInsights(socialSchedulerPrisma).catch((err) =>
            console.warn('Social insights sync error:', err?.message || err)
        );
    }
}, 60_000);

// Health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handling
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('SERVER ERROR:', err);
    res.status(500).json({ error: 'Something went wrong!', message: err.message });
});

ensureLocalDefaults().catch((error) => {
    console.error('Failed to initialize API defaults:', error);
});

httpServer.listen(PORT, () => {
    console.log(`🚀 API server running on http://localhost:${PORT}`);
});

