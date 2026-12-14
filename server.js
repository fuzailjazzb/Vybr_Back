require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const connectDB = require('./src/config/db');
const { attachCallSignaling } = require('./src/socket/callSignaling');

const feedRoutes = require('./src/routes/feed');

const app = express();
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.use('/api/auth', (req, res, next) => {
  console.info('[AUTH REQ]', {
    method: req.method,
    path: req.originalUrl,
    ip: req.ip,
    time: new Date().toISOString(),
  });
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, name: 'vybr-api', time: new Date().toISOString() });
});

app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/feed', feedRoutes);
app.use('/api/radar', require('./src/routes/radar'));
app.use('/api/notifications', require('./src/routes/notifications'));
app.use('/api/messages', require('./src/routes/messages'));
app.use('/api/upload', require('./src/routes/upload'));
app.use('/api/users', require('./src/routes/users'));

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

app.use((err, req, res, next) => {
  if (err?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid resource ID' });
  }
  if (err?.name === 'ValidationError') {
    const firstMsg = Object.values(err.errors || {})[0]?.message;
    return res.status(400).json({ message: firstMsg || 'Validation failed' });
  }
  console.error('[SERVER ERR]', err);
  res.status(err?.status || 500).json({ message: 'Something went wrong' });
});

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
const io = attachCallSignaling(server);
app.set('io', io);

connectDB()
  .then(() => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Vybr API + Socket.IO running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[DB STARTUP ERR]', err);
    process.exit(1);
  });

const shutdown = (signal) => {
  console.info(`[SERVER] ${signal} received, closing cleanly...`);
  if (io) {
    io.close();
  }
  if (server) {
    server.close(() => process.exit(0));
  } else {
    process.exit(0);
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));