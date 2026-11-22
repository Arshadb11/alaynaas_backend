/**
 * Atelier presentation config (Admin > Storefront > Atelier).
 * Status keys come from @shared/atelier-constants; labels and badge colours live here.
 */
import { ATELIER_STATUSES, ATELIER_SAMPLE_COUNT } from '@shared/atelier-constants';

export { ATELIER_STATUSES, ATELIER_SAMPLE_COUNT };

export const ATELIER_STATUS_CONFIG = {
  created: { label: 'Played', className: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300' },
  reserved: { label: 'Claimed', className: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
  contacted: { label: 'Contacted', className: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300' },
  ordered: { label: 'Ordered', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' },
  gift_given: { label: 'Samples given', className: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300' },
  archived: { label: 'Archived', className: 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400' },
};

export const getAtelierStatus = (status) => ATELIER_STATUS_CONFIG[status] || ATELIER_STATUS_CONFIG.created;

export const ATELIER_ANSWER_LABELS = {
  who: 'For', mood: 'Mood', place: 'Place', occasion: 'Occasion', loves: 'Loves', avoid: 'Avoids',
};
