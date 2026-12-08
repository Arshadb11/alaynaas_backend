/**
 * Shared look for every customer email: logo header, white card, footer with the website and store email.
 * Email clients need tables and inline styles, so everything here is plain HTML strings.
 */
const SITE = (process.env.STOREFRONT_URL || 'https://www.alaynaas.com').replace(/\/$/, '');
const C = { GOLD: '#a57a12', INK: '#1d1a16', MUTED: '#7a7166', LINE: '#e8e0d2', PAPER: '#f7f3ec' };

/** Text direction helpers: Arabic emails are right-to-left. */
const dirOf = (lang) => (lang === 'ar' ? 'rtl' : 'ltr');
const FONT = "-apple-system,'Segoe UI',Tahoma,Helvetica,Arial,sans-serif";

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** Dark call-to-action button. */
const button = (href, label) =>
  `<a href="${esc(href)}" style="display:inline-block;background:${C.INK};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-size:13px;letter-spacing:.5px">${esc(label)}</a>`;

/** Kicker + serif title + paragraphs (plain text, escaped), as one table row. */
function intro({ kicker, title, paragraphs = [] }) {
  return `
    <tr><td style="padding:30px 32px 8px">
      ${kicker ? `<div style="font-size:12px;letter-spacing:2px;color:${C.GOLD};text-transform:uppercase">${esc(kicker)}</div>` : ''}
      <h1 style="margin:8px 0 12px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;line-height:1.25;color:${C.INK}">${esc(title)}</h1>
      ${paragraphs.filter(Boolean).map((p) => `<p style="margin:0 0 14px;font-size:14px;line-height:1.7;color:${C.INK}">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}
    </td></tr>`;
}

/**
 * Full email document. `rows` is the inner HTML (table rows) between the header and the footer.
 * `support` is the store email shown in the footer.
 */
function page({ title, preheader = '', rows, support = '', lang = 'en' }) {
  const dir = dirOf(lang);
  return `<!doctype html>
<html lang="${lang === 'ar' ? 'ar' : 'en'}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body dir="${dir}" style="margin:0;padding:0;background:${C.PAPER};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.PAPER}">
<tr><td align="center" style="padding:28px 12px">
  <table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;font-family:${FONT};text-align:${dir === 'rtl' ? 'right' : 'left'}">
    <tr><td align="center" style="padding:30px 32px 18px;border-bottom:1px solid ${C.LINE}">
      <a href="${SITE}" style="text-decoration:none"><img src="${SITE}/images/email-logo.png" width="220" height="49" alt="ALAYNAA&#8217;S" style="display:block;border:0;width:220px;height:auto;font-family:Georgia,serif;font-size:24px;letter-spacing:4px;color:${C.INK}"></a>
    </td></tr>
    ${rows}
    <tr><td align="center" style="padding:18px 32px;border-top:1px solid ${C.LINE};font-size:11px;color:${C.MUTED};letter-spacing:1px">
      <a href="${SITE}" style="color:${C.MUTED};text-decoration:none">www.alaynaas.com</a>${support ? `<br><a href="mailto:${esc(support)}" style="color:${C.MUTED};text-decoration:none">${esc(support)}</a>` : ''}
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;
}

/** A simple email: title, paragraphs, optional button, closing line. Returns { html, text }. */
function simple({ title, kicker, paragraphs = [], cta, closing, support, lang = 'en' }) {
  const rows = intro({ kicker, title, paragraphs })
    + (cta ? `<tr><td style="padding:4px 32px 18px">${button(cta.href, cta.label)}</td></tr>` : '')
    + (closing ? `<tr><td style="padding:6px 32px 30px"><p style="margin:0;font-size:13px;line-height:1.7;color:${C.MUTED}">${esc(closing)}</p></td></tr>` : '<tr><td style="padding:0 0 18px"></td></tr>');
  const text = [title, '', ...paragraphs.filter(Boolean), '', cta ? `${cta.label}: ${cta.href}` : '', closing || ''].join('\n').trim();
  return { html: page({ title, preheader: paragraphs[0] || '', rows, support, lang }), text };
}

module.exports = { SITE, C, esc, button, intro, page, simple, dirOf };
