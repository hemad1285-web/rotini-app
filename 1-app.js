'use strict';
/* ROTINI: no frameworks, no network. Data lives only on this device. */

const AREAS = { dera3: 'الدراع بايظ', medad: 'MEDAD', life: 'الحياة الشخصية' };
const PRI = { urgent: 'عاجل', important: 'مهم', normal: 'عادي' };
const STAT = { todo: 'لم تبدأ', doing: 'قيد التنفيذ', done: 'مكتملة', deferred: 'مؤجلة' };
const DAYN = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DSH = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
const AR = n => Number(n).toLocaleString('ar-EG');

/* ---------- time (Cairo) ---------- */
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
const today = () => fmt.format(new Date());
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dow = s => new Date(Date.parse(s + 'T00:00:00Z')).getUTCDay();
const longDate = s => new Intl.DateTimeFormat('ar-EG', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(Date.parse(s + 'T00:00:00Z')));
const shortDate = s => new Intl.DateTimeFormat('ar-EG', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(Date.parse(s + 'T00:00:00Z')));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- storage: IndexedDB primary, localStorage mirror, previous-state copy, daily snapshots ---------- */
const empty = () => ({ v: 1, updated: 0, tasks: [], projects: [], dumps: [], reviews: {} });
let storageOK = true, lastError = '', toastLater = '', db = empty(), meta = {}, lastSaved = '', idbOK = true, _idb = null;
const validate = d => !!(d && typeof d === 'object' && Array.isArray(d.tasks) && Array.isArray(d.projects) && Array.isArray(d.dumps) && d.reviews && typeof d.reviews === 'object');
const hasData = d => !!d && (d.tasks.length + d.projects.length + d.dumps.length + Object.keys(d.reviews).length) > 0;
function openIDB() {
  return new Promise(res => {
    if (!window.indexedDB) return res(null);
    let r; try { r = indexedDB.open('rotini', 1); } catch (e) { return res(null); }
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
  });
}
const idbGet = k => new Promise(res => { if (!_idb) return res(null); try { const q = _idb.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result === undefined ? null : q.result); q.onerror = () => res(null); } catch (e) { res(null); } });
const idbSet = (pairs) => new Promise(res => { if (!_idb) return res(false); try { const tx = _idb.transaction('kv', 'readwrite'); const st = tx.objectStore('kv'); pairs.forEach(([k, v]) => st.put(v, k)); tx.oncomplete = () => res(true); tx.onerror = tx.onabort = () => res(false); } catch (e) { res(false); } });
const lsGet = k => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
async function init() {
  _idb = await openIDB(); idbOK = !!_idb;
  const [iD, iB, iS, iM] = await Promise.all([idbGet('data'), idbGet('bak'), idbGet('snaps'), idbGet('meta')]);
  const lD = lsGet('rotini.mirror.data'), lB = lsGet('rotini.mirror.bak'), lS = lsGet('rotini.mirror.snaps'), legacy = lsGet('rotini.data.v1');
  meta = iM || lsGet('rotini.mirror.meta') || {};
  const prim = [iD, lD, legacy].filter(validate).sort((x, y) => (y.updated || 0) - (x.updated || 0));
  let pick = prim[0] || null, from = '';
  if (!pick) {
    const snapsAll = Object.assign({}, lS || {}, iS || {}); const days = Object.keys(snapsAll).sort().reverse();
    const cands = [iB, lB, ...days.map(d => snapsAll[d])].filter(d => validate(d) && hasData(d));
    if (cands[0]) { pick = cands[0]; from = 'backup'; }
  }
  db = pick || empty(); lastSaved = JSON.stringify(db);
  if (from) { toastLater = 'تم استرجاع نسخة محفوظة تلقائيًا'; await persist(false); }
  else if (pick && !iD) await persist(false);          // migrate mirror/legacy into IndexedDB
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(ok => { meta.persisted = !!ok; saveMeta(); render(); }).catch(() => {});
}
let chain = Promise.resolve();
function persist(rotate = true) {
  chain = chain.then(async () => {
    const next = JSON.stringify(db); const prevStr = lastSaved; lastSaved = next;
    const sets = [['data', db]];
    let bak = null; try { const p = prevStr && JSON.parse(prevStr); if (rotate && p && prevStr !== next && hasData(p)) bak = p; } catch (e) {}
    if (bak) sets.push(['bak', bak]);
    let snapsObj = null;
    if (hasData(db)) { snapsObj = (await idbGet('snaps')) || lsGet('rotini.mirror.snaps') || {}; snapsObj[today()] = db; Object.keys(snapsObj).sort().reverse().slice(7).forEach(d => delete snapsObj[d]); sets.push(['snaps', snapsObj]); }
    const okI = await idbSet(sets);
    let okL = lsSet('rotini.mirror.data', db); if (bak) lsSet('rotini.mirror.bak', bak); if (snapsObj) lsSet('rotini.mirror.snaps', snapsObj);
    storageOK = okI || okL;
    if (!storageOK) { lastError = 'IndexedDB و localStorage فشلا'; toast('تعذّر الحفظ على الجهاز! صدّر نسخة احتياطية الآن'); }
  }).catch(e => { storageOK = false; lastError = String(e && e.message || e); });
  return chain;
}
function save() { db.updated = Date.now(); return persist(true); }
function saveMeta() { idbSet([['meta', meta]]); lsSet('rotini.mirror.meta', meta); }
const whenSaved = () => chain;

/* ---------- helpers ---------- */
const byId = id => db.tasks.find(t => t.id === id);
const proj = id => db.projects.find(p => p.id === id);
const prank = { urgent: 0, important: 1, normal: 2 };
const sortT = (a, b) => (prank[a.priority] - prank[b.priority]) || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0) || (((a.time || '99') < (b.time || '99')) ? -1 : ((a.time || '99') > (b.time || '99')) ? 1 : 0) || (a.created - b.created);
const open = t => t.status !== 'done' && t.status !== 'deferred';
const dueToday = () => db.tasks.filter(t => open(t) && t.due && t.due <= today()).sort(sortT);
const doneOn = d => db.tasks.filter(t => t.status === 'done' && t.doneAt === d);
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600); }

/* ---------- views ---------- */
function taskRow(t) {
  const p = t.project && proj(t.project);
  const late = open(t) && t.due && t.due < today();
  return `<div class="task ${t.status === 'done' ? 'done' : ''}" data-task="${t.id}">
    <button class="chk" data-act="toggle" data-id="${t.id}" aria-label="${t.status === 'done' ? 'إلغاء الإكمال' : 'إكمال المهمة'}">${t.status === 'done' ? '✓' : ''}</button>
    <button class="tbody" data-act="edit" data-id="${t.id}"><div class="t">${esc(t.title)}</div>
      <div class="meta">${t.priority !== 'normal' ? `<span class="chip ${t.priority}">${PRI[t.priority]}</span>` : ''}${t.status === 'doing' ? '<span class="chip doing">قيد التنفيذ</span>' : ''}${t.status === 'deferred' ? '<span class="chip">مؤجلة</span>' : ''}${t.due ? `<span class="chip ${late ? 'late' : ''}">${late ? 'متأخرة · ' : ''}${shortDate(t.due)}${t.time ? ' · <bdi>' + esc(t.time) + '</bdi>' : ''}</span>` : ''}<span class="chip area">${AREAS[t.area]}</span>${p ? `<span class="chip">${esc(p.name)}</span>` : ''}</div></button></div>`;
}
const tasksBlock = (list, emptyTitle, emptyHint) => list.length ? `<div class="list">${list.map(taskRow).join('')}</div>` : `<div class="empty"><b>${emptyTitle}</b>${emptyHint || ''}</div>`;
const header = (title, sub, back) => `<div class="top">${back ? `<button class="back" data-act="back" aria-label="رجوع">→</button>` : ''}<div style="flex:1"><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div></div>`;
function backupBanner() {
  const n = db.tasks.length + db.dumps.length + db.projects.length;
  if (!n) return '';
  const days = meta.lastExport ? Math.floor((Date.parse(today()) - Date.parse(meta.lastExport)) / 864e5) : null;
  if (days === null) return `<div class="banner">لم تأخذ نسخة احتياطية بعد. <a href="#/backup" style="color:inherit">خذ واحدة الآن</a></div>`;
  if (days >= 7) return `<div class="banner">آخر نسخة احتياطية من ${AR(days)} يوم. <a href="#/backup" style="color:inherit">حدّثها</a></div>`;
  return `<div class="sub" style="margin-bottom:12px">آخر نسخة احتياطية: ${longDate(meta.lastExport)}</div>`;
}

function vHome() {
  const td = today(), due = dueToday(), dn = doneOn(td), total = due.length + dn.length;
  const pct = total ? Math.round(dn.length / total * 100) : 0;
  const urgent = due.filter(t => t.priority === 'urgent').length;
  const days = [-3, -2, -1, 0, 1, 2, 3].map(k => addDays(td, k));
  const cnt = d => db.tasks.filter(t => (t.status !== 'done' && t.status !== 'deferred' && t.due === d) || (t.status === 'done' && t.doneAt === d)).length;
  const areas = Object.keys(AREAS).map(a => `<a href="#/area/${a}"><span class="sub">${AREAS[a]}</span><b>${AR(db.tasks.filter(t => t.area === a && open(t)).length)}</b></a>`).join('');
  if (!db.tasks.length) return header('أهلاً يا هندسة', longDate(td)) +
    `<div class="empty" style="margin:6px 0 16px"><b>أهلاً بك في روتيني</b>ابدأ بأول مهمة لك. اكتبها الآن وحدد وقتها، وكل بياناتك تبقى على جهازك.</div>
    <button class="add-btn" data-act="new">＋ أضف أول مهمة</button>
    <h2>الأقسام</h2><div class="areas">${areas}</div>`;
  return header('أهلاً يا هندسة', longDate(td)) + backupBanner() +
    `<div class="grid2"><div class="stat hero"><span class="sub">إنجاز اليوم</span><b><bdi>${total ? AR(pct) + '٪' : '—'}</bdi></b><span class="sub">${total ? AR(dn.length) + ' من ' + AR(total) : 'لا مهام لليوم'}</span></div>
      <a class="stat" href="#/today" style="text-decoration:none;color:inherit"><span class="sub">متبقي اليوم</span><b>${AR(due.length)}</b><span class="sub">${urgent ? AR(urgent) + ' عاجلة' : 'لا يوجد عاجل'}</span></a></div>
    <div class="bar" style="margin:14px 0"><i style="width:${pct}%"></i></div>
    <button class="add-btn" data-act="new">＋ مهمة جديدة</button>
    <h2>الأسبوع</h2><div class="week">${days.map(d => `<div class="day ${d === td ? 'on' : ''}">${DSH[dow(d)]}<b>${AR(cnt(d))}</b></div>`).join('')}</div>
    <h2>أهم ما أمامك</h2>${tasksBlock(due.slice(0, 4), 'لا مهام لليوم', 'اضغط «مهمة جديدة» أو أفرغ رأسك في صندوق الأفكار.')}
    <h2>الأقسام</h2><div class="areas">${areas}</div>`;
}
function vToday() {
  const td = today(), due = dueToday(), dn = doneOn(td);
  return header('اليوم', longDate(td)) + `<button class="add-btn" data-act="new">＋ مهمة لليوم</button><h2>المطلوب (${AR(due.length)})</h2>` +
    tasksBlock(due, 'لا شيء مطلوب اليوم', 'أضف مهمة أو اسحب واحدة من قسم آخر.') +
    (dn.length ? `<h2>أُنجز اليوم (${AR(dn.length)})</h2><div class="list">${dn.map(taskRow).join('')}</div>` : '');
}
function vProjects() {
  const blocks = Object.keys(AREAS).map(a => {
    const ps = db.projects.filter(p => p.area === a);
    return `<h2>${AREAS[a]}</h2><div class="list">${ps.map(p => { const ts = db.tasks.filter(t => t.project === p.id); const d = ts.filter(t => t.status === 'done').length; return `<a class="task" href="#/project/${p.id}" style="text-decoration:none;color:inherit"><div class="tbody"><div class="t">${esc(p.name)}</div><div class="bar" style="margin-top:8px"><i style="width:${ts.length ? d / ts.length * 100 : 0}%"></i></div><div class="sub" style="margin-top:4px">${AR(d)} من ${AR(ts.length)} مهمة</div></div></a>`; }).join('') || '<div class="empty">لا مشاريع في هذا القسم</div>'}</div><div style="margin-top:8px"><a class="btn small" style="display:inline-flex;align-items:center;text-decoration:none;color:inherit" href="#/area/${a}">كل مهام القسم</a></div>`;
  }).join('');
  return header('المشاريع', 'كل مشروع مستقل بمهامه') + `<button class="add-btn" data-act="newproject">＋ مشروع جديد</button>` + blocks;
}
function vProject(id) {
  const p = proj(id); if (!p) return vProjects();
  const ts = db.tasks.filter(t => t.project === id);
  return header(esc(p.name), AREAS[p.area], true) + `<button class="add-btn" data-act="new" data-project="${id}">＋ مهمة في المشروع</button><h2>المهام (${AR(ts.length)})</h2>` +
    tasksBlock(ts.slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || sortT(a, b)), 'المشروع فارغ', 'أضف أول مهمة له.') +
    `<div class="row"><button class="btn small" data-act="renameproject" data-id="${id}">تعديل الاسم</button><button class="btn danger small" data-act="delproject" data-id="${id}">حذف المشروع</button></div>`;
}
function vArea(a) {
  if (!AREAS[a]) return vProjects();
  const ts = db.tasks.filter(t => t.area === a);
  const op = ts.filter(open).sort(sortT), df = ts.filter(t => t.status === 'deferred'), dn = ts.filter(t => t.status === 'done');
  const ps = db.projects.filter(p => p.area === a);
  return header(AREAS[a], `${AR(op.length)} مفتوحة · ${AR(ps.length)} مشروع`, true) + `<button class="add-btn" data-act="new" data-area="${a}">＋ مهمة في ${AREAS[a]}</button>` +
    (ps.length ? `<h2>المشاريع</h2><div class="pill">${ps.map(p => `<a class="chip area" style="padding:8px 14px;text-decoration:none" href="#/project/${p.id}">${esc(p.name)}</a>`).join('')}</div>` : '') +
    `<h2>المفتوحة</h2>${tasksBlock(op, 'لا مهام مفتوحة')}` + (df.length ? `<h2>مؤجلة (${AR(df.length)})</h2><div class="list">${df.map(taskRow).join('')}</div>` : '') + (dn.length ? `<h2>مكتملة (${AR(dn.length)})</h2><div class="list">${dn.slice(-10).reverse().map(taskRow).join('')}</div>` : '');
}
function vLater() {
  const df = db.tasks.filter(t => t.status === 'deferred').sort(sortT);
  return header('المهام المؤجلة', 'لا تضيع ولا تزاحم يومك', true) + (df.length ? `<div class="list">${df.map(t => taskRow(t) ).join('')}</div><div class="sub" style="margin-top:12px">اضغط على المهمة لإعادتها لليوم أو تغيير حالتها.</div>` : '<div class="empty"><b>لا مهام مؤجلة</b></div>');
}
function vDump() {
  return header('تفريغ الأفكار', 'اكتب أي فكرة الآن ورتبها بعدين') +
    `<textarea id="dump-in" placeholder="اكتب أي شيء يشغل بالك…"></textarea><div class="row"><button class="btn pri" data-act="dumpadd">حفظ الفكرة</button></div><h2>الأفكار (${AR(db.dumps.length)})</h2>` +
    (db.dumps.length ? db.dumps.slice().reverse().map(d => `<div class="dump"><p>${esc(d.text)}</p><div class="row"><button class="btn small pri" data-act="dump2task" data-id="${d.id}">حوّلها لمهمة</button><button class="btn small danger" data-act="dumpdel" data-id="${d.id}">حذف</button></div></div>`).join('') : '<div class="empty"><b>الصندوق فاضي</b>ما يخطر على بالك يتسجل هنا.</div>');
}
function vStats() {
  const td = today(), days = [-6, -5, -4, -3, -2, -1, 0].map(k => addDays(td, k));
  const counts = days.map(d => doneOn(d).length), mx = Math.max(1, ...counts);
  const wk = counts.reduce((a, b) => a + b, 0);
  const openAll = db.tasks.filter(open).length, late = db.tasks.filter(t => open(t) && t.due && t.due < td).length;
  const dn = doneOn(td).length, dtot = dueToday().length + dn;
  const per = Object.keys(AREAS).map(a => { const ts = db.tasks.filter(t => t.area === a); const d = ts.filter(t => t.status === 'done').length; return `<div class="task"><div class="tbody"><div class="t">${AREAS[a]}</div><div class="bar" style="margin-top:8px"><i style="width:${ts.length ? d / ts.length * 100 : 0}%"></i></div><div class="sub" style="margin-top:4px">${AR(d)} من ${AR(ts.length)} مكتملة</div></div></div>`; }).join('');
  return header('الإحصائيات', 'من بياناتك الفعلية فقط', true) +
    `<div class="grid2"><div class="stat hero"><span class="sub">اليوم</span><b><bdi>${dtot ? AR(Math.round(dn / dtot * 100)) + '٪' : '—'}</bdi></b><span class="sub">${dtot ? AR(dn) + ' من ' + AR(dtot) : 'لا مهام لليوم'}</span></div><div class="stat"><span class="sub">آخر ٧ أيام</span><b>${AR(wk)}</b><span class="sub">مهمة مكتملة</span></div>
    <div class="stat"><span class="sub">مفتوحة الآن</span><b>${AR(openAll)}</b></div><div class="stat"><span class="sub">متأخرة</span><b style="color:${late ? 'var(--red)' : 'inherit'}">${AR(late)}</b></div></div>
    <h2>الإنجاز اليومي</h2><div class="card"><div class="chart">${days.map((d, i) => `<div>${AR(counts[i])}<i class="${d === td ? 'hi' : ''}" style="height:${Math.max(4, counts[i] / mx * 100)}%"></i>${DSH[dow(d)]}</div>`).join('')}</div></div>
    <h2>حسب القسم</h2><div class="list">${per}</div>`;
}
function vReview() {
  const td = today(), dn = doneOn(td), rem = dueToday(), r = db.reviews[td] || {};
  return header('مراجعة نهاية اليوم', longDate(td), true) +
    `<div class="grid2"><div class="stat hero"><span class="sub">أنجزت</span><b>${AR(dn.length)}</b></div><div class="stat"><span class="sub">لم تكتمل</span><b>${AR(rem.length)}</b></div></div>` +
    (rem.length ? `<h2>ما لم يكتمل: قرر لكل مهمة</h2><div class="list">${rem.map(t => `<div class="card"><div class="t" style="margin-bottom:10px">${esc(t.title)}</div><div class="row" style="margin-top:0"><button class="btn small" data-act="tomorrow" data-id="${t.id}">لبكرة</button><button class="btn small" data-act="defer" data-id="${t.id}">أجّلها</button><button class="btn small pri" data-act="toggle" data-id="${t.id}">تمت</button></div></div>`).join('')}</div>` : '<div class="empty" style="margin-top:14px"><b>لا شيء متبقٍ لليوم</b></div>') +
    `<label>ما الذي سار جيدًا اليوم؟</label><textarea id="rv-win">${esc(r.win || '')}</textarea><label>أهم شيء لبكرة</label><textarea id="rv-tom">${esc(r.tomorrow || '')}</textarea><div class="row"><button class="btn pri" data-act="savereview">حفظ المراجعة</button></div>` +
    (Object.keys(db.reviews).length > (db.reviews[td] ? 1 : 0) ? `<h2>مراجعات سابقة</h2>${Object.keys(db.reviews).filter(d => d !== td).sort().reverse().slice(0, 7).map(d => `<div class="dump"><div class="sub">${longDate(d)}</div><p>${esc(db.reviews[d].win || '')}</p><p class="sub">لبكرة: ${esc(db.reviews[d].tomorrow || '—')}</p></div>`).join('')}` : '');
}
function vMore() {
  const lat = db.tasks.filter(t => t.status === 'deferred').length;
  return header('المزيد') + `<div class="menu"><a href="#/later"><span>المهام المؤجلة</span><span class="sub">${AR(lat)}</span></a><a href="#/stats"><span>الإحصائيات</span><span class="sub">اليومية والأسبوعية</span></a><a href="#/review"><span>مراجعة نهاية اليوم</span></a>${Object.keys(AREAS).map(a => `<a href="#/area/${a}"><span>${AREAS[a]}</span><span class="sub">${AR(db.tasks.filter(t => t.area === a && open(t)).length)} مفتوحة</span></a>`).join('')}<a href="#/backup"><span>النسخ الاحتياطي</span><span class="sub">${meta.lastExport ? shortDate(meta.lastExport) : 'لم تؤخذ'}</span></a></div>`;
}
function vBackup() {
  const n = db.tasks.length;
  return header('النسخ الاحتياطي', 'بياناتك على جهازك فقط', true) +
    `<div class="card"><b>${AR(n)}</b> مهمة · <b>${AR(db.projects.length)}</b> مشروع · <b>${AR(db.dumps.length)}</b> فكرة<div class="sub" style="margin-top:6px">آخر نسخة احتياطية: ${meta.lastExport ? longDate(meta.lastExport) : 'لا يوجد'}<br>تثبيت التخزين: ${meta.persisted ? 'مفعّل' : 'غير مؤكد (أضف التطبيق للشاشة الرئيسية)'}</div></div>
    <div class="row"><button class="btn pri" data-act="export">تصدير نسخة (ملف)</button></div><div class="row" style="margin-top:10px"><button class="btn" data-act="copyexport">نسخ النص</button></div>
    <h2>استيراد نسخة</h2><div class="sub">الاستيراد يستبدل كل البيانات الحالية. تُحفظ نسخة منها تلقائيًا قبل الاستبدال.</div>
    <div class="row" style="margin-top:10px"><label class="btn" style="display:flex;align-items:center;justify-content:center;margin:0;color:var(--ink)">اختر ملف<input id="imp-file" type="file" accept=".json,application/json" hidden></label></div>
    <label>أو الصق النص هنا</label><textarea id="imp-text" placeholder="الصق محتوى النسخة…"></textarea><div class="row"><button class="btn danger" data-act="import">استيراد من النص</button></div><h2>منطقة الحذف</h2><div class="row" style="margin-top:0"><button class="btn danger" data-act="wipe">حذف كل البيانات من الجهاز</button></div>` + (storageOK ? '' : `<div class="banner" style="margin-top:12px">فشل الحفظ على الجهاز: ${esc(lastError)}</div>`);
}

/* ---------- sheet (add / edit) ---------- */
let draft = null;
function projOptions(area, sel) { return `<option value="">بدون مشروع</option>` + db.projects.filter(p => p.area === area).map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join(''); }
function openSheet(task) {
  draft = task; const isNew = !byId(task.id);
  $('#sheet-root').innerHTML = `<div class="sheet-bg" data-act="closesheet"><div class="sheet" role="dialog" aria-modal="true"><h3>${isNew ? 'مهمة جديدة' : 'تعديل المهمة'}</h3>
    <label>العنوان</label><input type="text" id="f-title" value="${esc(task.title)}" placeholder="ما المطلوب؟" maxlength="200">
    <label>الأولوية</label><div class="seg" id="f-pri">${Object.keys(PRI).map(k => `<button type="button" class="${k} ${task.priority === k ? 'on' : ''}" data-k="${k}">${PRI[k]}</button>`).join('')}</div>
    <label>تاريخ الاستحقاق</label><input type="date" id="f-due" value="${task.due || ''}">
    <label>الوقت (اختياري)</label><input type="time" id="f-time" value="${task.time || ''}">
    <label>الحالة</label><select id="f-status">${Object.keys(STAT).map(k => `<option value="${k}" ${task.status === k ? 'selected' : ''}>${STAT[k]}</option>`).join('')}</select>
    <label>القسم</label><select id="f-area">${Object.keys(AREAS).map(k => `<option value="${k}" ${task.area === k ? 'selected' : ''}>${AREAS[k]}</option>`).join('')}</select>
    <label>المشروع</label><select id="f-proj">${projOptions(task.area, task.project)}</select>
    <div class="row"><button class="btn pri" data-act="savetask">حفظ</button><button class="btn" data-act="closesheet">إلغاء</button></div>
    ${isNew ? '' : '<div class="row"><button class="btn danger" data-act="deltask">حذف المهمة</button></div>'}</div></div>`;
  setTimeout(() => { const i = $('#f-title'); if (i && isNew) i.focus(); }, 50);
}
function closeSheet() { $('#sheet-root').innerHTML = ''; draft = null; }
function newTask(over) { return Object.assign({ id: uid(), title: '', priority: 'normal', due: today(), status: 'todo', area: 'dera3', project: '', created: Date.now(), doneAt: '' }, over || {}); }
function setStatus(t, s) { t.status = s; t.doneAt = s === 'done' ? today() : ''; }

/* ---------- backup ---------- */
function exportJSON() { return JSON.stringify({ app: 'rotini', exported: new Date().toISOString(), data: db }, null, 1); }
function parseImport(text) {
  const o = JSON.parse(text); const d = o && o.app === 'rotini' ? o.data : o;
  if (!validate(d)) throw new Error('الملف ليس نسخة روتيني صحيحة');
  d.tasks.forEach(t => { if (!t.id || typeof t.title !== 'string') throw new Error('بيانات المهام تالفة'); });
  return d;
}
function doImport(text) {
  let d; try { d = parseImport(text); } catch (e) { toast('فشل الاستيراد: ' + e.message); return; }
  confirmSheet(`سيتم استبدال بياناتك الحالية (${AR(db.tasks.length)} مهمة) بنسخة فيها ${AR(d.tasks.length)} مهمة. تُحفظ نسخة من الحالية تلقائيًا قبل الاستبدال.`, 'استبدال', () => {
    db = d; db.updated = Date.now(); persist(true).then(() => { toast('تم الاستيراد: ' + AR(db.tasks.length) + ' مهمة'); location.hash = '#/'; render(); });
  });
}
function confirmSheet(msg, okLabel, fn) {
  confirmFn = fn;
  $('#sheet-root').innerHTML = `<div class="sheet-bg" data-act="closesheet"><div class="sheet" role="alertdialog" aria-modal="true"><h3>تأكيد</h3><p>${esc(msg)}</p><div class="row"><button class="btn danger" data-act="confirmok">${esc(okLabel)}</button><button class="btn" data-act="closesheet">إلغاء</button></div></div></div>`;
}
let confirmFn = null;
async function doExport() {
  const text = exportJSON(), name = `rotini-backup-${today()}.json`;
  const file = new File([text], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'نسخة روتيني' }); markExport(); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); markExport();
}
function markExport() { meta.lastExport = today(); saveMeta(); persist(false); toast('تم تجهيز النسخة الاحتياطية'); render(); }

/* ---------- actions ---------- */
let scrollKeep = 0;
const actions = {
  new(el) { const d = el.dataset; const base = {}; if (d.project) { const p = proj(d.project); base.project = d.project; base.area = p.area; } if (d.area) base.area = d.area; openSheet(newTask(base)); },
  edit(el) { const t = byId(el.dataset.id); if (t) openSheet(Object.assign({}, t)); },
  closesheet(el, e) { if (e.target === el || el.classList.contains('btn')) closeSheet(); },
  savetask() {
    const title = $('#f-title').value.trim(); if (!title) { toast('اكتب عنوان المهمة'); return; }
    const t = Object.assign({}, draft, { title, due: $('#f-due').value, time: $('#f-due').value ? $('#f-time').value : '', area: $('#f-area').value, project: $('#f-proj').value });
    t.priority = ($('#f-pri .on') || {}).dataset ? $('#f-pri .on').dataset.k : 'normal';
    const st = $('#f-status').value; t.status = draft.status; if (st !== draft.status) setStatus(t, st);
    const i = db.tasks.findIndex(x => x.id === t.id); if (i >= 0) db.tasks[i] = t; else db.tasks.push(t);
    save(); closeSheet(); render(); toast('تم الحفظ');
  },
  deltask() { const id = draft.id; confirmSheet('حذف هذه المهمة نهائيًا؟', 'حذف', () => { db.tasks = db.tasks.filter(t => t.id !== id); save(); closeSheet(); render(); toast('تم الحذف'); }); },
  confirmok() { const f = confirmFn; confirmFn = null; closeSheet(); if (f) f(); },
  toggle(el) { const t = byId(el.dataset.id); if (!t) return; setStatus(t, t.status === 'done' ? 'todo' : 'done'); save(); render(); },
  tomorrow(el) { const t = byId(el.dataset.id); t.due = addDays(today(), 1); t.status = 'todo'; save(); render(); toast('نُقلت لبكرة'); },
  defer(el) { const t = byId(el.dataset.id); setStatus(t, 'deferred'); save(); render(); toast('أُجّلت'); },
  back() { if (history.length > 1) history.back(); else location.hash = '#/'; },
  newproject() { openProjectSheet(); },
  renameproject(el) { openProjectSheet(proj(el.dataset.id)); },
  saveproject() {
    const name = $('#p-name').value.trim(); if (!name) { toast('اكتب اسم المشروع'); return; }
    if (draft && draft.pid) { const p = proj(draft.pid); p.name = name; p.area = $('#p-area').value; } else db.projects.push({ id: uid(), name, area: $('#p-area').value, created: Date.now() });
    save(); closeSheet(); render(); toast('تم الحفظ');
  },
  delproject(el) { const id = el.dataset.id; confirmSheet('حذف المشروع؟ مهامه تبقى موجودة بدون مشروع.', 'حذف المشروع', () => { db.tasks.forEach(t => { if (t.project === id) t.project = ''; }); db.projects = db.projects.filter(p => p.id !== id); save(); location.hash = '#/projects'; toast('حُذف المشروع'); }); },
  wipe() { confirmSheet('حذف كل المهام والمشاريع والأفكار من هذا الجهاز؟ خذ نسخة احتياطية قبل ذلك. تُحفظ نسخة تلقائية من الحالة الحالية.', 'حذف كل شيء', () => { db = empty(); db.updated = Date.now(); persist(true).then(() => { toast('تم حذف كل البيانات'); location.hash = '#/'; render(); }); }); },
  dumpadd() { const v = $('#dump-in').value.trim(); if (!v) return; db.dumps.push({ id: uid(), text: v, created: Date.now() }); save(); render(); toast('تم حفظ الفكرة'); },
  dumpdel(el) { const id = el.dataset.id; confirmSheet('حذف هذه الفكرة؟', 'حذف', () => { db.dumps = db.dumps.filter(d => d.id !== id); save(); render(); }); },
  dump2task(el) { const d = db.dumps.find(x => x.id === el.dataset.id); if (!d) return; db.dumps = db.dumps.filter(x => x.id !== d.id); openSheet(newTask({ title: d.text.slice(0, 200) })); save(); },
  savereview() { db.reviews[today()] = { win: $('#rv-win').value.trim(), tomorrow: $('#rv-tom').value.trim(), at: Date.now() }; save(); toast('تم حفظ المراجعة'); },
  export: doExport,
  copyexport() { const t = exportJSON(); (navigator.clipboard ? navigator.clipboard.writeText(t).then(() => { markExport(); toast('تم نسخ النسخة الاحتياطية'); }) : Promise.reject()).catch(() => { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); markExport(); } catch (e) { toast('تعذّر النسخ'); } ta.remove(); }); },
  import() { const v = $('#imp-text').value.trim(); if (!v) { toast('الصق النص أولاً'); return; } doImport(v); },
};
function openProjectSheet(p) {
  draft = p ? { pid: p.id } : { pid: '' };
  $('#sheet-root').innerHTML = `<div class="sheet-bg" data-act="closesheet"><div class="sheet" role="dialog" aria-modal="true"><h3>${p ? 'تعديل المشروع' : 'مشروع جديد'}</h3><label>الاسم</label><input type="text" id="p-name" value="${p ? esc(p.name) : ''}" maxlength="120"><label>القسم</label><select id="p-area">${Object.keys(AREAS).map(k => `<option value="${k}" ${p && p.area === k ? 'selected' : ''}>${AREAS[k]}</option>`).join('')}</select><div class="row"><button class="btn pri" data-act="saveproject">حفظ</button><button class="btn" data-act="closesheet">إلغاء</button></div></div></div>`;
  setTimeout(() => $('#p-name').focus(), 50);
}
document.addEventListener('click', e => {
  const seg = e.target.closest('#f-pri button'); if (seg) { document.querySelectorAll('#f-pri button').forEach(b => b.classList.remove('on')); seg.classList.add('on'); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.dataset.act === 'closesheet' && e.target.closest('.sheet') && !e.target.classList.contains('btn')) return;
  const f = actions[el.dataset.act]; if (f) f(el, e);
});
document.addEventListener('change', e => {
  if (e.target.id === 'f-area') { $('#f-proj').innerHTML = projOptions(e.target.value, ''); }
  if (e.target.id === 'imp-file' && e.target.files[0]) { const r = new FileReader(); r.onload = () => doImport(String(r.result)); r.onerror = () => toast('تعذّرت قراءة الملف'); r.readAsText(e.target.files[0]); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'f-title') actions.savetask(); if (e.key === 'Escape') closeSheet(); });
window.addEventListener('pagehide', () => { try { lsSet('rotini.mirror.data', db); } catch (e) {} });

/* ---------- router ---------- */
const TABS = [['#/', 'الرئيسية', '◉'], ['#/today', 'اليوم', '✓'], ['#/projects', 'المشاريع', '▦'], ['#/dump', 'الأفكار', '✎'], ['#/more', 'المزيد', '≡']];
function render() {
  const h = location.hash || '#/', [, route, arg] = h.split('/');
  const views = { '': vHome, today: vToday, projects: vProjects, dump: vDump, more: vMore, later: vLater, stats: vStats, review: vReview, backup: vBackup, area: () => vArea(arg), project: () => vProject(arg) };
  const sy = window.scrollY, keep = $('#dump-in') && $('#dump-in').value;
  $('#app').innerHTML = (views[route || ''] || vHome)();
  const tab = ['', 'today', 'projects', 'dump'].includes(route || '') ? '#/' + (route || '') : (route === 'area' || route === 'project') ? '#/projects' : '#/more';
  $('#tabs').innerHTML = TABS.map(t => `<a href="${t[0]}" class="${t[0] === tab ? 'on' : ''}"><span>${t[2]}</span>${t[1]}</a>`).join('');
  if (keep && $('#dump-in')) $('#dump-in').value = keep;
  window.scrollTo(0, location.hash === window._lastHash ? sy : 0); window._lastHash = location.hash;
}
window.addEventListener('hashchange', () => { render(); });
init().then(() => { render(); if (toastLater) toast(toastLater); });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
