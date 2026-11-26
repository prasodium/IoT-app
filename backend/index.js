import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';

import db, { admin } from './dbConfig.js';
import http from 'http';
import { Server } from 'socket.io';
import { connectedDevices, lastGasCache, GAS_THROTTLE_MS } from './services/socketStore.js';
import userRoutes from './routes/userRoutes.js';
import motorRoutes from './routes/motorRoutes.js';
import { startScheduler } from './services/schedulerService.js';

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
if (!process.env.JWT_SECRET) {
    if (process.env.NODE_ENV === 'production') {
        console.error('CRITICAL: JWT_SECRET must be set in production.');
        process.exit(1);
    }
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
    console.warn('JWT_SECRET not set; using a random secret for this run (tokens reset on restart).');
}

io.on('connection', (socket) => {
    console.log('[WebSocket] A device connected:', socket.id);

    // ── Fix #4: Validate hexcode exists in Firestore before allowing registration ──
    socket.on('register_device', async (payload) => {
        try {
            const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
            if (!data.hexcode) return;

            // Verify the hexcode actually exists in the database
            const doc = await db.collection('motors').doc(data.hexcode).get();
            if (!doc.exists) {
                console.warn(`[WebSocket] Rejected unknown hexcode: ${data.hexcode}`);
                socket.emit('error_msg', { error: 'Unknown hexcode' });
                return;
            }

            connectedDevices.set(data.hexcode, socket);
            // Store hexcode on the socket itself so disconnect can find it in O(1)
            socket.hexcode = data.hexcode;
            console.log(`[WebSocket] Device ${data.hexcode} registered online`);
        } catch(e) {
            console.error('[WebSocket] register_device error:', e.message);
        }
    });

    // ── Fix #1 & #3: Throttle gas writes & log errors properly ──────────────
    socket.on('gas_update', async (payload) => {
        try {
            const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
            if (!data.hexcode || typeof data.gas_level !== 'number') return;

            const now = Date.now();
            const cached = lastGasCache.get(data.hexcode);

            // Skip Firestore write if value is identical AND within throttle window
            if (cached 
                && cached.value === data.gas_level 
                && (now - cached.timestamp) < GAS_THROTTLE_MS) {
                return; // duplicate within 5s — skip
            }

            // Update cache
            lastGasCache.set(data.hexcode, { value: data.gas_level, timestamp: now });

            await db.collection('motors').doc(data.hexcode).update({ 
                gas_level: data.gas_level,
                last_seen: admin.firestore.Timestamp.now()
            });
        } catch(e) {
            console.warn('[WebSocket] gas_update error:', e.message);
        }
    });

    // ── Disconnect: use stored hexcode for O(1) cleanup ─────────────────────
    socket.on('disconnect', async () => {
        const hexcode = socket.hexcode;
        if (hexcode && connectedDevices.get(hexcode)?.id === socket.id) {
            connectedDevices.delete(hexcode);
            lastGasCache.delete(hexcode);
            console.log(`[WebSocket] Device ${hexcode} went OFFLINE`);
            
            try {
                await db.collection('motors').doc(hexcode).update({
                    last_seen: admin.firestore.Timestamp.now()
                });
            } catch(e) {
                console.warn('[WebSocket] disconnect write error:', e.message);
            }
        }
    });
});

// ─── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// Request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
  next();
});

// ─── Routes ──────────────────────────────────────────────────────────────────
app.get('/', (_req, res) => {
  res.json({ message: 'IoT-app API is running.' });
});

app.use('/auth', userRoutes);
app.use('/motors', motorRoutes);

// ─── 404 Handler ─────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  console.error('[Unhandled Error]', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// ─── Start Server + Scheduler ─────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`[Startup] IoT-app Backend server running on port ${PORT}`);
  startScheduler(5000); // tick every 5 seconds
});
