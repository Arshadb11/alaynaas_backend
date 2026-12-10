/**
 * Admin > Abandoned carts (see abandoned.service.js).
 * Viewing needs orders.read; reminding / dismissing needs orders.update.
 */
const router = require('express').Router();
const auth = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const { asyncHandler } = require('../middleware/errorHandler');
const loggerService = require('../services/logger.service');
const abandoned = require('../services/abandoned.service');

const id = (req) => parseInt(req.params.id, 10);
const log = (req, action, label) => loggerService.logAction({
  userId: req.user?.id, userEmail: req.user?.email, action, category: 'orders', targetType: 'abandoned_cart', targetId: id(req), targetLabel: label, req,
});

router.use(auth());
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/', requirePermission('orders.read'), asyncHandler(async (req, res) => {
  res.json({ data: await abandoned.list({ view: req.query.view, page: req.query.page }) });
}));
router.post('/:id/email', requirePermission('orders.update'), asyncHandler(async (req, res) => {
  const r = await abandoned.sendReminder(id(req));
  await log(req, 'ABANDONED_CART_EMAIL', r.email);
  res.json({ data: r });
}));
router.post('/:id/contacted', requirePermission('orders.update'), asyncHandler(async (req, res) => {
  res.json({ data: await abandoned.markContacted(id(req), req.body?.via) });
}));
router.post('/:id/dismiss', requirePermission('orders.update'), asyncHandler(async (req, res) => {
  res.json({ data: await abandoned.dismiss(id(req)) });
}));

module.exports = router;
