import { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import { toast } from '../ui/Toast';
import { usePermission } from '../../hooks/usePermission';
import { useBranding } from '../../context/BrandingContext';
import { STOREFRONT_ORIGIN } from '../../config/env';
import {
  ATELIER_STATUS_CONFIG, ATELIER_ANSWER_LABELS, ATELIER_SAMPLE_COUNT, ATELIER_SAMPLES_PER_PHONE_DAYS, getSampleFormat,
} from '../../config/atelierConfig';
import AtelierStatusBadge from './AtelierStatusBadge';
import { HiOutlineSave, HiOutlineTrash, HiOutlineSparkles, HiOutlineExternalLink, HiOutlineSearch, HiOutlineGift } from 'react-icons/hi';

/**
 * ATELIER MANAGER (Storefront sub-module)
 * The Atelier (/atelier) is a short scent game for the website and for events: guests answer six
 * questions and receive six samples (2ml perfume vials, bakhoor or oud ma'attar pieces, from the answers).
 * Online they order the samples free and pay delivery; at events they claim with name + WhatsApp.
 * Each guest is listed below with the exact samples to send or hand over.
 */

const KEYS = ['atelier_enabled', 'atelier_gift_en', 'atelier_gift_ar', 'atelier_samples_delivery'];

const inputCls = 'w-full px-3 py-2 rounded-lg text-sm border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900 text-surface-900 dark:text-surface-100 disabled:opacity-60';
const labelCls = 'block text-[11px] uppercase tracking-wider text-surface-500 mb-1';
const cardCls = 'rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 p-4';

function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-surface-500 mt-1">{hint}</span>}
    </label>
  );
}

function Settings({ canUpdate }) {
  const { refreshBranding } = useBranding();
  const [v, setV] = useState(Object.fromEntries(KEYS.map((k) => [k, ''])));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/settings').then(({ data }) => {
      const f = data.data?.flat || {};
      setV(Object.fromEntries(KEYS.map((k) => [k, k === 'atelier_enabled' ? f[k] !== false : (f[k] ?? '')])));
    }).catch(() => toast.error('Failed to load Atelier settings'));
  }, []);

  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const save = async () => {
    try {
      setSaving(true);
      await api.put('/settings', Object.fromEntries(KEYS.map((k) => [k, k === 'atelier_enabled' ? Boolean(v[k]) : String(v[k] ?? '').trim()])));
      toast.success('Atelier settings saved');
      refreshBranding?.();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Failed to save Atelier settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cardCls}>
      <div className="flex items-center justify-between mb-3 gap-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100">Atelier: the scent game</h3>
          <p className="text-xs text-surface-500">
            Guests play at{' '}
            <a className="text-primary-600 hover:underline" href={`${STOREFRONT_ORIGIN}/atelier`} target="_blank" rel="noreferrer">{STOREFRONT_ORIGIN.replace(/^https?:\/\//, '')}/atelier</a>{' '}
            on their phone or on your stand's tablet. Six quick questions pick {ATELIER_SAMPLE_COUNT} samples, any mix that fits the answers:
            2ml vials from the Perfumes category, 1 piece from Bakhoor, 2 pieces from Oud Ma&apos;attar (never oils, exclusives or discovery sets).
            Online, guests order the samples free and pay only delivery (one set per result, and per phone number every {ATELIER_SAMPLES_PER_PHONE_DAYS} days);
            the order arrives in Orders with 0-priced sample lines that never touch shop stock. Open <span className="font-mono">/atelier?event=1</span> on
            your stand&apos;s tablet to let guests claim with name + WhatsApp instead. Products are matched by their notes and families, so keep those filled in.
          </p>
        </div>
        {canUpdate && (
          <button type="button" onClick={save} disabled={saving} className="btn-primary inline-flex items-center gap-2 text-sm shrink-0">
            <HiOutlineSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save'}
          </button>
        )}
      </div>
      <label className="inline-flex items-center gap-2 text-sm text-surface-800 dark:text-surface-200 mb-3">
        <input type="checkbox" disabled={!canUpdate} checked={Boolean(v.atelier_enabled)} onChange={set('atelier_enabled')} /> Atelier page is live on the website
      </label>
      <div className="grid grid-cols-1 gap-3">
        <Field label="Free samples offer (English)" hint="Shown on the free samples option of the result. Leave empty to hide.">
          <input className={inputCls} disabled={!canUpdate} value={v.atelier_gift_en} onChange={set('atelier_gift_en')} />
        </Field>
        <Field label="Free samples offer (Arabic)">
          <input className={`${inputCls} font-arabic`} dir="rtl" disabled={!canUpdate} value={v.atelier_gift_ar} onChange={set('atelier_gift_ar')} />
        </Field>
        <Field label="Delivery fee for free samples (AED)" hint="Charged when the bag holds only the free samples. With paid products, the normal delivery rules apply.">
          <input className={`${inputCls} max-w-[160px]`} type="number" min="0" step="1" disabled={!canUpdate} value={v.atelier_samples_delivery} onChange={set('atelier_samples_delivery')} />
        </Field>
      </div>
    </div>
  );
}

function waLink(item) {
  const digits = String(item.phone || '').replace(/\D/g, '');
  const name = item.formula?.name || {};
  const text = item.lang === 'ar'
    ? `مرحبًا ${item.name}، معك عطور عاليناء. شكرًا لمشاركتك في الأتيليه «${name.ar}» (${item.code}). عيناتك الأربع ولمستك الأخيرة جاهزة، متى يناسبك أن نرسلها؟`
    : `Hello ${item.name}, this is ALAYNAA'S Perfumes. Thank you for playing the Atelier, "${name.en}" (${item.code}). Your four samples and your finishing touch are ready. When would suit you to receive them?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Saved samples in hand-over order. Older sets (four perfumes + a finish) are listed the same way. */
const samplesOf = (set) => [
  ...(set?.samples || []).map((s) => ({ ...s, kind: s.kind || 'vial' })),
  ...(set?.finish ? [{ ...set.finish, kind: set.finish.kind || 'bakhoor' }] : []),
];

/** The saved set: what to send or hand over (creations older than the game build theirs on the result page). */
function SetList({ set }) {
  const list = samplesOf(set);
  if (!list.length) return <p className="text-xs text-surface-500">Open the result page to see this creation&apos;s set.</p>;
  return (
    <ol className="text-xs space-y-1">
      {list.map((s, i) => (
        <li key={`${s.product?.id}-${i}`} className="flex items-baseline gap-2">
          <span className="font-mono text-surface-400 w-4">{i + 1}</span>
          <span className="font-medium text-surface-900 dark:text-surface-100">{s.product?.name}</span>
          <span className="text-surface-500">{getSampleFormat(s.kind)}{s.match ? ` · ${s.match}%` : ''}</span>
        </li>
      ))}
    </ol>
  );
}

function Lead({ item, canUpdate, onChanged }) {
  const [note, setNote] = useState(item.admin_note || '');
  const f = item.formula || {};

  const update = async (body) => {
    try {
      await api.put(`/atelier/${item.id}`, body);
      onChanged();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Failed to update');
    }
  };
  const remove = async () => {
    if (!window.confirm(`Delete creation ${item.code}${item.name ? ` (${item.name})` : ''}?`)) return;
    try { await api.delete(`/atelier/${item.id}`); onChanged(); } catch (e) { toast.error(e.response?.data?.error || 'Failed to delete'); }
  };

  return (
    <div className="mt-2 rounded-lg bg-surface-50 dark:bg-surface-800 p-3 text-sm space-y-3">
      <div className="grid md:grid-cols-2 gap-3">
        <div className="space-y-2">
          <p className="font-semibold text-surface-900 dark:text-surface-100">{f.name?.en} <span className="font-normal text-surface-500 font-arabic" dir="rtl">· {f.name?.ar}</span></p>
          <SetList set={f.set} />
        </div>
        <div className="text-xs space-y-0.5">
          {Object.entries(ATELIER_ANSWER_LABELS).map(([k, l]) => {
            const val = item.answers?.[k];
            const txt = Array.isArray(val) ? val.join(', ') : val;
            return txt ? <p key={k}><span className="text-surface-500">{l}:</span> {String(txt).replace(/_/g, ' ')}</p> : null;
          })}
          {item.email && <p><span className="text-surface-500">Email:</span> {item.email}</p>}
        </div>
      </div>
      <div>
        <span className={labelCls}>Team note</span>
        <textarea className={inputCls} rows={2} disabled={!canUpdate} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (item.admin_note || '') && update({ admin_note: note })} placeholder="e.g. Given at Global Village, loved Oud Smoke" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {item.phone && (
          <a href={waLink(item)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700">WhatsApp {item.name?.split(' ')[0]}</a>
        )}
        <a href={`${STOREFRONT_ORIGIN}/atelier/${item.code}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary-600 hover:underline"><HiOutlineExternalLink className="w-3.5 h-3.5" /> View result page</a>
        {canUpdate && item.status !== 'gift_given' && (
          <button type="button" onClick={() => update({ status: 'gift_given' })} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-violet-300 text-violet-700 dark:border-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-900/30">
            <HiOutlineGift className="w-3.5 h-3.5" /> Mark samples given
          </button>
        )}
        <span className="ml-auto"><AtelierStatusBadge status={item.status} /></span>
        {canUpdate && (
          <select className="px-2 py-1 rounded-lg text-xs border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900" value={item.status} onChange={(e) => update({ status: e.target.value })}>
            {Object.entries(ATELIER_STATUS_CONFIG).map(([k, { label }]) => <option key={k} value={k}>{label}</option>)}
          </select>
        )}
        {canUpdate && <button type="button" onClick={remove} className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"><HiOutlineTrash className="w-3.5 h-3.5" /> Delete</button>}
      </div>
    </div>
  );
}

function Leads({ canUpdate }) {
  const [data, setData] = useState({ items: [], total: 0, counts: {} });
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data: d } = await api.get('/atelier', { params: { status: status || undefined, q: q || undefined, limit: 100 } });
      setData(d.data);
    } catch {
      toast.error('Failed to load Atelier leads');
    } finally {
      setLoading(false);
    }
  }, [status, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const c = data.counts || {};
  const claimed = (c.reserved || 0) + (c.contacted || 0) + (c.ordered || 0) + (c.gift_given || 0);
  const tabs = [
    ['', `Claimed (${claimed})`],
    ['reserved', `Waiting for samples (${c.reserved || 0})`],
    ['gift_given', `Samples given (${c.gift_given || 0})`],
    ['all', `Everyone who played (${claimed + (c.created || 0)})`],
    ['archived', 'Archived'],
  ];

  return (
    <div className={cardCls}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 inline-flex items-center gap-2"><HiOutlineSparkles className="w-4 h-4" /> Guests</h3>
        <label className="relative">
          <HiOutlineSearch className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
          <input className={`${inputCls} pl-8 py-1.5 w-56`} placeholder="Code, name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {tabs.map(([k, label]) => (
          <button key={k || 'claimed'} type="button" onClick={() => { setStatus(k); setOpen(null); }}
            className={`px-3 py-1 rounded-lg text-xs border ${status === k ? 'bg-primary-600 text-white border-primary-600' : 'border-surface-300 dark:border-surface-700 text-surface-600 dark:text-surface-300'}`}>{label}</button>
        ))}
      </div>
      <p className="text-[11px] text-surface-500 mb-2">At an event, search the code the guest shows you, hand over the set and press "Mark samples given".</p>
      {loading ? <p className="text-sm text-surface-500">Loading…</p> : data.items.length === 0 ? (
        <p className="text-sm text-surface-500">Nothing here yet.</p>
      ) : (
        <ul className="divide-y divide-surface-200 dark:divide-surface-800">
          {data.items.map((it) => {
            const set = it.formula?.set;
            return (
              <li key={it.id} className="py-2">
                <button type="button" onClick={() => setOpen(open === it.id ? null : it.id)} className="w-full text-left flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="text-sm font-medium text-surface-900 dark:text-surface-100">
                      <span className="font-mono text-xs text-surface-500 mr-2">{it.code}</span>
                      {it.name || <span className="italic text-surface-500">Not claimed</span>}
                      {it.phone && <span className="font-normal text-surface-500"> · {it.phone}</span>}
                    </span>
                    <span className="block text-xs text-surface-500 truncate">
                      {samplesOf(set).length
                        ? samplesOf(set).map((s) => s.product?.name).filter(Boolean).join(' · ')
                        : it.formula?.name?.en}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1 shrink-0">
                    <AtelierStatusBadge status={it.status} />
                    <span className="text-[11px] text-surface-500 whitespace-nowrap">{new Date(it.reserved_at || it.created_at).toLocaleString()}</span>
                  </span>
                </button>
                {open === it.id && <Lead item={it} canUpdate={canUpdate} onChanged={load} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function AtelierManager() {
  const canUpdate = usePermission('settings.update');
  return (
    <div className="space-y-4">
      <Settings canUpdate={canUpdate} />
      <Leads canUpdate={canUpdate} />
    </div>
  );
}
