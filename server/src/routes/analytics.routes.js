/**
 * Admin > Analytics: live view and reports (see analytics.service.js).
 * Uses orders.read: the reports show sales, the same data the Orders screen shows.
 */
const router = require('express').Router();
const auth = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const { asyncHandler } = require('../middleware/errorHandler');
const analytics = require('../services/analytics.service');

router.use(auth(), requirePermission('orders.read'));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/live', asyncHandler(async (req, res) => { res.json({ data: await analytics.live() }); }));
router.get('/report', asyncHandler(async (req, res) => {
  res.json({ data: await analytics.report({ from: req.query.from, to: req.query.to }) });
}));

module.exports = router;
