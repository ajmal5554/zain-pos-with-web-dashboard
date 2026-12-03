import { Server } from 'socket.io';
import { Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import { getShopId } from './lib/runtime';
import { prisma } from './lib/prisma';
import {
    buildCorsOptions,
    DASHBOARD_JWT_AUD,
    DASHBOARD_JWT_TYP,
    requireJwtSecret,
} from './lib/security';

let io: Server;

export const initSocket = (httpServer: HttpServer) => {
    const corsOpts = buildCorsOptions();
    io = new Server(httpServer, {
        cors: {
            origin: corsOpts.origin as any,
            methods: ['GET', 'POST'],
            credentials: corsOpts.credentials,
        },
        // Keep connections alive through Render's 60s idle timeout
        pingInterval: 25000,   // send ping every 25s
        pingTimeout: 10000,    // wait 10s for pong before disconnecting
        // Prefer WebSocket transport for lower latency
        transports: ['websocket', 'polling']
    });

    // Middleware for Auth
    io.use(async (socket, next) => {
        const token = socket.handshake.auth.token || socket.handshake.headers.token;
        if (!token || typeof token !== 'string') {
            return next(new Error("Authentication error: No token"));
        }

        try {
            const decoded = jwt.verify(token, requireJwtSecret()) as any;
            if (
                typeof decoded?.userId !== 'string' ||
                decoded.typ !== DASHBOARD_JWT_TYP ||
                decoded.aud !== DASHBOARD_JWT_AUD
            ) {
                return next(new Error('Authentication error: Invalid token'));
            }
            const user = await prisma.user.findUnique({
                where: { id: decoded.userId },
                select: { isActive: true, tokenVersion: true },
            });
            const expectedVersion = Number((user as any)?.tokenVersion ?? 1);
            if (!user?.isActive || Number(decoded.tokenVersion) !== expectedVersion) {
                return next(new Error('Authentication error: Session unavailable'));
            }
            (socket as any).userId = decoded.userId;
            next();
        } catch {
            next(new Error("Authentication error: Invalid token"));
        }
    });

    io.on('connection', (socket) => {
        const userId = (socket as any).userId;
        console.log(`Client connected: ${socket.id} (User: ${userId})`);

        const shopId = getShopId();

        socket.join(`shop_${shopId}`);
        console.log(`Socket ${socket.id} joined shop_${shopId}`);

        socket.on('disconnect', () => {
            console.log('Client disconnected:', socket.id);
        });
    });

    return io;
};

export const getIO = () => {
    if (!io) {
        throw new Error("Socket.io not initialized!");
    }
    return io;
};
