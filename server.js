require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const connectDB = require('./src/config/db');

const app = express();
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));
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
app.use('/api/radar', require('./src/routes/radar'));
app.use('/api/notifications', require('./src/routes/notifications'));

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: 'Something went wrong' });
});

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Vybr API running on port ${PORT}`);
  });
});