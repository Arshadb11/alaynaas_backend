const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config/env');
const { errorHandler } = require('./middleware/errorHandler');
const requestLogger = require('./middleware/requestLogger');

// Routes
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const roleRoutes = require('./routes/role.routes');
const logRoutes = require('./routes/log.routes');
const countryRoutes = require('./routes/country.routes');
const path = require('path');
const catalogRoutes = require('./routes/catalog.routes');
const productRoutes = require('./routes/product.routes');
const fileRoutes = require('./routes/file.routes');
const fragranceRoutes = require('./routes/fragrance.routes');
const orderRoutes = require('./routes/order.routes');
const storeRoutes = require('./routes/store.routes');
const settingsRoutes = require('./routes/settings.routes');

const app = express();

// Behind Vercel's proxy: trust X-Forwarded-For so req.ip is the real client IP
app.set('trust proxy', 1);

// ── Scheduled Jobs (Vercel Cron) ────────────────────────
// Vercel calls this daily (see vercel.json) with "Authorization: Bearer <CRON_SECRET>".
app.get('/api/cron/trash-purge', async (req, res) => {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  await require('./jobs/trashPurge').runTrashPurge();
  // Abandoned browser→Blob uploads (user closed the tab mid-upload) older than a day
  const staleUploads = await require('./services/storage.service').purgeIncoming().catch(() => 0);
  // Analytics: events older than 25 months, live rows older than 2 days
  await require('./services/analytics.service').purge().catch(() => {});
  await require('./services/abandoned.service').purge().catch(() => {});
  res.json({ ok: true, staleUploads });
});

// ── Core Middleware ─────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));
app.use(cors({
  origin: config.cors.origin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ── Uploaded Files ──────────────────────────────────────
// Local dev: served from server/uploads. Production: files live in Vercel Blob, so
// /uploads/<path> redirects to the public Blob URL (same path), keeping stored URLs valid.
const storage = require('./services/storage.service');
if (storage.useBlob) {
  app.get('/uploads/{*splat}', (req, res) => {
    const rel = [].concat(req.params.splat || []).join('/');
    res.set('Cache-Control', 'public, max-age=86400');
    res.redirect(302, storage.publicUrl(rel));
  });
} else {
  app.use('/uploads', express.static(path.join(__dirname, '../uploads')));
}

// ── Request Logger (all API hits) ───────────────────────
app.use('/api', requestLogger('admin_panel'));

// ── Health Check ────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ── Self-applying schema: separate 10ml stock column (one check per instance) ──
const { ensureVariantStockSchema } = require('./services/variantStock');
app.use('/api', (req, res, next) => {
  ensureVariantStockSchema().then(() => next(), (e) => next(e));
});
// One-time SKU clean-up (ALY-EDP-001 style); a no-op once it has run (see jobs/skuMigration.js)
const skuMigration = require('./jobs/skuMigration');
app.use('/api', (req, res, next) => { skuMigration.runOnce().then(() => next()); });
// Prepared journal guides, added once as unpublished drafts (see jobs/journalSeed.js)
const journalSeed = require('./jobs/journalSeed');
app.use('/api', (req, res, next) => { journalSeed.runOnce().then(() => next()); });
// One-time data corrections without an Admin screen (see jobs/dataFixes.js)
const dataFixes = require('./jobs/dataFixes');
app.use('/api', (req, res, next) => { dataFixes.runOnce().then(() => next()); });

// ── API Routes ──────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/roles', roleRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/countries', countryRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/pages', require('./routes/pages.routes'));
app.use('/api/journal', require('./routes/journal.routes'));
app.use('/api/contact-messages', require('./routes/contact.routes'));
app.use('/api/atelier', require('./routes/atelier.routes'));
app.use('/api/coupons', require('./routes/coupon.routes'));
app.use('/api/reviews', require('./routes/reviews.routes'));
app.use('/api/products', productRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/uploads', require('./routes/upload.routes'));
app.use('/api/fragrance', fragranceRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/customers', require('./routes/customers.routes'));
app.use('/api/analytics', require('./routes/analytics.routes'));
app.use('/api/abandoned-carts', require('./routes/abandoned.routes'));
// Customer accounts + order tracking (personal data: never cached)
app.use('/api/store', (req, res, next) => {
  if (req.path.startsWith('/account') || req.path === '/track') res.set('Cache-Control', 'no-store');
  next();
}, require('./routes/customer.routes'));
app.use('/api/store', storeRoutes);
app.use('/api/settings', settingsRoutes);

// ── 404 Handler ─────────────────────────────────────────
app.use('/api/{*splat}', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// ── Global Error Handler (must be last) ─────────────────
app.use(errorHandler);

module.exports = app;
