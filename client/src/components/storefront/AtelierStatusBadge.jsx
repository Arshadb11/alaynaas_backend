import { getAtelierStatus } from '../../config/atelierConfig';

/** Lead status pill for Atelier creations. */
export default function AtelierStatusBadge({ status }) {
  const { label, className } = getAtelierStatus(status);
  return <span className={`px-2 py-0.5 rounded text-[11px] whitespace-nowrap ${className}`}>{label}</span>;
}
