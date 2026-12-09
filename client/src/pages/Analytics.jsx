import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import api from '../services/api';
import { toast } from '../components/ui/Toast';
import {
  HiOutlineStatusOnline, HiOutlineChartBar, HiOutlineShoppingCart, HiOutlineCreditCard, HiOutlineCheckCircle,
  HiOutlineEye, HiOutlineArrowSmUp, HiOutlineArrowSmDown, HiOutlineRefresh,
} from 'react-icons/hi';

/**
 * ANALYTICS (first-party, no Google)
 * Live view: who is on the website right now, what they are doing, today's sales.
 * Reports: sales, sessions, conversion funnel, sources, pages, products, locations, devices for a date range,
 * compared with the period before. All times are Dubai time. Sales come from Orders (cancelled/refunded excluded).
 */

const cardCls = 'rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900';
const aed = (n) => `AED ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: Number(n) % 1 ? 2 : 0 })}`;
const int = (n) => Number(n || 0).toLocaleString('en-US');
const pct = (n) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
const COUNTRY = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const countryName = (c) => (c && c.length === 2 && COUNTRY ? COUNTRY.of(c) : c || 'Unknown');
const ago = (iso) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
};
const pageName = (p) => (p === '/' ? 'Home' : p || '');

/* Dubai calendar helpers for the range presets */
const dubaiToday = () => { const d = new Date(Date.now() + 4 * 3600e3); return d.toISOString().slice(0, 10); };
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const PRESETS = [
  { id: 'today', label: 'Today', range: (t) => [t, t] },
  { id: 'yesterday', label: 'Yesterday', range: (t) => [shift(t, -1), shift(t, -1)] },
  { id: '7d', label: 'Last 7 days', range: (t) => [shift(t, -6), t] },
  { id: '30d', label: 'Last 30 days', range: (t) => [shift(t, -29), t] },
  { id: '90d', label: 'Last 90 days', range: (t) => [shift(t, -89), t] },
  { id: 'month', label: 'This month', range: (t) => [`${t.slice(0, 8)}01`, t] },
];
const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/* ───────── small building blocks ───────── */

function Change({ now, before, invert = false }) {
  if (!before) return now ? <span className="text-xs text-surface-500">New</span> : null;
  const d = ((now - before) / before) * 100;
  if (!Number.isFinite(d) || Math.abs(d) < 0.5) return <span className="text-xs text-surface-500">No change</span>;
  const up = d > 0;
  const good = invert ? !up : up;
  const Arrow = up ? HiOutlineArrowSmUp : HiOutlineArrowSmDown;
  return (
    <span className={`inline-flex items-center text-xs font-medium ${good ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
      <Arrow className="w-4 h-4" aria-hidden="true" />{Math.abs(d).toFixed(0)}%<span className="sr-only">{up ? ' up' : ' down'} vs previous period</span>
    </span>
  );
}

function Tile({ label, value, hint, children }) {
  return (
    <div className={`${cardCls} p-4`}>
      <p className="text-[11px] uppercase tracking-wider text-surface-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{value}</p>
      <div className="mt-0.5 flex items-center gap-2 min-h-[18px]">{children}{hint && <span className="text-xs text-surface-500">{hint}</span>}</div>
    </div>
  );
}

/** Ranked list with a thin bar per row (one hue: magnitude only). */
function BarList({ title, rows, value = (r) => r.n, format = int, label = (r) => r.label, extra, empty = 'No data yet' }) {
  const max = Math.max(1, ...rows.map(value));
  return (
    <section className={`${cardCls} p-4`}>
      <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 mb-3">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-surface-500">{empty}</p> : (
        <ul className="space-y-2.5">
          {rows.map((r, i) => (
            <li key={i} title={`${label(r)}: ${format(value(r))}`}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate text-surface-800 dark:text-surface-200">{label(r)}</span>
                <span className="shrink-0 tabular-nums text-surface-700 dark:text-surface-300">{format(value(r))}{extra ? <span className="text-surface-500 text-xs ml-2">{extra(r)}</span> : null}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-surface-100 dark:bg-surface-800 overflow-hidden">
                <div className="h-full rounded-full bg-primary-500 dark:bg-primary-400" style={{ width: `${(value(r) / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Single-series line over days, with crosshair + tooltip on hover and a table view. */
function LineChart({ title, total, data, format }) {
  const wrap = useRef(null);
  const [hover, setHover] = useState(null);
  const [table, setTable] = useState(false);
  const W = 640; const H = 200; const P = { l: 52, r: 12, t: 12, b: 26 };
  const values = data.map((d) => d.v);
  const rawMax = Math.max(0, ...values);
  const step = (() => { if (rawMax <= 4) return 1; const mag = 10 ** Math.floor(Math.log10(rawMax / 4)); return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => rawMax / s <= 4) || mag * 10; })();
  const max = Math.max(step, Math.ceil(rawMax / step) * step);
  const x = (i) => P.l + (data.length <= 1 ? (W - P.l - P.r) / 2 : (i / (data.length - 1)) * (W - P.l - P.r));
  const y = (v) => P.t + (1 - v / max) * (H - P.t - P.b);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join(' ');
  const area = data.length ? `${line} L${x(data.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z` : '';
  const ticks = []; for (let v = 0; v <= max + 1e-9; v += step) ticks.push(v);
  const labelIdx = data.length <= 7 ? data.map((_, i) => i) : [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const onMove = (e) => {
    const box = wrap.current.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0; let dist = Infinity;
    data.forEach((_, i) => { const dd = Math.abs(x(i) - px); if (dd < dist) { dist = dd; best = i; } });
    setHover(best);
  };
  const h = hover != null ? data[hover] : null;

  return (
    <section className={`${cardCls} p-4`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100">{title}</h3>
          <p className="text-xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums mt-0.5">{total}</p>
        </div>
        <button type="button" onClick={() => setTable(!table)} className="text-xs text-primary-600 hover:underline">{table ? 'Show chart' : 'Show table'}</button>
      </div>
      {table ? (
        <div className="mt-3 max-h-56 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-surface-500"><th className="py-1 font-medium">Day</th><th className="py-1 font-medium text-right">Value</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.day} className="border-t border-surface-100 dark:border-surface-800"><td className="py-1 text-surface-700 dark:text-surface-300">{shortDay(d.day)}</td><td className="py-1 text-right tabular-nums text-surface-700 dark:text-surface-300">{format(d.v)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="relative mt-2 text-primary-600 dark:text-primary-400" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label={`${title}: ${total}`}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="stroke-surface-200 dark:stroke-surface-800" strokeWidth="1" />
                <text x={P.l - 8} y={y(v) + 4} textAnchor="end" className="fill-surface-500" fontSize="11">{format(v).replace('AED ', '')}</text>
              </g>
            ))}
            {labelIdx.map((i) => data[i] && (
              <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 && data.length > 1 ? 'start' : i === data.length - 1 && data.length > 1 ? 'end' : 'middle'} className="fill-surface-500" fontSize="11">{shortDay(data[i].day)}</text>
            ))}
            {area && <path d={area} fill="currentColor" opacity="0.08" />}
            {line && <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
            {data.length === 1 && <circle cx={x(0)} cy={y(data[0].v)} r="4" fill="currentColor" />}
            {h && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} className="stroke-surface-400" strokeWidth="1" strokeDasharray="3 3" />
                <circle cx={x(hover)} cy={y(h.v)} r="5" fill="currentColor" className="stroke-white dark:stroke-surface-900" strokeWidth="2" />
              </g>
            )}
          </svg>
          {h && (
            <div className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg bg-surface-900 text-white dark:bg-white dark:text-surface-900 px-2.5 py-1.5 text-xs shadow-lg whitespace-nowrap"
              style={{ left: `${(x(hover) / W) * 100}%` }}>
              <span className="opacity-70">{shortDay(h.day)}</span> <b className="ml-1 tabular-nums">{format(h.v)}</b>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ───────── Live view ───────── */

const EVENT_LABEL = { product_view: 'Viewed', add_to_cart: 'Added to cart', checkout: 'Started checkout', purchase: 'Placed an order' };

function LiveView() {
  const [d, setD] = useState(null);
  const [updated, setUpdated] = useState(null);
  const load = useCallback(() => {
    api.get('/analytics/live').then(({ data }) => { setD(data.data); setUpdated(new Date()); }).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000);
    return () => clearInterval(t);
  }, [load]);

  if (!d) return <p className="text-sm text-surface-500">Loading…</p>;
  const stage = [
    { label: 'Active carts', n: d.stages.cart, icon: HiOutlineShoppingCart },
    { label: 'Checking out', n: d.stages.checkout, icon: HiOutlineCreditCard },
    { label: 'Purchased', n: d.stages.purchased, icon: HiOutlineCheckCircle },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
        <div className={`${cardCls} p-5 lg:row-span-2 flex flex-col justify-between`}>
          <div>
            <p className="text-[11px] uppercase tracking-wider text-surface-500 flex items-center gap-2">
              <span className="relative flex w-2.5 h-2.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex rounded-full w-2.5 h-2.5 bg-emerald-500" /></span>
              Visitors right now
            </p>
            <p className="mt-2 text-5xl font-semibold text-surface-900 dark:text-surface-100 tabular-nums">{d.now}</p>
            <p className="text-xs text-surface-500 mt-1">Active in the last {d.window_minutes} minutes</p>
          </div>
          <ul className="mt-4 space-y-2">
            {stage.map((s) => (
              <li key={s.label} className="flex items-center justify-between text-sm">
                <span className="inline-flex items-center gap-2 text-surface-600 dark:text-surface-400"><s.icon className="w-4 h-4" />{s.label}</span>
                <b className="tabular-nums text-surface-900 dark:text-surface-100">{s.n}</b>
              </li>
            ))}
          </ul>
        </div>
        <Tile label="Total sales today" value={aed(d.today.sales)} hint={`${int(d.today.orders)} ${d.today.orders === 1 ? 'order' : 'orders'}`} />
        <Tile label="Sessions today" value={int(d.today.sessions)} hint={`${int(d.today.visitors)} visitors`} />
        <Tile label="Conversion today" value={pct(d.today.sessions ? (d.today.purchases / d.today.sessions) * 100 : 0)} hint={`${int(d.today.purchases)} of ${int(d.today.sessions)} sessions`} />
        <Tile label="Added to cart today" value={int(d.today.carts)} hint="sessions" />
        <Tile label="Reached checkout today" value={int(d.today.checkouts)} hint="sessions" />
        <Tile label="Orders today" value={int(d.today.orders)} hint={d.today.orders ? `avg ${aed(d.today.sales / d.today.orders)}` : undefined} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <BarList title="Pages being viewed" rows={d.pages} label={(r) => pageName(r.label)} empty="Nobody on the website right now" />
        <BarList title="Locations" rows={d.locations.map((r) => ({ ...r, label: r.label && r.label.length === 2 ? countryName(r.label) : r.label?.replace(/, ([A-Z]{2})$/, (m, c) => `, ${countryName(c)}`) }))} empty="Nobody on the website right now" />
        <BarList title="Traffic sources" rows={d.sources} empty="Nobody on the website right now" />
        <BarList title="Devices" rows={d.devices} empty="Nobody on the website right now" />
      </div>

      <section className={`${cardCls} p-4`}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100">Recent activity</h3>
          <span className="text-xs text-surface-500 inline-flex items-center gap-1"><HiOutlineRefresh className="w-3.5 h-3.5" />Updates every 10 seconds{updated ? ` · ${updated.toLocaleTimeString('en-GB')}` : ''}</span>
        </div>
        {d.recent.length === 0 ? <p className="text-sm text-surface-500">No shopping activity in the last 24 hours.</p> : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {d.recent.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="font-medium text-surface-900 dark:text-surface-100">{EVENT_LABEL[r.type] || r.type}</span>
                <span className="text-surface-700 dark:text-surface-300 truncate">{r.type === 'purchase' ? (r.order || '') : (r.product || pageName(r.path))}</span>
                {r.value > 0 && r.type !== 'product_view' && <span className="tabular-nums text-surface-700 dark:text-surface-300">{aed(r.value)}</span>}
                <span className="ml-auto text-xs text-surface-500">{[r.place && (r.place.length === 2 ? countryName(r.place) : r.place), r.device, ago(r.at)].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ───────── Reports ───────── */

function Reports() {
  const [preset, setPreset] = useState('30d');
  const [custom, setCustom] = useState(() => { const t = dubaiToday(); return { from: shift(t, -29), to: t }; });
  const [d, setD] = useState(null);
  const [loading, setLoading] = useState(true);

  const range = useMemo(() => {
    const p = PRESETS.find((x) => x.id === preset);
    if (!p) return custom;
    const [from, to] = p.range(dubaiToday());
    return { from, to };
  }, [preset, custom]);

  useEffect(() => {
    setLoading(true);
    api.get('/analytics/report', { params: range })
      .then(({ data }) => setD(data.data))
      .catch(() => toast.error('Failed to load the report'))
      .finally(() => setLoading(false));
  }, [range]);

  const t = d?.totals; const p = d?.previous;
  const funnelMax = Math.max(1, ...(d?.funnel || []).map((f) => f.n));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border border-surface-200 dark:border-surface-800 p-1 bg-white dark:bg-surface-900">
          {PRESETS.map((x) => (
            <button key={x.id} type="button" onClick={() => setPreset(x.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${preset === x.id ? 'bg-primary-600 text-white' : 'text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'}`}>{x.label}</button>
          ))}
          <button type="button" onClick={() => setPreset('custom')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${preset === 'custom' ? 'bg-primary-600 text-white' : 'text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'}`}>Custom</button>
        </div>
        {preset === 'custom' && (
          <div className="flex items-center gap-2 text-sm">
            <input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="px-2 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900" />
            <span className="text-surface-500">to</span>
            <input type="date" value={custom.to} min={custom.from} max={dubaiToday()} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="px-2 py-1.5 rounded-lg border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900" />
          </div>
        )}
        {d && <span className="text-xs text-surface-500 ml-auto">{shortDay(d.range.from)} to {shortDay(d.range.to)}, compared with {shortDay(d.range.prev_from)} to {shortDay(d.range.prev_to)}</span>}
      </div>

      {!d || loading ? <p className="text-sm text-surface-500">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Tile label="Total sales" value={aed(t.sales)}><Change now={t.sales} before={p.sales} /></Tile>
            <Tile label="Orders" value={int(t.orders)}><Change now={t.orders} before={p.orders} /></Tile>
            <Tile label="Average order value" value={aed(t.aov)}><Change now={t.aov} before={p.aov} /></Tile>
            <Tile label="Conversion rate" value={pct(t.conversion)}><Change now={t.conversion} before={p.conversion} /></Tile>
            <Tile label="Sessions" value={int(t.sessions)}><Change now={t.sessions} before={p.sessions} /></Tile>
            <Tile label="Visitors" value={int(t.visitors)}><Change now={t.visitors} before={p.visitors} /></Tile>
            <Tile label="Page views" value={int(t.views)}><Change now={t.views} before={p.views} /></Tile>
            <Tile label="Returning visitors" value={pct(t.returning_rate)}><Change now={t.returning_rate} before={p.returning_rate} /></Tile>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <LineChart title="Sales over time" total={aed(t.sales)} data={d.days.map((x) => ({ day: x.day, v: x.sales }))} format={aed} />
            <LineChart title="Sessions over time" total={int(t.sessions)} data={d.days.map((x) => ({ day: x.day, v: x.sessions }))} format={int} />
          </div>

          <section className={`${cardCls} p-4`}>
            <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100">Conversion funnel</h3>
            <p className="text-xs text-surface-500 mb-3">Sessions that reached each step</p>
            <ol className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {d.funnel.map((f, i) => {
                const prevN = i ? d.funnel[i - 1].n : null;
                return (
                  <li key={f.key} className="flex flex-col">
                    <span className="text-xs text-surface-600 dark:text-surface-400">{f.label}</span>
                    <span className="text-lg font-semibold tabular-nums text-surface-900 dark:text-surface-100">{int(f.n)}</span>
                    <div className="mt-1 h-16 flex items-end rounded-md bg-surface-50 dark:bg-surface-800/50 overflow-hidden" title={`${f.label}: ${int(f.n)}`}>
                      <div className="w-full rounded-t bg-primary-500 dark:bg-primary-400" style={{ height: `${Math.max(f.n ? 4 : 0, (f.n / funnelMax) * 100)}%` }} />
                    </div>
                    <span className="mt-1 text-xs text-surface-500">
                      {i === 0 ? '100%' : `${pct(d.funnel[0].n ? (f.n / d.funnel[0].n) * 100 : 0)} of sessions`}
                      {i > 0 && prevN ? ` · ${pct((f.n / prevN) * 100)} from previous` : ''}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            <BarList title="Traffic sources" rows={d.sources} value={(r) => r.sessions} extra={(r) => (r.sessions ? `${pct((r.converted / r.sessions) * 100)} conv.` : '')} />
            <BarList title="Top pages" rows={d.pages} value={(r) => r.views} label={(r) => pageName(r.label)} extra={() => 'views'} />
            <BarList title="Devices" rows={d.devices} value={(r) => r.sessions} extra={(r) => (r.sessions ? `${pct((r.converted / r.sessions) * 100)} conv.` : '')} />
            <BarList title="Countries" rows={d.countries} value={(r) => r.sessions} label={(r) => countryName(r.label)} />
            <BarList title="Cities" rows={d.cities} value={(r) => r.sessions} />
            <section className={`${cardCls} p-4 xl:col-span-1 md:col-span-2`}>
              <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 mb-3">Top products</h3>
              {d.products.length === 0 ? <p className="text-sm text-surface-500">No data yet</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-surface-500">
                        <th className="py-1 font-medium">Product</th>
                        <th className="py-1 font-medium text-right" title="Product page views"><HiOutlineEye className="w-4 h-4 inline" aria-label="Views" /></th>
                        <th className="py-1 font-medium text-right" title="Added to cart"><HiOutlineShoppingCart className="w-4 h-4 inline" aria-label="Added to cart" /></th>
                        <th className="py-1 font-medium text-right">Sold</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.products.map((r) => (
                        <tr key={r.id} className="border-t border-surface-100 dark:border-surface-800">
                          <td className="py-1.5 pr-2 text-surface-800 dark:text-surface-200 truncate max-w-[160px]" title={r.label}>{r.label}</td>
                          <td className="py-1.5 text-right tabular-nums text-surface-700 dark:text-surface-300">{int(r.views)}</td>
                          <td className="py-1.5 text-right tabular-nums text-surface-700 dark:text-surface-300">{int(r.carts)}</td>
                          <td className="py-1.5 text-right tabular-nums text-surface-700 dark:text-surface-300" title={aed(r.revenue)}>{int(r.units)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export default function Analytics() {
  const [tab, setTab] = useState('live');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 dark:text-surface-100">Analytics</h1>
          <p className="text-sm text-surface-500">Your own website statistics, Dubai time. Sales come from Orders; cancelled and refunded orders are left out.</p>
        </div>
        <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
          {[{ id: 'live', label: 'Live view', icon: HiOutlineStatusOnline }, { id: 'reports', label: 'Reports', icon: HiOutlineChartBar }].map((x) => (
            <button key={x.id} type="button" onClick={() => setTab(x.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition ${tab === x.id ? 'border-primary-500 text-primary-600 dark:text-primary-400' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200'}`}>
              <x.icon className="w-4 h-4" />{x.label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'live' ? <LiveView /> : <Reports />}
    </div>
  );
}
