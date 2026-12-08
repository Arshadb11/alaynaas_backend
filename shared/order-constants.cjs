/**
 * ORDER CONSTANTS & DOMAIN REGISTRY — Single Source of Truth
 * 
 * Shared between Server (Node.js CommonJS) and Client (Vite ES Modules).
 * Both API validation schemas (Joi) and Frontend UI registries import from here.
 */

// Canonical Fulfillment & Lifecycle Order Statuses
const ORDER_STATUSES = [
  'pending_payment',
  'processing',
  'confirmed',
  'packed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
  'returned',
  'on_hold',
  'failed',
];

// Order numbers: AL-1001, AL-1002, ... one running number for every country
const ORDER_NUMBER_PREFIX = 'AL-';
const ORDER_NUMBER_START = 1001;

// Canonical Payment Statuses
const PAYMENT_STATUSES = [
  'paid',
  'unpaid',
  'authorized',
  'partially_refunded',
  'refunded',
  'failed',
];

// Supported GCC/Regional Payment Methods
const PAYMENT_METHODS = [
  'credit_card',
  'apple_pay',
  'tabby',
  'tamara',
  'mada',
  'knet',
  'cash_on_delivery',
  'bank_transfer',
  'pos_terminal',
];

// Payment Ledger Transaction Types
const TRANSACTION_TYPES = [
  'authorization',
  'capture',
  'refund',
  'void',
  'cod_collection',
];

// Standard Linear Fulfillment Progression Stepper
const STATUS_PROGRESSION = [
  'confirmed',
  'packed',
  'shipped',
  'delivered',
];

// Which statuses an order can move to from each status (admin "Update Status").
// Steps can be skipped forward (e.g. confirmed -> delivered) and a mistake stepped back
// (e.g. shipped -> packed). A cancelled order can be reopened; stock is taken again and the
// change is refused if there is not enough. Refunded is final.
const ALLOWED_STATUS_TRANSITIONS = {
  pending_payment: ['processing', 'confirmed', 'on_hold', 'failed', 'cancelled'],
  processing: ['confirmed', 'packed', 'shipped', 'delivered', 'on_hold', 'cancelled'],
  confirmed: ['processing', 'packed', 'shipped', 'delivered', 'on_hold', 'cancelled'],
  packed: ['confirmed', 'shipped', 'delivered', 'on_hold', 'cancelled'],
  shipped: ['packed', 'delivered', 'returned', 'cancelled'],
  delivered: ['shipped', 'returned', 'refunded'],
  on_hold: ['pending_payment', 'processing', 'confirmed', 'packed', 'shipped', 'cancelled'],
  cancelled: ['processing', 'confirmed', 'on_hold'],
  refunded: [],
  returned: ['refunded', 'delivered'],
  failed: ['pending_payment', 'processing', 'cancelled'],
};

// Helper validation checks
function isValidOrderStatus(status) {
  return ORDER_STATUSES.includes(status);
}

function isValidPaymentStatus(status) {
  return PAYMENT_STATUSES.includes(status);
}

function isValidPaymentMethod(method) {
  return PAYMENT_METHODS.includes(method);
}

// Support both CommonJS (server) and ES modules (client)
module.exports = {
  ORDER_STATUSES,
  ALLOWED_STATUS_TRANSITIONS,
  ORDER_NUMBER_PREFIX,
  ORDER_NUMBER_START,
  PAYMENT_STATUSES,
  PAYMENT_METHODS,
  TRANSACTION_TYPES,
  STATUS_PROGRESSION,
  isValidOrderStatus,
  isValidPaymentStatus,
  isValidPaymentMethod,
};
