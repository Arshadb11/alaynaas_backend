/**
 * Admin > Storefront > Coupons: discount codes for the checkout.
 * Guarded like the other Storefront modules (settings.read / settings.update).
 */
const router = require('express').Router();
const Joi = require('joi');
const auth = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const validate = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');
const couponService = require('../services/coupon.service');

const createSchema = Joi.object({
  code: Joi.string().trim().uppercase().pattern(/^[A-Z0-9-]{3,40}$/).required(),
  description: Joi.string().trim().max(255).allow('', null).optional(),
  percent_off: Joi.number().min(0).max(100).required(),
  product_id: Joi.number().integer().positive().allow(null).optional(),
  max_units: Joi.number().integer().min(1).allow(null).optional(),
  free_shipping: Joi.boolean().optional(),
  max_uses: Joi.number().integer().min(1).allow(null).optional(),
  per_phone: Joi.number().integer().min(1).allow(null).optional(),
  starts_at: Joi.date().allow(null, '').optional(),
  ends_at: Joi.date().allow(null, '').optional(),
  is_active: Joi.boolean().optional(),
}).or('percent_off', 'free_shipping');

const updateSchema = Joi.object({
  code: Joi.string().trim().uppercase().pattern(/^[A-Z0-9-]{3,40}$/).optional(),
  description: Joi.string().trim().max(255).allow('', null).optional(),
  percent_off: Joi.number().min(0).max(100).optional(),
  product_id: Joi.number().integer().positive().allow(null).optional(),
  max_units: Joi.number().integer().min(1).allow(null).optional(),
  free_shipping: Joi.boolean().optional(),
  max_uses: Joi.number().integer().min(1).allow(null).optional(),
  per_phone: Joi.number().integer().min(1).allow(null).optional(),
  starts_at: Joi.date().allow(null, '').optional(),
  ends_at: Joi.date().allow(null, '').optional(),
  is_active: Joi.boolean().optional(),
}).min(1);

router.use(auth());

router.get('/', requirePermission('settings.read'), asyncHandler(async (req, res) => {
  res.json({ data: await couponService.list() });
}));
router.post('/', requirePermission('settings.update'), validate(createSchema), asyncHandler(async (req, res) => {
  res.status(201).json({ data: await couponService.create(req.body, req.user, req) });
}));
router.put('/:id', requirePermission('settings.update'), validate(updateSchema), asyncHandler(async (req, res) => {
  res.json(await couponService.update(parseInt(req.params.id, 10), req.body, req.user, req));
}));
router.delete('/:id', requirePermission('settings.update'), asyncHandler(async (req, res) => {
  res.json(await couponService.remove(parseInt(req.params.id, 10), req.user, req));
}));

module.exports = router;
