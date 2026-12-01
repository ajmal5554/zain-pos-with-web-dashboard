import { io } from 'socket.io-client';
import { API_URL } from './config';

export const socket = io(API_URL, {
    autoConnect: typeof window !== 'undefined' && Boolean(localStorage.getItem('token')),
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    auth: (cb) => {
        const token = localStorage.getItem('token');
        cb({ token });
    },
});

socket.on('connect', () => {
    console.log('socket connected:', socket.id);
});

socket.on('disconnect', () => {
    console.log('socket disconnected');
});

socket.on('sale:batch', (data) => {
    console.log('Real-time Sale Event Received:', data);
});
