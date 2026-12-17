require('dotenv').config();
const express = require('express');
const cors = require('cors');
const connectDB = require('./config/db');

// Import routes
const authRoutes = require('./routes/authRoutes');
const bookRoutes = require('./routes/bookRoutes');
const bannerRoutes = require('./routes/bannerRoutes');
const referralRoutes = require('./routes/referralRoutes');
const couponRoutes = require('./routes/couponRoutes');
const orderRoutes = require('./routes/orderRoutes');
const cartRoutes = require('./routes/cartRoutes');
const wishlistRoutes = require('./routes/wishlistRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const authorHighlightRoutes = require('./routes/authorHighlightRoutes');
const newsRoutes = require('./routes/newsRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const settingsRoutes = require('./routes/settingsRoutes');

const { notFound, errorHandler } = require('./middleware/errorMiddleware');

const app = express();

// Connect Database
connectDB();

// CORS Configuration
const envOrigins = [
  process.env.CLIENT_URL,
  process.env.ADMIN_URL,
  process.env.ALLOWED_ORIGINS
]
  .filter(Boolean)
  .flatMap(val => val.split(','))
  .map(url => url.trim().replace(/\/$/, ''))
  .filter(Boolean);

const defaultAllowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3003',
  'http://localhost:3004',
  'http://localhost:5173',
  'https://logosbooks.in',
  'https://www.logosbooks.in',
  'https://admin.logosbooks.in',
  'https://tweaki.pw',
  'https://www.tweaki.pw',
  'https://logos-chi-ten.vercel.app',
  'https://logos-4n4d.vercel.app',
  'https://logos-2nkc.vercel.app',
  'https://logos-delta-eight.vercel.app'
];

const allowedOrigins = [...new Set([...defaultAllowedOrigins, ...envOrigins])];

const isOriginAllowed = (origin) => {
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/$/, '').toLowerCase();

  // 1. Check exact match in allowed origins list
  if (allowedOrigins.some(o => o.toLowerCase() === cleanOrigin)) return true;

  // 2. Allow any domain/subdomain of logosbooks.in (e.g. logosbooks.in, www.logosbooks.in, admin.logosbooks.in)
  if (/^https?:\/\/([a-z0-9-]+\.)*logosbooks\.in$/i.test(cleanOrigin)) return true;

  // 3. Allow Vercel preview/production deployments
  if (cleanOrigin.endsWith('.vercel.app')) return true;

  // 4. Allow tweaki.pw domains
  if (/^https?:\/\/([a-z0-9-]+\.)*tweaki\.pw$/i.test(cleanOrigin)) return true;

  // 5. Allow localhost & 127.0.0.1 in development or local testing
  if (cleanOrigin.includes('localhost') || cleanOrigin.includes('127.0.0.1')) return true;

  return false;
};

const corsOptions = {
  origin: function (origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      console.warn(`[CORS] Blocked request from unauthorized origin: ${origin}`);
      callback(new Error(`Blocked by CORS policy: Origin ${origin} not allowed`));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'Cache-Control',
    'Pragma',
    'x-guest-id',
    'x-guest-session-id',
    'X-Guest-Id',
    'X-Guest-Session-Id'
  ]
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Disable caching on API routes to ensure live stock updates and product changes are immediately reflected
app.use(['/api', '/logos/api'], (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Body Parsers (preserve rawBody for Razorpay webhook HMAC verification)
app.use(express.json({
  limit: '50mb',
  verify: (req, res, buf) => {
    if (req.originalUrl && req.originalUrl.includes('/razorpay/webhook')) {
      req.rawBody = buf;
    }
  }
}));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Health Check (support root, /logos, /api/health, /logos/api/health)
const healthHandler = (req, res) => {
  res.json({
    status: 'ok',
    app: 'LOGOS Book E-Commerce API',
    timestamp: new Date().toISOString()
  });
};

app.get(['/', '/logos', '/api/health', '/logos/api/health'], healthHandler);

// API Routes - mount on both /api and /logos/api for cPanel subpath compatibility
const routeList = [
  ['/auth', authRoutes],
  ['/books', bookRoutes],
  ['/banners', bannerRoutes],
  ['/referrals', referralRoutes],
  ['/coupons', couponRoutes],
  ['/orders', orderRoutes],
  ['/cart', cartRoutes],
  ['/wishlist', wishlistRoutes],
  ['/reviews', reviewRoutes],
  ['/author-highlights', authorHighlightRoutes],
  ['/news', newsRoutes],
  ['/categories', categoryRoutes],
  ['/settings', settingsRoutes]
];

routeList.forEach(([path, router]) => {
  app.use(`/api${path}`, router);
  app.use(`/logos/api${path}`, router);
});

// Error Middleware
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5001;

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`[LOGOS Server] Running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
  });
}

module.exports = app;
