/**
 * ATELIER CONSTANTS — Single Source of Truth
 *
 * The Atelier (storefront /atelier) is a short scent game played online and at events:
 * it picks four perfume samples and one bakhoor or oud ma'attar for each guest.
 * A guest claims the set with name + WhatsApp, which makes it a lead in Admin > Storefront > Atelier.
 *
 * Shared between Server (CommonJS copy: atelier-constants.cjs) and Client (Vite ES Modules).
 */

// Lead lifecycle. 'gift_given' keeps its key for existing rows; it now means the samples were handed over.
const ATELIER_STATUSES = ['created', 'reserved', 'contacted', 'ordered', 'gift_given', 'archived'];

// How many perfume samples a set holds
const ATELIER_SAMPLE_COUNT = 4;

export { ATELIER_STATUSES, ATELIER_SAMPLE_COUNT };
