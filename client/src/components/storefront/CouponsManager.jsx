import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../services/api';
import { toast } from '../ui/Toast';
import { usePermission } from '../../hooks/usePermission';
import { HiOutlinePlus, HiOutlineTrash, HiOutlineTicket, HiOutlineClipboardCopy, HiOutlinePencil } from 'react-icons/hi';

/**
 * COUPONS MANAGER (Storefront sub-module)
 * Codes customers type at checkout. A coupon takes a percentage off every product, or only one
 * product (optionally only N units of it), and can make delivery free. Uses are counted from
 * orders that were not cancelled, so a cancelled order gives its use back.
 */

const inputCls = 'w-full px-3 py-2 rounded-lg text-sm border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900 text-surface-900 dark:text-surface-100 disabled:opacity-60';
const labelCls = 'block text-[11px] uppercase tracking-wider text-surface-500 mb-1';
const cardCls = 'rounded-xl border border-surface-200 dark:border-surface-800 bg-white dark:bg-surface-900 p-4';
const EMPTY = { code: '', description: '', percent_off: '100', product_id: '', max_units: '1', free_shipping: true, max_uses: '1', per_phone: '1', ends_at: '', count: '1' };

/** Random readable suffix (no 0/O/1/I) for batches of single-use codes. */
const suffix = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');

function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-surface-500 mt-1">{hint}</span>}
    </label>
  );
}

function summary(c) {
  const parts = [];
  if (Number(c.percent_off)) parts.push(`${Number(c.percent_off)}% off ${c.product_name ? `${c.max_units ? `${c.max_units} × ` : ''}${c.product_name}` : 'the bag'}`);
  if (c.free_shipping) parts.push('free delivery');
  return parts.join(' + ') || 'No discount';
}

/** A saved coupon as form values (dates as YYYY-MM-DD in local time). */
function toForm(c) {
  const day = (d) => {
    if (!d) return '';
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  };
  const str = (n) => (n == null ? '' : String(Number(n)));
  return {
    code: c.code, description: c.description || '', percent_off: str(c.percent_off), product_id: c.product_id ? String(c.product_id) : '',
    max_units: str(c.max_units) || '1', free_shipping: Boolean(c.free_shipping), max_uses: str(c.max_uses), per_phone: str(c.per_phone),
    ends_at: day(c.ends_at), count: '1',
  };
}

/** Create form, or the edit form when `editing` is a saved coupon. */
function CouponForm({ products, editing, onSaved, onCancel }) {
  const [v, setV] = useState(() => (editing ? toForm(editing) : EMPTY));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    const base = v.code.trim().toUpperCase().replace(/-+$/, '');
    const count = Math.min(50, Math.max(1, parseInt(v.count, 10) || 1));
    if (!/^[A-Z0-9-]{3,34}$/.test(base) && !(editing && /^[A-Z0-9-]{3,40}$/.test(base))) return toast.error(base.length > (editing ? 40 : 34) ? `Code is too long: ${base.length} characters, at most ${editing ? 40 : 34}` : base.length < 3 ? 'Code needs at least 3 characters' : 'Code can use letters, numbers and dashes only');
    const codes = count === 1 ? [base] : Array.from({ length: count }, () => `${base}-${suffix()}`);
    const body = {
      description: v.description.trim() || null,
      percent_off: Number(v.percent_off) || 0,
      product_id: v.product_id ? Number(v.product_id) : null,
      max_units: v.product_id && v.max_units ? Number(v.max_units) : null,
      free_shipping: Boolean(v.free_shipping),
      max_uses: v.max_uses ? Number(v.max_uses) : null,
      per_phone: v.per_phone ? Number(v.per_phone) : null,
      ends_at: v.ends_at ? `${v.ends_at} 23:59:59` : null,
    };
    try {
      setSaving(true);
      if (editing) {
        await api.put(`/coupons/${editing.id}`, { ...body, code: base });
        toast.success(`Coupon ${base} saved`);
      } else {
        for (const code of codes) await api.post('/coupons', { ...body, code });
        toast.success(count === 1 ? `Coupon ${codes[0]} created` : `${count} coupons created`);
        setV(EMPTY);
      }
      onSaved();
    } catch (err) {
      toast.error(err.response?.data?.error || (editing ? 'Failed to save coupon' : 'Failed to create coupon'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className={cardCls} onSubmit={save}>
      <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 mb-1">{editing ? <>Edit coupon <span className="font-mono">{editing.code}</span></> : 'New coupon'}</h3>
      <p className="text-xs text-surface-500 mb-3">
        {editing
          ? <>Changes apply to the next orders; orders already placed keep their discount.{editing.uses > 0 && <> Used {editing.uses} {editing.uses === 1 ? 'time' : 'times'} so far.</>} If you change the code, the old code stops working.</>
          : <>Customers type the code at checkout. For a giveaway to several people, set &quot;How many codes&quot; above 1: each person gets their own single-use code.</>}
      </p>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <Field label="Code" hint={Number(v.count) > 1 ? 'A random ending is added to each code' : undefined}>
          <input className={`${inputCls} font-mono uppercase`} required value={v.code} onChange={(e) => setV((s) => ({ ...s, code: e.target.value.toUpperCase().replace(/[\s_.]+/g, '-').replace(/[^A-Z0-9-]/g, '').replace(/-{2,}/g, '-').replace(/^-/, '') }))} placeholder="e.g. WELCOME10" />
        </Field>
        {editing ? (
          <Field label="Uses so far">
            <input className={inputCls} disabled value={`${editing.uses}${editing.max_uses != null ? ` of ${editing.max_uses}` : ''}`} />
          </Field>
        ) : (
          <Field label="How many codes">
            <input className={inputCls} type="number" min="1" max="50" value={v.count} onChange={set('count')} />
          </Field>
        )}
        <Field label="Discount (%)">
          <input className={inputCls} type="number" min="0" max="100" step="0.01" value={v.percent_off} onChange={set('percent_off')} />
        </Field>
        <Field label="Ends on" hint="Leave empty for no end date">
          <input className={inputCls} type="date" value={v.ends_at} onChange={set('ends_at')} />
        </Field>
        <Field label="Only for this product" className="md:col-span-2" hint="Leave on 'Whole bag' to discount every product">
          <select className={inputCls} value={v.product_id} onChange={set('product_id')}>
            <option value="">Whole bag</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Units discounted" hint="Per order, for the product above">
          <input className={inputCls} type="number" min="1" disabled={!v.product_id} value={v.max_units} onChange={set('max_units')} />
        </Field>
        <Field label="Uses per code" hint="Empty = unlimited">
          <input className={inputCls} type="number" min="1" value={v.max_uses} onChange={set('max_uses')} />
        </Field>
        <Field label="Uses per phone number" hint="Empty = unlimited">
          <input className={inputCls} type="number" min="1" value={v.per_phone} onChange={set('per_phone')} />
        </Field>
        <Field label="Internal note" className="md:col-span-3" hint="Only the team sees this">
          <input className={inputCls} value={v.description} onChange={set('description')} placeholder="e.g. Crown set giveaway, December" />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
        <label className="inline-flex items-center gap-2 text-sm text-surface-800 dark:text-surface-200">
          <input type="checkbox" checked={v.free_shipping} onChange={set('free_shipping')} /> Free delivery
        </label>
        <div className="flex items-center gap-2">
          {editing && <button type="button" onClick={onCancel} className="btn-secondary text-sm">Cancel</button>}
          <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2 text-sm">
            {editing ? <>{saving ? 'Saving…' : 'Save changes'}</> : <><HiOutlinePlus className="w-4 h-4" /> {saving ? 'Creating…' : 'Create'}</>}
          </button>
        </div>
      </div>
    </form>
  );
}

export default function CouponsManager() {
  const canUpdate = usePermission('settings.update');
  const [rows, setRows] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const formRef = useRef(null);
  const edit = (c) => { setEditing(c); formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/coupons');
      setRows(data.data || []);
    } catch {
      toast.error('Failed to load coupons');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!canUpdate) return;
    api.get('/products', { params: { limit: 200, status: 'active' } })
      .then(({ data }) => setProducts((data.products || []).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => {});
  }, [canUpdate]);

  const toggle = async (c) => {
    try { await api.put(`/coupons/${c.id}`, { is_active: !c.is_active }); load(); } catch (e) { toast.error(e.response?.data?.error || 'Failed to update'); }
  };
  const remove = async (c) => {
    if (!window.confirm(`Delete coupon ${c.code}? A used coupon is switched off instead, so its history stays.`)) return;
    try { await api.delete(`/coupons/${c.id}`); load(); } catch (e) { toast.error(e.response?.data?.error || 'Failed to delete'); }
  };
  const copy = (code) => navigator.clipboard?.writeText(code).then(() => toast.success(`${code} copied`));

  return (
    <div className="space-y-4">
      {canUpdate && (
        <div ref={formRef} className="scroll-mt-4">
          <CouponForm
            key={editing ? `edit-${editing.id}` : 'new'}
            products={products}
            editing={editing}
            onSaved={() => { setEditing(null); load(); }}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}
      <div className={cardCls}>
        <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 inline-flex items-center gap-2 mb-3"><HiOutlineTicket className="w-4 h-4" /> Coupons</h3>
        {loading ? <p className="text-sm text-surface-500">Loading…</p> : rows.length === 0 ? (
          <p className="text-sm text-surface-500">No coupons yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-surface-500 border-b border-surface-200 dark:border-surface-800">
                  <th className="py-2 pr-3 font-medium">Code</th>
                  <th className="py-2 pr-3 font-medium">Gives</th>
                  <th className="py-2 pr-3 font-medium">Used</th>
                  <th className="py-2 pr-3 font-medium">Ends</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {rows.map((c) => {
                  const usedUp = c.max_uses != null && c.uses >= c.max_uses;
                  const expired = c.ends_at && new Date(c.ends_at) < new Date();
                  return (
                    <tr key={c.id} className={`align-top ${editing?.id === c.id ? 'bg-primary-50/60 dark:bg-primary-900/10' : ''}`}>
                      <td className="py-2 pr-3">
                        <button type="button" onClick={() => copy(c.code)} className="inline-flex items-center gap-1 font-mono text-surface-900 dark:text-surface-100 hover:text-primary-600" title="Copy code">
                          {c.code} <HiOutlineClipboardCopy className="w-3.5 h-3.5 text-surface-400" />
                        </button>
                        {c.description && <p className="text-surface-500 mt-0.5">{c.description}</p>}
                      </td>
                      <td className="py-2 pr-3 text-surface-700 dark:text-surface-300">{summary(c)}</td>
                      <td className="py-2 pr-3 text-surface-700 dark:text-surface-300">
                        {c.uses}{c.max_uses != null ? ` / ${c.max_uses}` : ''}
                        {c.orders && <p className="text-surface-500 mt-0.5 font-mono">{c.orders}</p>}
                      </td>
                      <td className="py-2 pr-3 text-surface-700 dark:text-surface-300 whitespace-nowrap">{c.ends_at ? new Date(c.ends_at).toLocaleDateString() : 'No end'}</td>
                      <td className="py-2 pr-3">
                        <span className={`px-2 py-0.5 rounded text-[11px] whitespace-nowrap ${!c.is_active ? 'bg-surface-100 text-surface-500 dark:bg-surface-800' : usedUp || expired ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}`}>
                          {!c.is_active ? 'Off' : usedUp ? 'Used up' : expired ? 'Expired' : 'Active'}
                        </span>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {canUpdate && (
                          <>
                            <button type="button" onClick={() => edit(c)} className="inline-flex items-center gap-1 text-primary-600 hover:underline mr-3"><HiOutlinePencil className="w-3.5 h-3.5" /> Edit</button>
                            <button type="button" onClick={() => toggle(c)} className="text-primary-600 hover:underline mr-3">{c.is_active ? 'Switch off' : 'Switch on'}</button>
                            <button type="button" onClick={() => remove(c)} className="inline-flex items-center gap-1 text-red-600 hover:underline"><HiOutlineTrash className="w-3.5 h-3.5" /> Delete</button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
