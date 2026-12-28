import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../services/api';
import { toast } from '../ui/Toast';
import { usePermission } from '../../hooks/usePermission';
import { STOREFRONT_PAGES } from '../../config/storefrontPages';
import { API_ORIGIN, STOREFRONT_ORIGIN } from '../../config/env';
import { HiOutlineSave, HiOutlineRefresh, HiOutlineUpload, HiOutlinePhotograph, HiOutlineArrowUp, HiOutlineArrowDown } from 'react-icons/hi';

/**
 * HOMEPAGE MANAGER (Storefront sub-module)
 *
 * Edits the `home_sections` setting behind every homepage section below the hero slider:
 * the perfume carousel heading, the image bands (Discovery Set, Travel Set, Atelier), the four
 * "ALAYNAA'S Way" brand tiles, reviews, journal and the sign-up band. English and Arabic side by side.
 * The server re-validates everything on save (_sanitizeHomeSections). Products, prices and reviews are live data.
 */

const inputCls = 'w-full px-3 py-2 rounded-lg text-sm border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900 text-surface-900 dark:text-surface-100 disabled:opacity-60';
const labelCls = 'block text-[11px] uppercase tracking-wider text-surface-500 mb-1';
const cardCls = 'rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 p-4 sm:p-5';
const iconBtn = 'p-1.5 rounded-lg border border-surface-300 dark:border-surface-700 text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 disabled:opacity-40 transition';

const previewSrc = (img) => {
  if (!img) return '';
  if (/^https?:\/\//i.test(img)) return img;
  if (img.startsWith('/images/')) return `${STOREFRONT_ORIGIN}${img}`;
  return `${API_ORIGIN}${img.startsWith('/') ? '' : '/uploads/'}${img}`;
};

/** One text in English and Arabic */
function Bi({ label, obj, field, onChange, disabled, area = false, rows = 3 }) {
  const Tag = area ? 'textarea' : 'input';
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <Tag className={inputCls} rows={area ? rows : undefined} disabled={disabled} value={obj?.[`${field}_en`] || ''} placeholder="English" onChange={(e) => onChange({ [`${field}_en`]: e.target.value })} />
        <Tag className={`${inputCls} font-arabic`} dir="rtl" rows={area ? rows : undefined} disabled={disabled} value={obj?.[`${field}_ar`] || ''} placeholder="العربية" onChange={(e) => onChange({ [`${field}_ar`]: e.target.value })} />
      </div>
    </div>
  );
}

function Toggle({ on, onChange, disabled, label = 'Show on homepage' }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
      <input type="checkbox" checked={on !== false} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

function ImageField({ value, onChange, onUpload, uploading, disabled }) {
  return (
    <div className="flex gap-3 items-start">
      <div className="w-28 h-20 rounded-lg overflow-hidden bg-surface-100 dark:bg-surface-800 flex items-center justify-center shrink-0">
        {value ? <img src={previewSrc(value)} alt="" className="w-full h-full object-cover" /> : <HiOutlinePhotograph className="w-6 h-6 text-surface-400" />}
      </div>
      <div className="flex-1 space-y-2">
        <input className={inputCls} disabled={disabled} value={value || ''} onChange={(e) => onChange(e.target.value)} placeholder="/uploads/... or https://..." />
        {!disabled && (
          <button type="button" onClick={onUpload} disabled={uploading} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-surface-300 dark:border-surface-700 hover:bg-surface-100 dark:hover:bg-surface-800">
            <HiOutlineUpload className="w-4 h-4" /> {uploading ? 'Uploading…' : 'Upload photo'}
          </button>
        )}
      </div>
    </div>
  );
}

function Section({ title, hint, children, right }) {
  return (
    <section className={cardCls}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100">{title}</h3>
          {hint && <p className="text-xs text-surface-500 mt-0.5">{hint}</p>}
        </div>
        {right}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export default function HomeSectionsManager() {
  const canUpdate = usePermission('settings.update');
  const ro = !canUpdate;
  const [data, setData] = useState(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(null);
  const fileRef = useRef(null);
  const target = useRef(null); // (url) => void for the current upload

  const load = useCallback(async () => {
    try {
      const { data: res } = await api.get('/settings');
      const hs = res.data?.flat?.home_sections;
      setData(hs && typeof hs === 'object' ? hs : { collection: {}, bands: [], way: { items: [] }, reviews: {}, journal: {}, signup: {} });
    } catch {
      toast.error('Failed to load homepage settings');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (path, patch) => setData((d) => ({ ...d, [path]: { ...(d[path] || {}), ...patch } }));
  const setBand = (i, patch) => setData((d) => ({ ...d, bands: d.bands.map((b, k) => (k === i ? { ...b, ...patch } : b)) }));
  const moveBand = (i, dir) => setData((d) => {
    const j = i + dir; if (j < 0 || j >= d.bands.length) return d;
    const bands = [...d.bands]; [bands[i], bands[j]] = [bands[j], bands[i]]; return { ...d, bands };
  });
  const setTile = (i, patch) => setData((d) => ({ ...d, way: { ...d.way, items: (d.way?.items || []).map((t, k) => (k === i ? { ...t, ...patch } : t)) } }));

  const pick = (id, apply) => { target.current = apply; setUploading(id); if (fileRef.current) { fileRef.current.value = ''; fileRef.current.click(); } };
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) { setUploading(null); return; }
    if (file.size > 10 * 1024 * 1024) { toast.warning('Image is larger than 10 MB. Please use a smaller file.'); setUploading(null); return; }
    const fd = new FormData(); fd.append('file', file); fd.append('key', 'home_section');
    try {
      const { data: res } = await api.post('/settings/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (res.data?.url) { target.current?.(res.data.url); toast.success('Photo uploaded. Remember to Save.'); }
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to upload photo');
    } finally { setUploading(null); }
  };

  const save = async () => {
    for (const [i, b] of (data.bands || []).entries()) {
      if (b.href && !/^(\/(?!\/)|https:\/\/)/i.test(b.href.trim())) { toast.warning(`Band ${i + 1}: the link must start with / or https://`); return; }
    }
    try {
      setSaving(true);
      await api.put('/settings', { home_sections: data });
      toast.success('Homepage saved. It shows on the website within a minute.');
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save the homepage');
    } finally { setSaving(false); }
  };

  if (!data) return <p className="text-sm text-surface-500">Loading…</p>;
  const BANDS = { discovery: 'Discovery Set', travel: 'Travel Set', atelier: 'Atelier (Scent Game)' };

  return (
    <div className="space-y-4">
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onFile} />
      <datalist id="hs-links">{STOREFRONT_PAGES.map((p) => <option key={p.path} value={p.path}>{p.label}</option>)}</datalist>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-surface-900 dark:text-surface-100">Homepage</h2>
          <p className="text-sm text-surface-500">Everything below the banner slider (edit the banner in Hero Slider). Perfumes, prices and reviews come from the shop automatically.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={load} className={iconBtn} title="Reload"><HiOutlineRefresh className="w-4 h-4" /></button>
          {canUpdate && <button type="button" onClick={save} disabled={saving} className="btn-primary inline-flex items-center gap-2 text-sm"><HiOutlineSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save homepage'}</button>}
        </div>
      </div>

      <Section title="1. Perfume carousel" hint="Your perfumes in a row with arrows. Hovering a bottle shows its 10ml photo." right={<Toggle on={data.collection?.active} disabled={ro} onChange={(v) => set('collection', { active: v })} />}>
        <Bi label="Small label" obj={data.collection} field="kicker" disabled={ro} onChange={(p) => set('collection', p)} />
        <Bi label="Heading" obj={data.collection} field="title" disabled={ro} onChange={(p) => set('collection', p)} />
        <Bi label="Link text (to all perfumes)" obj={data.collection} field="link" disabled={ro} onChange={(p) => set('collection', p)} />
      </Section>

      {(data.bands || []).map((b, i) => (
        <Section key={b.key + i} title={`${i + 2}. ${BANDS[b.key] || 'Image band'}`} hint="Photo on one side, words on the other. Bands alternate sides automatically."
          right={(
            <div className="flex items-center gap-2">
              <Toggle on={b.active} disabled={ro} onChange={(v) => setBand(i, { active: v })} />
              <button type="button" className={iconBtn} disabled={ro || i === 0} onClick={() => moveBand(i, -1)} title="Move up"><HiOutlineArrowUp className="w-4 h-4" /></button>
              <button type="button" className={iconBtn} disabled={ro || i === data.bands.length - 1} onClick={() => moveBand(i, 1)} title="Move down"><HiOutlineArrowDown className="w-4 h-4" /></button>
            </div>
          )}>
          <div><span className={labelCls}>Photo (wide, at least 1600px)</span><ImageField value={b.img} disabled={ro} uploading={uploading === `band${i}`} onChange={(v) => setBand(i, { img: v })} onUpload={() => pick(`band${i}`, (url) => setBand(i, { img: url }))} /></div>
          <Bi label="Small label" obj={b} field="kicker" disabled={ro} onChange={(p) => setBand(i, p)} />
          <Bi label="Heading" obj={b} field="title" disabled={ro} onChange={(p) => setBand(i, p)} />
          <Bi label="Text" obj={b} field="text" area disabled={ro} onChange={(p) => setBand(i, p)} />
          <Bi label="Button text" obj={b} field="cta" disabled={ro} onChange={(p) => setBand(i, p)} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <label className="block"><span className={labelCls}>Button link</span><input className={inputCls} list="hs-links" disabled={ro} value={b.href || ''} onChange={(e) => setBand(i, { href: e.target.value })} placeholder="/fragrance/discovery-set" /></label>
            <label className="block"><span className={labelCls}>Show the price of (product link name)</span><input className={inputCls} disabled={ro} value={b.product_slug || ''} onChange={(e) => setBand(i, { product_slug: e.target.value })} placeholder="discovery-set (leave empty for none)" /></label>
          </div>
          {b.key === 'atelier' && <Bi label="Price label instead of a price" obj={b} field="badge" disabled={ro} onChange={(p) => setBand(i, p)} />}
        </Section>
      ))}

      <Section title={`${(data.bands || []).length + 2}. The ALAYNAA’S Way`} hint="Four photo tiles about the brand." right={<Toggle on={data.way?.active} disabled={ro} onChange={(v) => set('way', { active: v })} />}>
        <Bi label="Small label" obj={data.way} field="kicker" disabled={ro} onChange={(p) => set('way', p)} />
        <Bi label="Heading" obj={data.way} field="title" disabled={ro} onChange={(p) => set('way', p)} />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {(data.way?.items || []).map((t, i) => (
            <div key={i} className="rounded-lg border border-surface-200 dark:border-surface-800 p-3 space-y-3">
              <p className="text-xs font-semibold text-surface-500">Tile {i + 1}</p>
              <ImageField value={t.img} disabled={ro} uploading={uploading === `tile${i}`} onChange={(v) => setTile(i, { img: v })} onUpload={() => pick(`tile${i}`, (url) => setTile(i, { img: url }))} />
              <Bi label="Title" obj={t} field="title" disabled={ro} onChange={(p) => setTile(i, p)} />
              <Bi label="One sentence" obj={t} field="text" area rows={2} disabled={ro} onChange={(p) => setTile(i, p)} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Reviews" hint="One real customer quote at a time, from approved reviews." right={<Toggle on={data.reviews?.active} disabled={ro} onChange={(v) => set('reviews', { active: v })} />}>
        <Bi label="Small label" obj={data.reviews} field="kicker" disabled={ro} onChange={(p) => set('reviews', p)} />
      </Section>

      <Section title="Journal" hint="The two latest published guides." right={<Toggle on={data.journal?.active} disabled={ro} onChange={(v) => set('journal', { active: v })} />}>
        <Bi label="Small label" obj={data.journal} field="kicker" disabled={ro} onChange={(p) => set('journal', p)} />
        <Bi label="Heading" obj={data.journal} field="title" disabled={ro} onChange={(p) => set('journal', p)} />
        <Bi label="Link text" obj={data.journal} field="link" disabled={ro} onChange={(p) => set('journal', p)} />
      </Section>

      <Section title="Sign-up band" hint="Email sign-up at the end of the page (adds people to your newsletter list)." right={<Toggle on={data.signup?.active} disabled={ro} onChange={(v) => set('signup', { active: v })} />}>
        <Bi label="Heading" obj={data.signup} field="title" disabled={ro} onChange={(p) => set('signup', p)} />
        <Bi label="Text" obj={data.signup} field="text" area rows={2} disabled={ro} onChange={(p) => set('signup', p)} />
        <Bi label="Button text" obj={data.signup} field="cta" disabled={ro} onChange={(p) => set('signup', p)} />
      </Section>

      {canUpdate && (
        <div className="flex justify-end">
          <button type="button" onClick={save} disabled={saving} className="btn-primary inline-flex items-center gap-2 text-sm"><HiOutlineSave className="w-4 h-4" /> {saving ? 'Saving…' : 'Save homepage'}</button>
        </div>
      )}
    </div>
  );
}
