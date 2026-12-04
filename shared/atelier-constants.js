/**
 * ATELIER CONSTANTS — Single Source of Truth
 *
 * The Atelier (storefront /atelier) is a short scent game played online and at events.
 * From the answers it picks six samples, each in the format of its category:
 * a 2ml perfume vial, one piece of bakhoor or two pieces of oud ma'attar (any mix, purely from the answers).
 * Guests take the samples free and pay only delivery (online), or collect them at the stand (events).
 *
 * Shared between Server (CommonJS copy: atelier-constants.cjs) and Client (Vite ES Modules).
 */

// Lead lifecycle. 'gift_given' keeps its key for existing rows; it now means the samples were handed over.
const ATELIER_STATUSES = ['created', 'reserved', 'contacted', 'ordered', 'gift_given', 'archived'];

// How many samples a set holds
const ATELIER_SAMPLE_COUNT = 6;

// Sample formats. `size` is written on the order line (order_items.size_name), which also tells
// the stock code that the line is a free sample and never touches shop stock.
const ATELIER_SAMPLE_KINDS = {
  vial: { size: '2ml sample', en: '2ml vial', ar: 'قارورة 2 مل' },
  bakhoor: { size: '1 pc sample', en: '1 piece of bakhoor', ar: 'قطعة بخور واحدة' },
  maattar: { size: '2 pcs sample', en: "2 pieces of oud ma'attar", ar: 'قطعتان من العود المعطّر' },
};

// One free sample set per phone number within this many days
const ATELIER_SAMPLES_PER_PHONE_DAYS = 30;

export { ATELIER_STATUSES, ATELIER_SAMPLE_COUNT, ATELIER_SAMPLE_KINDS, ATELIER_SAMPLES_PER_PHONE_DAYS };
