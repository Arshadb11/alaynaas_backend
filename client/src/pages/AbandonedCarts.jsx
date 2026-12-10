import { useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import { toast } from '../components/ui/Toast';
import { usePermission } from '../hooks/usePermission';
import { HiOutlineMail, HiOutlineChatAlt2, HiOutlineX, HiOutlineLink, HiOutlineCheckCircle } from 'react-icons/hi';

/**
 * ABANDONED CARTS
 * Shoppers who typed an email or phone number at checkout but did not order within 30 minutes.
 * Remind them by email (sent from the store, in their language) or WhatsApp (opens with a ready message).
 * Both include a link that puts their exact bag back. When they order, the cart moves to "Recovered".
 */

const cardCls = 'rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900';
const aed = (n) => `AED ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const nameOf = (i) => (typeof i.name === 'object' && i.name ? i.name.en || i.name.ar : i.name) || 'Item';
const when = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const VIEWS = [
  { id: 'abandoned', label: 'Abandoned' },
  { id: 'contacted', label: 'Reminded' },
  { id: 'recovered', label: 'Recovered' },
];

function waLink(c) {
  const digits = String(c.phone || '').replace(/\D/g, '');
  if (digits.length < 9) return null;
  const num = digits.length === 9 ? `971${digits}` : digits.replace(/^0+/, '');
  const first = String(c.name || '').trim().split(/\s+/)[0];
  const text = c.lang === 'ar'
    ? `مرحباً${first ? ` ${first}` : ''}، معك ALAYNAA'S. لاحظنا أنك لم تُكمل طلبك، واحتفظنا بحقيبتك كما هي. يمكنك إكماله من هنا: ${c.restore_url}`
    : `Hello${first ? ` ${first}` : ''}, this is ALAYNAA'S. We noticed you didn't finish your order, so we kept your bag for you. You can complete it here: ${c.restore_url}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}

export default function AbandonedCarts() {
  const canAct = usePermission('orders.update');
  const [view, setView] = useState('abandoned');
  const [page, setPage] = useState(1);
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    api.get('/abandoned-carts', { params: { view, page } }).then(({ data }) => setD(data.data)).catch(() => toast.error('Failed to load abandoned carts'));
  }, [view, page]);
  useEffect(() => { load(); }, [load]);

  const act = async (c, key, fn, ok) => {
    setBusy(`${c.id}-${key}`);
    try { await fn(); if (ok) toast.success(ok); load(); } catch (e) { toast.error(e.response?.data?.error || 'Action failed'); }
    setBusy(null);
  };
  const whatsapp = (c) => {
    const link = waLink(c);
    if (!link) return;
    window.open(link, '_blank', 'noopener');
    act(c, 'wa', () => api.post(`/abandoned-carts/${c.id}/contacted`, { via: 'whatsapp' }));
  };
  const copy = (c) => navigator.clipboard?.writeText(c.restore_url).then(() => toast.success('Link copied'));

  const s = d?.stats;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.limit)) : 1;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-surface-900 dark:text-surface-100">Abandoned carts</h1>
        <p className="text-sm text-surface-500">Shoppers who gave an email or phone number at checkout but did not order within 30 minutes. Remind them with a link that restores their bag.</p>
      </div>

      {s && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className={`${cardCls} p-4`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Abandoned, last 30 days</p><p className="mt-1 text-2xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{s.abandoned}</p><p className="text-xs text-surface-500">{aed(s.abandoned_value)} in bags</p></div>
          <div className={`${cardCls} p-4`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Recovered</p><p className="mt-1 text-2xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{s.recovered}</p><p className="text-xs text-surface-500">{aed(s.recovered_value)} won back</p></div>
          <div className={`${cardCls} p-4`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Recovery rate</p><p className="mt-1 text-2xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{s.reminded ? Math.round((s.recovered / s.reminded) * 100) : 0}%</p><p className="text-xs text-surface-500">of {s.reminded} reminded</p></div>
          <div className={`${cardCls} p-4`}><p className="text-[11px] uppercase tracking-wider text-surface-500">Carts without contact</p><p className="mt-1 text-2xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{s.anonymous_sessions}</p><p className="text-xs text-surface-500">{aed(s.anonymous_value)}, cannot be reminded</p></div>
        </div>
      )}

      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" onClick={() => { setView(v.id); setPage(1); }}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${view === v.id ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200'}`}>{v.label}</button>
        ))}
      </div>

      {!d ? <p className="text-sm text-surface-500">Loading…</p> : d.carts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 dark:border-surface-700 p-10 text-center text-sm text-surface-500">
          {view === 'recovered' ? 'No recovered carts yet.' : view === 'contacted' ? 'No reminded carts waiting.' : 'No abandoned carts. Shoppers appear here 30 minutes after leaving the checkout.'}
        </div>
      ) : (
        <ul className="space-y-3">
          {d.carts.map((c) => (
            <li key={c.id} className={`${cardCls} p-4`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-surface-900 dark:text-surface-100">{c.name || 'No name given'} {c.lang === 'ar' && <span className="ml-1 text-[11px] px-1.5 py-0.5 rounded bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300">Arabic</span>}</p>
                  <p className="text-sm text-surface-600 dark:text-surface-400 mt-0.5 flex flex-wrap gap-x-3">
                    {c.email && <a href={`mailto:${c.email}`} className="hover:text-primary-600">{c.email}</a>}
                    {c.phone && <span dir="ltr">{c.phone}</span>}
                  </p>
                  <p className="text-xs text-surface-500 mt-1">
                    Left {when(c.updated_at)}
                    {c.reminded_at && ` · Reminded by ${c.reminded_via === 'email' ? 'email' : 'WhatsApp'} ${when(c.reminded_at)}`}
                    {c.order_number && <> · Ordered <span className="font-mono">{c.order_number}</span></>}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{aed(c.value)}</p>
                  <p className="text-xs text-surface-500">{c.item_count} {c.item_count === 1 ? 'item' : 'items'}</p>
                </div>
              </div>

              <ul className="mt-3 flex flex-wrap gap-2">
                {c.items.map((i, k) => (
                  <li key={k} className="flex items-center gap-2 rounded-lg border border-surface-200 dark:border-surface-800 pr-3 text-xs text-surface-700 dark:text-surface-300">
                    {i.image ? <img src={i.image} alt="" className="w-10 h-10 rounded-l-lg object-cover" /> : <span className="w-10 h-10 rounded-l-lg bg-surface-100 dark:bg-surface-800" />}
                    <span>{i.qty} × {nameOf(i)}{i.size && !/^(set|standard)$/i.test(i.size) ? ` · ${i.size}` : ''}</span>
                  </li>
                ))}
              </ul>

              {c.status === 'recovered' ? (
                <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400"><HiOutlineCheckCircle className="w-4 h-4" /> Recovered after the reminder</p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {canAct && c.email && (
                    <button type="button" disabled={!!busy} onClick={() => act(c, 'mail', () => api.post(`/abandoned-carts/${c.id}/email`), `Reminder emailed to ${c.email}`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-60">
                      <HiOutlineMail className="w-4 h-4" /> {busy === `${c.id}-mail` ? 'Sending…' : c.reminded_via === 'email' ? 'Email again' : 'Email reminder'}
                    </button>
                  )}
                  {canAct && waLink(c) && (
                    <button type="button" disabled={!!busy} onClick={() => whatsapp(c)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30">
                      <HiOutlineChatAlt2 className="w-4 h-4" /> WhatsApp
                    </button>
                  )}
                  <button type="button" onClick={() => copy(c)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-50 dark:hover:bg-surface-800">
                    <HiOutlineLink className="w-4 h-4" /> Copy bag link
                  </button>
                  {canAct && (
                    <button type="button" disabled={!!busy} onClick={() => act(c, 'dismiss', () => api.post(`/abandoned-carts/${c.id}/dismiss`), 'Removed from the list')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200 ml-auto">
                      <HiOutlineX className="w-4 h-4" /> Dismiss
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 disabled:opacity-40">Previous</button>
          <span className="text-surface-500">Page {page} of {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="px-3 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 disabled:opacity-40">Next</button>
        </div>
      )}
    </div>
  );
}
