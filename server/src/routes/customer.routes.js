/**
 * Storefront customer accounts: /api/store/account/*  and public order tracking: /api/store/track
 * See customer.service.js. Customer tokens are separate from admin tokens.
 */
const router = require('express').Router();
const Joi = require('joi');
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const customers = require('../services/customer.service');

const limiter = (max, minutes, error) => rateLimit({
  windowMs: minutes * 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  message: { success: false, error },
});
const authLimiter = limiter(10, 15, 'Too many attempts. Please wait a few minutes and try again.');
const emailLimiter = limiter(5, 60, 'Too many requests. Please try again later.');
const trackLimiter = limiter(15, 15, 'Too many attempts. Please wait a few minutes and try again.');
const accountLimiter = limiter(120, 1, 'Too many requests. Please try again in a minute.');

const email = Joi.string().trim().lowercase().email().max(150).required();
const password = Joi.string().min(8).max(100).required()
  .messages({ 'string.min': 'Your password needs at least 8 characters.' });
const phone = Joi.string().trim().pattern(/^[+0-9 ()-]{7,20}$/).allow('', null)
  .messages({ 'string.pattern.base': 'Please enter a valid phone number.' });
const token = Joi.string().trim().hex().length(64).required();
const lang = Joi.string().valid('en', 'ar').optional(); // language of the emails

const ok = (fn) => async (req, res, next) => {
  try { res.json({ success: true, data: await fn(req) }); } catch (e) { next(e); }
};

/** Requires a signed-in customer. */
async function customerAuth(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const c = h.startsWith('Bearer ') ? await customers.fromToken(h.slice(7)) : null;
    if (!c) return res.status(401).json({ success: false, error: 'Please sign in again.', code: 'SIGNED_OUT' });
    req.customer = c;
    next();
  } catch (e) { next(e); }
}

/** Attaches the customer when a valid token is sent; never blocks (used by checkout). */
async function optionalCustomer(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) req.customer = await customers.fromToken(h.slice(7));
  } catch { /* guest checkout */ }
  next();
}

const account = require('express').Router();

account.post('/register', authLimiter, validate(Joi.object({
  name: Joi.string().trim().min(2).max(150).required(), email, password, phone: phone.optional(), lang,
}), 'body'), ok((req) => customers.register(req.body)));

account.post('/login', authLimiter, validate(Joi.object({ email, password: Joi.string().max(100).required() }), 'body'),
  ok((req) => customers.login(req.body)));

account.post('/forgot', emailLimiter, validate(Joi.object({ email, lang }), 'body'), ok((req) => customers.forgot(req.body)));
account.post('/reset', authLimiter, validate(Joi.object({ token, password }), 'body'), ok((req) => customers.reset(req.body)));
account.post('/verify', authLimiter, validate(Joi.object({ token }), 'body'), ok((req) => customers.verify(req.body)));

account.use(accountLimiter, customerAuth);
account.post('/verify/resend', emailLimiter, ok((req) => customers.resendVerify(req.customer)));
account.get('/me', ok((req) => customers.me(req.customer)));
account.put('/me', validate(Joi.object({
  name: Joi.string().trim().min(2).max(150).optional(), phone: phone.optional(),
}).min(1), 'body'), ok((req) => customers.updateMe(req.customer, req.body)));
account.put('/password', validate(Joi.object({
  current_password: Joi.string().max(100).required(), new_password: password,
}), 'body'), ok((req) => customers.changePassword(req.customer, req.body)));

const addressSchema = Joi.object({
  label: Joi.string().trim().max(60).allow('', null).optional(),
  name: Joi.string().trim().min(2).max(150).required(),
  phone: phone.optional(),
  emirate: Joi.number().integer().min(0).max(20).required(),
  line: Joi.string().trim().min(5).max(500).required(),
  is_default: Joi.boolean().optional(),
});
const idParam = (req) => parseInt(req.params.id, 10);
account.get('/addresses', ok((req) => customers.addresses(req.customer)));
account.post('/addresses', validate(addressSchema, 'body'), ok((req) => customers.saveAddress(req.customer, null, req.body)));
account.put('/addresses/:id', validate(addressSchema, 'body'), ok((req) => customers.saveAddress(req.customer, idParam(req), req.body)));
account.post('/addresses/:id/default', ok((req) => customers.makeDefault(req.customer, idParam(req))));
account.delete('/addresses/:id', ok((req) => customers.deleteAddress(req.customer, idParam(req))));

account.get('/orders', ok((req) => customers.orders(req.customer)));
account.get('/orders/:number', ok((req) => customers.order(req.customer, String(req.params.number).slice(0, 64))));

router.use('/account', account);

// First-party analytics events from the storefront (see analytics.service.js). Always answers 204.
const collectLimiter = limiter(240, 1, 'Too many requests.');
// "/activity" is the main path (ad blockers often block anything named "collect"); "/collect" kept for old pages
// Checkout drafts for abandoned-cart follow-up (saved once an email or phone is typed)
const draftLimiter = limiter(60, 10, 'Too many requests.');
router.post('/checkout-draft', draftLimiter, validate(Joi.object({
  token: Joi.string().hex().length(32).allow('', null).optional(),
  name: Joi.string().trim().max(150).allow('').optional(),
  email: Joi.string().trim().max(150).allow('').optional(),
  phone: Joi.string().trim().max(30).allow('').optional(),
  lang: Joi.string().valid('en', 'ar').optional(),
  items: Joi.array().max(30).items(Joi.object().unknown(true)).required(),
}), 'body'), ok((req) => require('../services/abandoned.service').saveDraft(req.body)));
router.get('/checkout-draft/:token', trackLimiter, ok((req) => require('../services/abandoned.service').getDraftItems(req.params.token)));

router.post(['/activity', '/collect'], collectLimiter, async (req, res) => {
  try { await require('../services/analytics.service').collect(req.body || {}, req); } catch (e) { require('../config/winston').warn(`[analytics] ${e.message}`); }
  res.status(204).end();
});
router.post('/track', trackLimiter, validate(Joi.object({
  order_number: Joi.string().trim().max(64).required(),
  contact: Joi.string().trim().max(150).required(),
}), 'body'), ok((req) => customers.track(req.body)));

module.exports = router;
module.exports.optionalCustomer = optionalCustomer;
