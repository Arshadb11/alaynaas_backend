/**
 * ATELIER CONSTANTS — CommonJS copy of atelier-constants.js for the server. Keep both in sync.
 */
const ATELIER_STATUSES = ['created', 'reserved', 'contacted', 'ordered', 'gift_given', 'archived'];
const ATELIER_SAMPLE_COUNT = 5;
const ATELIER_SAMPLE_KINDS = {
  vial: { size: '2ml sample', en: '2ml vial', ar: 'قارورة 2 مل' },
  bakhoor: { size: '1 pc sample', en: '1 piece of bakhoor', ar: 'قطعة بخور واحدة' },
  maattar: { size: '2 pcs sample', en: "2 pieces of oud ma'attar", ar: 'قطعتان من العود المعطّر' },
};
const ATELIER_SAMPLES_PER_PHONE_DAYS = 30;

module.exports = { ATELIER_STATUSES, ATELIER_SAMPLE_COUNT, ATELIER_SAMPLE_KINDS, ATELIER_SAMPLES_PER_PHONE_DAYS };
