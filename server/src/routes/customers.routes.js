/**
 * Admin > Customers: storefront customer accounts.
 * Viewing needs orders.read (the same customer data the Orders screen shows);
 * deleting an account needs orders.delete. Orders are never deleted with an account.
 */
const router = require('express').Router();
const auth = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const { asyncHandler } = require('../middleware/errorHandler');
const loggerService = require('../services/logger.service');
const customers = require('../services/customer.service');

const id = (req) => parseInt(req.params.id, 10);
const log = (req, action, label) => loggerService.logAction({
  userId: req.user?.id, userEmail: req.user?.email, action, category: 'orders',
  targetType: 'customer', targetId: id(req), targetLabel: label, req,
});

router.use(auth());

router.get('/', requirePermission('orders.read'), asyncHandler(async (req, res) => {
  res.json({ data: await customers.adminList(req.query) });
}));
router.get('/:id', requirePermission('orders.read'), asyncHandler(async (req, res) => {
  res.json({ data: await customers.adminGet(id(req)) });
}));
router.post('/:id/verify', requirePermission('orders.update'), asyncHandler(async (req, res) => {
  const r = await customers.adminVerify(id(req));
  await log(req, 'VERIFY_CUSTOMER_EMAIL', `customer #${id(req)}`);
  res.json({ data: r });
}));
router.post('/:id/reset-password', requirePermission('orders.update'), asyncHandler(async (req, res) => {
  const r = await customers.adminSendReset(id(req));
  await log(req, 'SEND_CUSTOMER_PASSWORD_RESET', r.email);
  res.json({ data: r });
}));
router.delete('/:id', requirePermission('orders.delete'), asyncHandler(async (req, res) => {
  const r = await customers.adminDelete(id(req));
  await log(req, 'DELETE_CUSTOMER', r.email);
  res.json({ data: r });
}));

module.exports = router;
