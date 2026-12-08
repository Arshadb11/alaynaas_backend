import { useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import { toast } from '../components/ui/Toast';
import { usePermission } from '../hooks/usePermission';
import OrderStatusBadge from '../components/orders/OrderStatusBadge';
import OrderDetailModal from '../components/orders/OrderDetailModal';
import {
  HiOutlineSearch, HiOutlineX, HiOutlineMail, HiOutlineBadgeCheck, HiOutlineTrash,
  HiOutlineKey, HiOutlineLocationMarker, HiOutlineShoppingBag, HiOutlineChevronRight,
} from 'react-icons/hi';

/**
 * CUSTOMERS
 * Storefront customer accounts (www.alaynaas.com/account). Orders shown per customer include those
 * linked to the account and guest orders placed with the same email (marked "Guest").
 * The team never sees or sets passwords: "Send password reset" emails the customer a link.
 */

const EMIRATES = ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'];
const inputCls = 'w-full px-3 py-2 rounded-lg text-sm border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900 text-surface-900 dark:text-surface-100';
const cardCls = 'rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900';
const fmtDate = (d, time = false) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) }) : '—');
const aed = (n) => `AED ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

function Verified({ ok }) {
  return ok ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
      <HiOutlineBadgeCheck className="w-3.5 h-3.5" /> Verified
    </span>
  ) : (
    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">Not verified</span>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div className={`${cardCls} p-4`}>
      <p className="text-[11px] uppercase tracking-wider text-surface-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-surface-900 dark:text-surface-100">{value}</p>
      {hint && <p className="text-xs text-surface-500 mt-0.5">{hint}</p>}
    </div>
  );
}

function CustomerPanel({ customerId, onClose, onChanged, onOpenOrder }) {
  const canUpdate = usePermission('orders.update');
  const canDelete = usePermission('orders.delete');
  const [c, setC] = useState(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    api.get(`/customers/${customerId}`).then(({ data }) => setC(data.data)).catch(() => toast.error('Failed to load customer'));
  }, [customerId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = async (key, fn, ok) => {
    setBusy(key);
    try { await fn(); toast.success(ok); load(); onChanged(); } catch (e) { toast.error(e.response?.data?.error || 'Action failed'); }
    setBusy('');
  };
  const remove = async () => {
    if (!window.confirm(`Delete the account of ${c.name} (${c.email})?\n\nTheir orders stay in Orders. They can create a new account later with the same email.`)) return;
    setBusy('delete');
    try { await api.delete(`/customers/${c.id}`); toast.success('Account deleted'); onChanged(); onClose(); } catch (e) { toast.error(e.response?.data?.error || 'Delete failed'); setBusy(''); }
  };

  const live = (c?.orders || []).filter((o) => !['cancelled', 'refunded', 'returned', 'failed'].includes(o.status));
  const guestCount = (c?.orders || []).filter((o) => !o.linked).length;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
      <aside className="w-full max-w-xl h-full overflow-y-auto bg-surface-50 dark:bg-surface-950 shadow-xl" onClick={(e) => e.stopPropagation()} aria-label="Customer details">
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-surface-200 dark:border-surface-800 bg-white/90 dark:bg-surface-900/90 backdrop-blur">
          <p className="text-xs uppercase tracking-wider text-surface-500">Customer</p>
          <button type="button" onClick={onClose} className="p-1 text-surface-400 hover:text-surface-700" aria-label="Close"><HiOutlineX className="w-5 h-5" /></button>
        </div>
        {!c ? <p className="p-5 text-sm text-surface-500">Loading…</p> : (
          <div className="p-5 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100">{c.name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-surface-600 dark:text-surface-400">
                <a href={`mailto:${c.email}`} className="hover:text-primary-600">{c.email}</a>
                <Verified ok={c.email_verified} />
              </div>
              {c.phone && <p className="text-sm text-surface-600 dark:text-surface-400 mt-0.5" dir="ltr">{c.phone}</p>}
              <p className="text-xs text-surface-500 mt-2">Joined {fmtDate(c.created_at)} · Last sign-in {fmtDate(c.last_login_at, true)}</p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className={`${cardCls} p-3`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Orders</p><p className="text-lg font-semibold">{c.orders.length}</p></div>
              <div className={`${cardCls} p-3`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Spent</p><p className="text-lg font-semibold">{aed(live.reduce((n, o) => n + o.total, 0))}</p></div>
              <div className={`${cardCls} p-3`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Addresses</p><p className="text-lg font-semibold">{c.addresses.length}</p></div>
            </div>

            {(canUpdate || canDelete) && (
              <div className="flex flex-wrap gap-2">
                {canUpdate && !c.email_verified && (
                  <button type="button" disabled={!!busy} onClick={() => act('verify', () => api.post(`/customers/${c.id}/verify`), 'Email marked as verified')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-surface-300 dark:border-surface-700 hover:bg-white dark:hover:bg-surface-900">
                    <HiOutlineBadgeCheck className="w-4 h-4" /> {busy === 'verify' ? 'Saving…' : 'Mark email verified'}
                  </button>
                )}
                {canUpdate && (
                  <button type="button" disabled={!!busy} onClick={() => act('reset', () => api.post(`/customers/${c.id}/reset-password`), `Reset link emailed to ${c.email}`)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-surface-300 dark:border-surface-700 hover:bg-white dark:hover:bg-surface-900">
                    <HiOutlineKey className="w-4 h-4" /> {busy === 'reset' ? 'Sending…' : 'Send password reset'}
                  </button>
                )}
                <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-surface-300 dark:border-surface-700 hover:bg-white dark:hover:bg-surface-900">
                  <HiOutlineMail className="w-4 h-4" /> Email
                </a>
                {canDelete && (
                  <button type="button" disabled={!!busy} onClick={remove}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 border border-red-200 dark:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/30 ml-auto">
                    <HiOutlineTrash className="w-4 h-4" /> {busy === 'delete' ? 'Deleting…' : 'Delete account'}
                  </button>
                )}
              </div>
            )}
            {!c.email_verified && guestCount > 0 && (
              <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-2">
                {guestCount} guest {guestCount === 1 ? 'order uses' : 'orders use'} this email. The customer sees {guestCount === 1 ? 'it' : 'them'} in their account once the email is verified.
              </p>
            )}

            <section className={cardCls}>
              <h3 className="flex items-center gap-2 px-4 pt-4 pb-2 text-sm font-semibold text-surface-900 dark:text-surface-100"><HiOutlineShoppingBag className="w-4 h-4" /> Orders</h3>
              {c.orders.length === 0 ? <p className="px-4 pb-4 text-sm text-surface-500">No orders yet.</p> : (
                <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                  {c.orders.map((o) => (
                    <li key={o.id}>
                      <button type="button" onClick={() => onOpenOrder(o.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/50">
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-surface-900 dark:text-surface-100 font-mono">{o.order_number}</span>
                          <span className="block text-xs text-surface-500">{fmtDate(o.created_at)}{!o.linked && ' · Guest'}</span>
                        </span>
                        <OrderStatusBadge status={o.status} />
                        <span className="text-sm text-surface-800 dark:text-surface-200 w-24 text-right">{aed(o.total)}</span>
                        <HiOutlineChevronRight className="w-4 h-4 text-surface-400" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={cardCls}>
              <h3 className="flex items-center gap-2 px-4 pt-4 pb-2 text-sm font-semibold text-surface-900 dark:text-surface-100"><HiOutlineLocationMarker className="w-4 h-4" /> Saved addresses</h3>
              {c.addresses.length === 0 ? <p className="px-4 pb-4 text-sm text-surface-500">No saved addresses.</p> : (
                <ul className="grid sm:grid-cols-2 gap-2 px-4 pb-4">
                  {c.addresses.map((a) => (
                    <li key={a.id} className={`rounded-lg border p-3 text-xs leading-relaxed ${a.is_default ? 'border-primary-300 dark:border-primary-800' : 'border-surface-200 dark:border-surface-800'}`}>
                      <p className="font-medium text-surface-900 dark:text-surface-100">{a.label || a.name}{a.is_default && <span className="ml-1 text-primary-600">· Default</span>}</p>
                      <p className="text-surface-600 dark:text-surface-400">{a.name}<br />{a.line}, {EMIRATES[a.emirate] || ''}{a.phone && <><br /><span dir="ltr">{a.phone}</span></>}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

export default function Customers() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ customers: [], total: 0, limit: 25, stats: { accounts: 0, verified: 0, new30: 0 } });
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState(null);
  const [orderId, setOrderId] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const { data: res } = await api.get('/customers', { params: { q: q || undefined, page } });
      setData(res.data);
    } catch {
      toast.error('Failed to load customers');
    } finally {
      setLoading(false);
    }
  }, [q, page]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const pages = Math.max(1, Math.ceil(data.total / data.limit));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 dark:text-surface-100">Customers</h1>
          <p className="text-sm text-surface-500">Accounts created on the website. Guest orders with the same email are listed with each customer.</p>
        </div>
        <div className="relative">
          <HiOutlineSearch className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input className={`${inputCls} pl-9 w-72`} placeholder="Search name, email or phone…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Accounts" value={data.stats.accounts} />
        <Stat label="Verified email" value={data.stats.verified} hint={data.stats.accounts ? `${Math.round((data.stats.verified / data.stats.accounts) * 100)}% of accounts` : undefined} />
        <Stat label="New in 30 days" value={data.stats.new30} />
      </div>

      <div className={`${cardCls} overflow-hidden`}>
        {loading ? <p className="p-5 text-sm text-surface-500">Loading…</p> : data.customers.length === 0 ? (
          <p className="p-10 text-center text-sm text-surface-500">{q ? 'No customers match this search.' : 'No customer accounts yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-surface-500 border-b border-surface-200 dark:border-surface-800">
                  <th className="py-2.5 px-4 font-medium">Customer</th>
                  <th className="py-2.5 px-3 font-medium">Phone</th>
                  <th className="py-2.5 px-3 font-medium text-right">Orders</th>
                  <th className="py-2.5 px-3 font-medium text-right">Spent</th>
                  <th className="py-2.5 px-3 font-medium">Last order</th>
                  <th className="py-2.5 px-3 font-medium">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {data.customers.map((c) => (
                  <tr key={c.id} onClick={() => setOpenId(c.id)} className="cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/40">
                    <td className="py-3 px-4">
                      <p className="font-medium text-surface-900 dark:text-surface-100">{c.name}</p>
                      <p className="text-xs text-surface-500 flex items-center gap-2 mt-0.5">{c.email} {!c.email_verified && <span className="text-amber-600 dark:text-amber-400">· not verified</span>}</p>
                    </td>
                    <td className="py-3 px-3 text-surface-700 dark:text-surface-300 whitespace-nowrap" dir="ltr">{c.phone || '—'}</td>
                    <td className="py-3 px-3 text-right text-surface-800 dark:text-surface-200">{c.orders}</td>
                    <td className="py-3 px-3 text-right text-surface-800 dark:text-surface-200 whitespace-nowrap">{aed(c.spent)}</td>
                    <td className="py-3 px-3 text-surface-600 dark:text-surface-400 whitespace-nowrap">{fmtDate(c.last_order_at)}</td>
                    <td className="py-3 px-3 text-surface-600 dark:text-surface-400 whitespace-nowrap">{fmtDate(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 disabled:opacity-40">Previous</button>
          <span className="text-surface-500">Page {page} of {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="px-3 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 disabled:opacity-40">Next</button>
        </div>
      )}

      {openId && <CustomerPanel customerId={openId} onClose={() => setOpenId(null)} onChanged={load} onOpenOrder={setOrderId} />}
      {orderId && <OrderDetailModal orderId={orderId} onClose={() => setOrderId(null)} onOrderUpdated={load} />}
    </div>
  );
}
