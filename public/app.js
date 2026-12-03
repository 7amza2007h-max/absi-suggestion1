(() => {
'use strict';
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'absi' };
const $ = (s) => document.querySelector(s);

function el(tag, cls, text, attrs) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}
async function api(path, method, body, extra) {
  try {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: Object.assign({}, H, extra || {}),
      body: body ? JSON.stringify(body) : undefined
    });
    let j = {}; try { j = await r.json(); } catch (_) {}
    return { ok: r.ok, status: r.status, j };
  } catch (_) { return { ok: false, status: 0, j: {} }; }
}

let tt;
function toast(msg, type) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (type === 'err' ? ' err' : '');
  clearTimeout(tt); tt = setTimeout(() => { t.className = ''; }, 3800);
}

/* ── صور الـ GIF المنتشرة بالخلفية ── */
(function floaters() {
  const layer = $('#floaters');
  const n = innerWidth < 600 ? 10 : 18;
  for (let i = 0; i < n; i++) {
    const im = el('img', 'fl', null, { alt: '', draggable: 'false' });
    im.src = '/absi.gif';
    const s = 36 + Math.random() * 120;
    const st = im.style;
    st.setProperty('--s', s.toFixed(0) + 'px');
    st.setProperty('--x', (Math.random() * 100).toFixed(1) + '%');
    st.setProperty('--y', (Math.random() * 100).toFixed(1) + '%');
    st.setProperty('--d', (14 + Math.random() * 18).toFixed(1) + 's');
    st.setProperty('--dl', (-Math.random() * 20).toFixed(1) + 's');
    st.setProperty('--o', (0.12 + Math.random() * 0.33).toFixed(2));
    st.setProperty('--b', s < 70 ? '2px' : '0px');
    layer.appendChild(im);
  }
})();

/* ── إرسال الاقتراح ── */
const ta = $('#idea'), ct = $('#contact'), hp = $('#hp'), btn = $('#send'), cnt = $('#cnt');
let tToken = '';
async function getT() { const r = await api('/api/t', 'POST', {}); if (r.ok) tToken = r.j.t; }
getT();
ta.addEventListener('input', () => { cnt.textContent = ta.value.length; });

$('#form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idea = ta.value.trim();
  if (idea.length < 3) { toast('اكتب فكرتك أولاً', 'err'); return; }
  btn.disabled = true;
  const r = await api('/api/suggest', 'POST', { idea, contact: ct.value.trim(), hp: hp.value, t: tToken });
  btn.disabled = false;
  if (r.ok) {
    ta.value = ''; ct.value = ''; cnt.textContent = '0';
    toast('وصلت فكرتك! شكراً لمساهمتك 🔥');
  } else if (r.status === 429) {
    toast('انتظر شوي قبل ما ترسل فكرة ثانية', 'err');
  } else {
    toast(r.j.m || 'صار خطأ، جرّب مرة ثانية', 'err');
  }
  getT();
});

/* ── الطريقة المخفية: 7 ضغطات سريعة على صورة الـ GIF بالخلفية ── */
let clicks = [];
$('#sigil').addEventListener('click', () => {
  const n = Date.now();
  clicks = clicks.filter((t) => n - t < 3000);
  clicks.push(n);
  if (clicks.length >= 7) { clicks = []; openLogin(); }
});

function openLogin() {
  if (document.getElementById('vault')) return;
  const ov = el('div', 'vault'); ov.id = 'vault';
  const box = el('form', 'vbox');
  const u = el('input', null, null, { type: 'text', placeholder: 'اسم المستخدم', autocomplete: 'username', maxlength: '64' });
  const p = el('input', null, null, { type: 'password', placeholder: 'الرقم السري', autocomplete: 'current-password', maxlength: '128' });
  const msg = el('div', 'err');
  const go = el('button', 'btn', 'دخول', { type: 'submit' });
  const close = el('button', 'btn ghostb', 'إغلاق', { type: 'button' });
  box.append(el('h2', null, 'ABSI // ACCESS'), u, p, msg, go, close);
  ov.appendChild(box); document.body.appendChild(ov);
  u.focus();

  const shut = () => ov.remove();
  close.addEventListener('click', shut);
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') shut(); });

  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true; msg.textContent = '';
    const k = await api('/api/k', 'POST', {});
    if (!k.ok) { msg.textContent = k.status === 429 ? 'محاولات كثيرة، انتظر' : 'خطأ'; go.disabled = false; return; }
    const r = await api('/api/login', 'POST', { u: u.value, p: p.value, k: k.j.k });
    go.disabled = false;
    if (r.ok) { p.value = ''; shut(); openAdmin(r.j.csrf); }
    else if (r.status === 429) {
      const w = r.j.wait ? Math.ceil(r.j.wait / 60) : 15;
      msg.textContent = r.j.m === 'locked' ? 'تم القفل مؤقتاً، جرّب بعد ' + w + ' دقيقة' : 'محاولات كثيرة، انتظر شوي';
    } else msg.textContent = 'بيانات غير صحيحة';
    p.value = '';
  });
}

/* ── لوحة المالك ── */
function openAdmin(csrf) {
  const X = { 'X-CSRF': csrf };
  const root = el('div', 'admin'); root.id = 'admin';
  const bar = el('div', 'abar');
  const title = el('h2', null, 'ABSI SUGGESTIONS');
  const tools = el('div', 'tools');
  const bFilter = el('button', 'btn ghostb', 'غير المقروء فقط', { type: 'button' });
  const bRef = el('button', 'btn ghostb', 'تحديث', { type: 'button' });
  const bOut = el('button', 'btn', 'خروج', { type: 'button' });
  tools.append(bFilter, bRef, bOut); bar.append(title, tools);
  const box = el('div', 'alist');
  root.append(bar, box); document.body.appendChild(root);
  document.body.style.overflow = 'hidden';

  let items = [], onlyUnread = false, idle;

  const logout = async () => {
    clearTimeout(idle);
    await api('/api/admin/logout', 'POST', {}, X);
    root.remove(); document.body.style.overflow = '';
  };
  const bump = () => { clearTimeout(idle); idle = setTimeout(logout, 19 * 60 * 1000); };
  ['click', 'keydown', 'scroll', 'touchstart'].forEach((ev) => root.addEventListener(ev, bump, { passive: true }));
  bump();

  function render() {
    box.replaceChildren();
    const shown = items.filter((i) => !onlyUnread || !i.read);
    title.textContent = 'ABSI SUGGESTIONS — ' + items.length + ' (' + items.filter((i) => !i.read).length + ' جديد)';
    if (!shown.length) { box.appendChild(el('div', 'empty', 'ما في اقتراحات بعد')); return; }
    for (const it of shown) {
      const c = el('div', 'acard' + (it.read ? '' : ' unread'));
      c.appendChild(el('div', 'txt', it.idea));
      const m = el('div', 'meta');
      m.append(el('span', null, '📞 ' + (it.contact || 'بدون طريقة تواصل')), el('span', null, '🕒 ' + new Date(it.at).toLocaleString('ar')));
      const acts = el('div', 'acts');
      const rd = el('button', 'btn ghostb', it.read ? 'علّمه غير مقروء' : 'علّمه مقروء', { type: 'button' });
      const del = el('button', 'btn', 'حذف', { type: 'button' });
      rd.addEventListener('click', async () => {
        const r = await api('/api/admin/read/' + encodeURIComponent(it.id), 'POST', {}, X);
        if (r.ok) { it.read = r.j.read; render(); }
      });
      del.addEventListener('click', async () => {
        if (!confirm('تحذف هاد الاقتراح؟')) return;
        const r = await api('/api/admin/suggestions/' + encodeURIComponent(it.id), 'DELETE', null, X);
        if (r.ok) { items = items.filter((x) => x.id !== it.id); render(); }
      });
      acts.append(rd, del); c.append(m, acts); box.appendChild(c);
    }
  }
  async function load() {
    const r = await api('/api/admin/suggestions', 'GET', null, X);
    if (!r.ok) { await logout(); toast('انتهت الجلسة', 'err'); return; }
    items = r.j.items || []; render();
  }
  bFilter.addEventListener('click', () => { onlyUnread = !onlyUnread; bFilter.textContent = onlyUnread ? 'عرض الكل' : 'غير المقروء فقط'; render(); });
  bRef.addEventListener('click', load);
  bOut.addEventListener('click', logout);
  load();
}
})();
