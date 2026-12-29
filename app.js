/* Briefpost – private Briefpost fotografieren, ablegen und als To-do-Liste abarbeiten.
   Alle Daten bleiben auf dem Gerät (IndexedDB). Kein Server, kein Konto. */
'use strict';

var DEFAULT_CATS = ['Rechnung', 'Steuern', 'Versicherung / Krankenkasse', 'Bank / Finanzen', 'Behörde / Gemeinde', 'Betreibungsamt', 'Inkassobüro', 'Gesundheit / Arzt',
  'Wohnung / Vermieter', 'Fahrzeug', 'Verträge / Abos', 'Arbeit', 'Persönlich', 'Werbung', 'Sonstiges'];
var IMG_MAX = 1800, IMG_Q = 0.72, THUMB_MAX = 220, THUMB_Q = 0.6, PDF_MAX = 15 * 1024 * 1024;

var S = {
  letters: [], settings: {}, cats: DEFAULT_CATS.slice(),
  edit: null, fImgs: [], fRemoved: [], fMode: 'todo', quick: false
};

// ---------------------------------------------------------------- Helfer
function $(s, r) { return (r || document).querySelector(s); }
function $all(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function todayISO() { return isoOf(new Date()); }
function addDays(iso, n) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d); }
function nowISO() { return new Date().toISOString(); }
function fmtDate(iso) { if (!iso) return ''; var p = iso.slice(0, 10).split('-'); return p[2] + '.' + p[1] + '.' + p[0]; }
function fmtDateTime(iso) { var d = new Date(iso); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function daysUntil(iso) { return Math.round((new Date(iso + 'T12:00:00') - new Date(todayISO() + 'T12:00:00')) / 86400000); }
function titleOf(l) { return l.title || l.sender || 'Brief vom ' + fmtDate(l.received); }
function isOpen(l) { return l.todo && !l.done; }

function toast(msg, ms, action) {
  var t = $('#toast'); t.innerHTML = esc(msg); t.hidden = false;
  if (action) {
    var b = document.createElement('button'); b.textContent = action.label;
    b.onclick = function () { t.hidden = true; action.fn(); };
    t.appendChild(b);
  }
  clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, ms || 2500);
}
function modal(html, buttons) {
  return new Promise(function (resolve) {
    var box = $('#modalBox'); box.innerHTML = html;
    (buttons || [{ label: 'OK', value: true, cls: 'primary' }]).forEach(function (b) {
      var el = document.createElement('button');
      el.className = 'btn ' + (b.cls || ''); el.textContent = b.label;
      el.onclick = function () {
        if (b.onClick) { b.onClick(function (v) { $('#modal').hidden = true; resolve(v); }); return; }
        $('#modal').hidden = true; resolve(b.value);
      };
      box.appendChild(el);
    });
    $('#modal').hidden = false;
  });
}
function closeModal() { $('#modal').hidden = true; }
function confirmBox(text, yes, danger) {
  return modal('<p>' + esc(text) + '</p>', [{ label: yes || 'OK', value: true, cls: danger ? 'danger' : 'primary' }, { label: 'Abbrechen', value: false }]);
}
function busy(text) { return modal('<p>' + esc(text) + '</p>', []); }
function errBox(e) { closeModal(); modal('<p><b>Fehler</b></p><p>' + esc(e && e.message ? e.message : e) + '</p>'); }

// ---------------------------------------------------------------- Datenbank
var db;
function openDB() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open('briefpost', 1);
    r.onupgradeneeded = function () {
      var d = r.result;
      d.createObjectStore('letters', { keyPath: 'id' });
      d.createObjectStore('images', { keyPath: 'id' });
      d.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
}
function p(req) { return new Promise(function (res, rej) { req.onsuccess = function () { res(req.result); }; req.onerror = function () { rej(req.error); }; }); }
function os(name) { return db.transaction(name, 'readonly').objectStore(name); }
var DB = {
  get: function (s, k) { return p(os(s).get(k)); },
  all: function (s) { return p(os(s).getAll()); },
  write: function (stores, fn) {
    return new Promise(function (res, rej) {
      var t = db.transaction(stores, 'readwrite');
      fn(function (s) { return t.objectStore(s); });
      t.oncomplete = function () { res(); };
      t.onerror = function () { rej(t.error); };
      t.onabort = function () { rej(t.error || new Error('Speichern abgebrochen (Speicher voll?)')); };
    });
  }
};
async function getMeta(k) { var r = await DB.get('meta', k); return r ? r.value : null; }
function setMeta(k, v) { return DB.write(['meta'], function (o) { o('meta').put({ key: k, value: v }); }); }

async function load() {
  S.letters = await DB.all('letters');
  S.settings = (await getMeta('settings')) || {};
  S.cats = (S.settings.cats && S.settings.cats.length) ? S.settings.cats : DEFAULT_CATS.slice();
  // Neu hinzugekommene Standard-Kategorien einmalig auch in eine eigene Liste einfügen (nach «Behörde / Gemeinde»)
  if (S.settings.cats && (S.settings.catsVer || 1) < 2) {
    ['Inkassobüro', 'Betreibungsamt'].forEach(function (c) {
      if (S.cats.indexOf(c) >= 0) return;
      var i = S.cats.indexOf('Behörde / Gemeinde');
      S.cats.splice(i >= 0 ? i + 1 : Math.max(0, S.cats.length - 1), 0, c);
    });
    S.settings.cats = S.cats; S.settings.catsVer = 2; await setMeta('settings', S.settings);
  }
}

// ---------------------------------------------------------------- Bilder & PDFs
function loadImage(file) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () { res(img); setTimeout(function () { URL.revokeObjectURL(url); }, 1000); };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('Das Bild konnte nicht gelesen werden. Bitte als Foto/JPG wählen.')); };
    img.src = url;
  });
}
function scaled(img, max, q) {
  var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, s = Math.min(1, max / Math.max(w, h));
  w = Math.round(w * s); h = Math.round(h * s);
  var c = document.createElement('canvas'); c.width = w; c.height = h;
  var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', q);
}
function isPdfFile(f) { return f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''); }
function isPdfData(d) { return typeof d === 'string' && d.indexOf('data:application/pdf') === 0; }
function readAs(file, how) {
  return new Promise(function (res, rej) {
    var r = new FileReader();
    r.onload = function () { res(r.result); };
    r.onerror = function () { rej(new Error('Die Datei konnte nicht gelesen werden.')); };
    if (how === 'url') r.readAsDataURL(file); else if (how === 'text') r.readAsText(file); else r.readAsArrayBuffer(file);
  });
}
function dataToBytes(d) {
  var b = atob(d.slice(d.indexOf(',') + 1)), u = new Uint8Array(b.length);
  for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise(function (res, rej) {
    var s = document.createElement('script'); s.src = src;
    s.onload = function () { res(window[globalName]); };
    s.onerror = function () { rej(new Error('Bibliothek konnte nicht geladen werden.')); };
    document.head.appendChild(s);
  });
}
function loadPdfLib() { return loadScript('vendor/pdf-lib.min.js', 'PDFLib'); }
function loadJsPDF() { return loadScript('vendor/jspdf.umd.min.js', 'jspdf').then(function (m) { return m.jsPDF; }); }
async function pdfPages(bytes) {
  try {
    var L = await loadPdfLib(), d = await L.PDFDocument.load(bytes, { ignoreEncryption: true });
    return d.isEncrypted ? null : d.getPageCount();
  } catch (e) { return null; }
}
function pdfThumb(name, pages) {
  var w = 160, h = 220, c = document.createElement('canvas'); c.width = w; c.height = h;
  var x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.strokeStyle = '#999'; x.lineWidth = 2; x.strokeRect(1, 1, w - 2, h - 2);
  x.fillStyle = '#c0392b'; x.fillRect(0, 30, w, 50);
  x.fillStyle = '#fff'; x.font = 'bold 34px sans-serif'; x.textAlign = 'center'; x.fillText('PDF', w / 2, 68);
  x.fillStyle = '#333'; x.font = '15px sans-serif';
  var n = String(name || '').replace(/\.pdf$/i, ''), lines = [];
  while (n && lines.length < 3) { lines.push(n.slice(0, 16)); n = n.slice(16); }
  lines.forEach(function (l, i) { x.fillText(l, w / 2, 112 + i * 20); });
  if (pages) { x.fillStyle = '#777'; x.fillText(pages + (pages === 1 ? ' Seite' : ' Seiten'), w / 2, 196); }
  return c.toDataURL('image/jpeg', 0.7);
}
async function addFiles(files) {
  for (var i = 0; i < files.length; i++) {
    var f = files[i];
    if (isPdfFile(f)) {
      if (f.size > PDF_MAX) throw new Error('Das PDF «' + f.name + '» ist grösser als 15 MB.');
      var bytes = new Uint8Array(await readAs(f, 'buf'));
      if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== '%PDF') throw new Error('«' + f.name + '» ist kein gültiges PDF.');
      var pages = await pdfPages(bytes), data = await readAs(f, 'url');
      data = 'data:application/pdf;base64,' + data.slice(data.indexOf(',') + 1);
      S.fImgs.push({ id: uid(), data: data, thumb: pdfThumb(f.name, pages), isNew: true });
      if (!$('#fTitle').value && !$('#fSender').value) $('#fTitle').value = f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
    } else {
      var img = await loadImage(f);
      var doc = window.Scan ? await Scan.edit(img) : img; // Zuschneiden & Scan-Filter
      if (!doc) continue;
      S.fImgs.push({ id: uid(), data: scaled(doc, IMG_MAX, IMG_Q), thumb: scaled(doc, THUMB_MAX, THUMB_Q), isNew: true });
    }
  }
  renderFormImgs();
}
async function viewImage(im) {
  var data = im.data;
  if (!data) { var r = await DB.get('images', im.id); data = r && r.data; }
  if (!data) return;
  if (isPdfData(data)) { await deliverFile(new Blob([dataToBytes(data)], { type: 'application/pdf' }), 'Brief.pdf', 'PDF'); return; }
  $('#viewerImg').src = data; $('#viewer').hidden = false;
}

// ---------------------------------------------------------------- Listen
function dueInfo(l) {
  if (!l.due) return { txt: '', late: false };
  var d = daysUntil(l.due);
  if (d < 0) return { txt: 'Frist ' + fmtDate(l.due) + ' – ' + (-d) + (d === -1 ? ' Tag' : ' Tage') + ' überfällig', late: true };
  if (d === 0) return { txt: 'Frist heute', late: true };
  if (d === 1) return { txt: 'Frist morgen', late: false };
  return { txt: 'Frist ' + fmtDate(l.due) + ' (in ' + d + ' Tagen)', late: false };
}
function itemHtml(l, withCheck) {
  var th = l.thumb ? '<img class="th" src="' + l.thumb + '" alt="">' : '<div class="th">✉</div>';
  var di = dueInfo(l), sub = [];
  if (isOpen(l) && di.txt) sub.push(di.txt);
  else if (l.done) sub.push('erledigt ' + fmtDate((l.doneAt || '').slice(0, 10)));
  else if (!l.todo) sub.push('abgelegt');
  sub.push('erhalten ' + fmtDate(l.received));
  var ck = withCheck && l.todo ? '<button class="ck" data-ck="' + l.id + '" aria-label="' + (l.done ? 'Wieder öffnen' : 'Erledigt') + '">' + (l.done ? '✓' : '') + '</button>' : '';
  return '<li data-id="' + l.id + '" class="' + (l.done ? 'done' : '') + '">' + ck + th +
    '<div class="mid"><div class="t">' + esc(titleOf(l)) + '</div>' +
    (l.task && isOpen(l) ? '<div class="task">→ ' + esc(l.task) + '</div>' : '') +
    '<div class="s' + (isOpen(l) && di.late ? ' late' : '') + '"><span class="tag">' + esc(l.cat || '–') + '</span>' +
    esc(sub.join(' · ')) + (l.title && l.sender ? ' · ' + esc(l.sender) : '') + '</div></div></li>';
}
function renderOpen() {
  var open = S.letters.filter(isOpen), today = todayISO(), wk = addDays(today, 7);
  var groups = [
    { key: 'late', title: 'Überfällig / heute', cls: 'late', items: open.filter(function (l) { return l.due && l.due <= today; }) },
    { key: 'week', title: 'Nächste 7 Tage', items: open.filter(function (l) { return l.due && l.due > today && l.due <= wk; }) },
    { key: 'later', title: 'Später', items: open.filter(function (l) { return l.due && l.due > wk; }) },
    { key: 'none', title: 'Ohne Frist', items: open.filter(function (l) { return !l.due; }) }
  ];
  groups.forEach(function (g) {
    g.items.sort(function (a, b) { return g.key === 'none' ? (a.received < b.received ? -1 : 1) : (a.due < b.due ? -1 : a.due > b.due ? 1 : 0); });
  });
  $('#openGroups').innerHTML = groups.filter(function (g) { return g.items.length; }).map(function (g) {
    return '<div class="grp ' + (g.cls || '') + '">' + g.title + ' (' + g.items.length + ')</div><ul class="list">' + g.items.map(function (l) { return itemHtml(l, true); }).join('') + '</ul>';
  }).join('');
  $('#openEmpty').hidden = open.length > 0;
  var c = $('#openCount'); c.hidden = !open.length; c.textContent = open.length;
  try { if (navigator.setAppBadge) { if (open.length) navigator.setAppBadge(open.length).catch(function () {}); else navigator.clearAppBadge().catch(function () {}); } } catch (e) { /* nicht unterstützt */ }
}
function renderAll() {
  var q = $('#search').value.trim().toLowerCase(), cat = $('#fltCat').value, st = $('#fltState').value;
  var list = S.letters.filter(function (l) {
    if (cat && l.cat !== cat) return false;
    if (st === 'open' && !isOpen(l)) return false;
    if (st === 'done' && !l.done) return false;
    if (st === 'file' && l.todo) return false;
    if (q && [l.sender, l.title, l.task, l.note, l.cat, fmtDate(l.received)].join(' ').toLowerCase().indexOf(q) < 0) return false;
    return true;
  });
  list.sort(function (a, b) { return a.received < b.received ? 1 : a.received > b.received ? -1 : (a.created < b.created ? 1 : -1); });
  $('#allList').innerHTML = list.map(function (l) { return itemHtml(l, true); }).join('');
  $('#allCount').textContent = list.length + (list.length === 1 ? ' Brief' : ' Briefe') + (list.length !== S.letters.length ? ' von ' + S.letters.length : '');
}
function fillCatFilter() {
  var used = {}; S.letters.forEach(function (l) { if (l.cat) used[l.cat] = 1; });
  var all = S.cats.slice(); Object.keys(used).forEach(function (c) { if (all.indexOf(c) < 0) all.push(c); });
  var v = $('#fltCat').value;
  $('#fltCat').innerHTML = '<option value="">Alle Kategorien</option>' + all.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('#fltCat').value = v;
}
async function renderBackupBanner() {
  var el = $('#backupBanner'), st = await backupStatus();
  if (st.due) {
    el.innerHTML = '⚠️ ' + esc(bkText(st)) + ' Die Daten sind nur auf diesem iPhone gespeichert.<button class="btn" id="bannerBackup">Jetzt Backup erstellen</button>';
    el.hidden = false;
    $('#bannerBackup').onclick = makeBackup;
  } else el.hidden = true;
}

// ---------------------------------------------------------------- Backup-Erinnerung
function bkCfg() {
  var s = S.settings || {};
  return { days: s.bkDays || 7, count: s.bkCount === undefined ? 10 : s.bkCount };
}
async function backupStatus() {
  var last = await getMeta('lastBackup'), lastChange = await getMeta('lastChange');
  var n = 0;
  (await DB.all('letters')).forEach(function (x) {
    var t = [x.modified, x.created, x.doneAt].filter(Boolean).sort().pop();
    if (!last || (t && t > last)) n++;
  });
  var days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 864e5) : null;
  var c = bkCfg();
  var changed = (!!lastChange || n > 0) && (!last || (lastChange && lastChange > last) || n > 0);
  var due = changed && (days === null || days >= c.days || (c.count > 0 && n >= c.count));
  return { last: last, days: days, n: n, due: due };
}
function bkText(st) {
  var n = st.n + (st.n === 1 ? ' Eintrag' : ' Einträge');
  if (!st.last) return 'Noch kein Backup erstellt' + (st.n ? ' (' + n + ').' : '.');
  return 'Letztes Backup vor ' + st.days + (st.days === 1 ? ' Tag' : ' Tagen') + (st.n ? ', seither ' + n + ' neu oder geändert.' : '.');
}
function sheetOpen() { return !!document.querySelector('.sheet:not([hidden])') || !$('#modal').hidden; }
// Fragt beim Öffnen der App (höchstens einmal pro Tag) nach einem Backup, wenn eines fällig ist.
async function maybeBackupPrompt(force, intro) {
  try {
    var st = await backupStatus();
    if (!force && (!st.due || sheetOpen() || (await getMeta('backupSnooze')) === todayISO())) return;
    if (force && sheetOpen()) return;
    var go = await modal('<p><b>💾 ' + esc(intro || 'Backup fällig') + '</b></p><p>' + esc(bkText(st)) +
      ' Deine Daten sind nur auf diesem iPhone gespeichert.</p><p class="small muted">Tippe auf «Jetzt sichern», dann «Teilen / Sichern» → «In Dateien sichern» → Proton Drive.</p>',
      [{ label: 'Jetzt sichern', value: true, cls: 'primary' }, { label: 'Später', value: false }]);
    if (go) await makeBackup();
    else await setMeta('backupSnooze', todayISO());
  } catch (e) { /* Erinnerung darf die App nie blockieren */ }
}
async function renderBackupInfo() {
  var st = await backupStatus(), c = bkCfg();
  $('#backupInfo').textContent = (st.last ? 'Letztes Backup: ' + fmtDateTime(st.last) + '.' : 'Noch kein Backup erstellt.') +
    (st.n ? ' Seither ' + st.n + (st.n === 1 ? ' Eintrag' : ' Einträge') + ' neu oder geändert.' : '');
  $('#sBkDays').value = String(c.days); $('#sBkCount').value = String(c.count);
}
async function refresh() {
  S.letters = await DB.all('letters');
  renderOpen(); fillCatFilter();
  if (!$('#v-all').hidden) renderAll();
  renderBackupBanner();
}
function show(view) {
  $all('.view').forEach(function (v) { v.hidden = v.id !== view; });
  $all('.tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === view); });
  if (view === 'v-all') renderAll();
  if (view === 'v-settings') renderSettings();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- Erledigt
async function setDone(id, done, silent) {
  var l = await DB.get('letters', id); if (!l) return;
  l.done = done; l.doneAt = done ? nowISO() : null; l.modified = nowISO();
  await DB.write(['letters'], function (o) { o('letters').put(l); });
  await refresh();
  if (!silent) {
    if (done) toast('Erledigt: ' + titleOf(l), 5000, { label: 'Rückgängig', fn: function () { setDone(id, false, true).catch(errBox); } });
    else toast('Wieder offen: ' + titleOf(l));
  }
}

// ---------------------------------------------------------------- Formular
function setMode(m) {
  S.fMode = m;
  $all('#fMode button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === m); });
  $('#fTodoWrap').hidden = m !== 'todo';
}
function fillCats(sel) {
  var list = S.cats.slice(); if (sel && list.indexOf(sel) < 0) list.push(sel);
  $('#fCat').innerHTML = list.map(function (c) { return '<option' + (c === sel ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');
}
function fillSenders() {
  var seen = {}, opts = [];
  S.letters.slice().sort(function (a, b) { return a.created < b.created ? 1 : -1; }).forEach(function (l) {
    if (l.sender && !seen[l.sender]) { seen[l.sender] = 1; opts.push(l.sender); }
  });
  $('#senders').innerHTML = opts.slice(0, 300).map(function (t) { return '<option value="' + esc(t) + '">'; }).join('');
}
function renderFormImgs() {
  var h = S.fImgs.map(function (im, i) {
    return '<div class="im"><img src="' + im.thumb + '" data-i="' + i + '" alt="Seite ' + (i + 1) + '"><button class="x" data-i="' + i + '" aria-label="Entfernen">✕</button></div>';
  }).join('');
  $('#fImgs').innerHTML = h || '<div class="nobel">Noch kein Foto – mit «📷 Seite» jede Seite des Briefs fotografieren.</div>';
}
function openForm(l) {
  S.edit = l || null; S.fImgs = []; S.fRemoved = [];
  $('#fHead').textContent = l ? 'Brief' : 'Neuer Brief';
  $('#fSender').value = l ? l.sender || '' : '';
  $('#fTitle').value = l ? l.title || '' : '';
  fillCats(l ? l.cat : (S.settings.lastCat || S.cats[0]));
  $('#fRecv').value = l ? l.received : todayISO();
  setMode(l && !l.todo ? 'file' : 'todo');
  $('#fTask').value = l ? l.task || '' : '';
  $('#fDue').value = l ? l.due || '' : '';
  $('#fNote').value = l ? l.note || '' : '';
  if (l) S.fImgs = (l.images || []).map(function (id, i) { return { id: id, thumb: (l.thumbs || [])[i], isNew: false }; });
  $('#fMeta').textContent = l ? 'Erfasst ' + fmtDateTime(l.created) + (l.modified ? ' · geändert ' + fmtDateTime(l.modified) : '') + (l.done ? ' · erledigt ' + fmtDateTime(l.doneAt) : '') : '';
  $('#fDone').hidden = !(l && isOpen(l));
  $('#fReopen').hidden = !(l && l.done);
  $('#fShare').hidden = !(l && (l.images || []).length);
  $('#fDelete').hidden = !l;
  fillSenders(); renderFormImgs();
  $('#sheet').hidden = false; $('#sheet .sheet-body').scrollTop = 0;
}
function closeForm() { $('#sheet').hidden = true; S.edit = null; S.fImgs = []; }

async function saveForm(after) {
  var sender = $('#fSender').value.trim(), title = $('#fTitle').value.trim(), recv = $('#fRecv').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(recv)) { toast('Bitte das Datum «Erhalten am» wählen'); return; }
  if (!sender && !title && !S.fImgs.length) { toast('Bitte mindestens ein Foto, einen Absender oder einen Betreff erfassen'); return; }
  var now = nowISO(), old = S.edit, l = old ? JSON.parse(JSON.stringify(old)) : { id: uid(), created: now, done: false, doneAt: null };
  l.sender = sender; l.title = title; l.cat = $('#fCat').value; l.received = recv;
  l.todo = S.fMode === 'todo';
  l.task = l.todo ? $('#fTask').value.trim() : '';
  l.due = l.todo ? $('#fDue').value : '';
  l.note = $('#fNote').value.trim();
  if (!l.todo) { l.done = false; l.doneAt = null; }
  if (after === 'done') { l.done = true; l.doneAt = now; }
  if (after === 'reopen') { l.done = false; l.doneAt = null; }
  if (old) l.modified = now;
  var newImgs = S.fImgs.filter(function (i) { return i.isNew; });
  l.images = S.fImgs.map(function (i) { return i.id; });
  l.thumbs = S.fImgs.map(function (i) { return i.thumb; });
  l.thumb = l.thumbs[0] || null;
  var removed = S.fRemoved.slice();
  await DB.write(['letters', 'images', 'meta'], function (o) {
    newImgs.forEach(function (i) { o('images').put({ id: i.id, letterId: l.id, data: i.data }); });
    removed.forEach(function (id) { o('images').delete(id); });
    o('letters').put(l);
    o('meta').put({ key: 'lastChange', value: now });
  });
  if (S.settings.lastCat !== l.cat) { S.settings.lastCat = l.cat; await setMeta('settings', S.settings); }
  closeForm(); await refresh();
  if (after === 'done') toast('Erledigt: ' + titleOf(l), 5000, { label: 'Rückgängig', fn: function () { setDone(l.id, false, true).catch(errBox); } });
  else toast(old ? 'Gespeichert' : (l.todo ? 'Brief erfasst – steht auf der Liste' : 'Brief abgelegt'));
}
async function deleteLetter() {
  var l = S.edit; if (!l) return;
  if (!(await confirmBox('«' + titleOf(l) + '» mit allen Fotos endgültig löschen? Das kann nicht rückgängig gemacht werden (ausser über ein älteres Backup).', 'Endgültig löschen', true))) return;
  await DB.write(['letters', 'images'], function (o) {
    (l.images || []).forEach(function (id) { o('images').delete(id); });
    o('letters').delete(l.id);
  });
  closeForm(); await refresh(); toast('Gelöscht');
}

// ---------------------------------------------------------------- Teilen als PDF
function pdfSafe(s) {
  return String(s == null ? '' : s).replace(/[→]/g, '->').replace(/[«»]/g, '"').replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€–—…•]/g, '?');
}
async function shareLetter() {
  var l = S.edit; if (!l) return;
  busy('PDF wird erstellt …');
  try {
    var jsPDF = await loadJsPDF(), doc = null, recs = [];
    for (var i = 0; i < (l.images || []).length; i++) { var r = await DB.get('images', l.images[i]); if (r) recs.push(r); }
    var pdfs = recs.filter(function (r) { return isPdfData(r.data); }), imgs = recs.filter(function (r) { return !isPdfData(r.data); });
    var out;
    if (imgs.length) {
      doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
      imgs.forEach(function (r, k) {
        if (k) doc.addPage();
        var pr = doc.getImageProperties(r.data), aw = 200, ah = 287, s = Math.min(aw / pr.width, ah / pr.height), w = pr.width * s, h = pr.height * s;
        doc.addImage(r.data, 'JPEG', 5 + (aw - w) / 2, 5 + (ah - h) / 2, w, h, 'i' + k, 'NONE');
      });
    }
    if (pdfs.length) {
      var L = await loadPdfLib(), merged = doc ? await L.PDFDocument.load(doc.output('arraybuffer')) : await L.PDFDocument.create();
      for (var q = 0; q < pdfs.length; q++) {
        var src = await L.PDFDocument.load(dataToBytes(pdfs[q].data), { ignoreEncryption: true });
        (await merged.copyPages(src, src.getPageIndices())).forEach(function (pg) { merged.addPage(pg); });
      }
      out = new Blob([await merged.save()], { type: 'application/pdf' });
    } else out = doc.output('blob');
    closeModal();
    var name = (l.received + '_' + (l.sender || '') + '_' + (l.title || '')).replace(/[^\wäöüÄÖÜéèà-]+/g, '_').replace(/_+$/, '') + '.pdf';
    await deliverFile(out, name, 'PDF');
  } catch (e) { errBox(e); }
}

// ---------------------------------------------------------------- Teilen/Sichern
async function deliverFile(blob, name, label) {
  var file = null;
  try { file = new File([blob], name, { type: blob.type }); } catch (e) { /* alte Browser */ }
  var canShare = file && navigator.canShare && navigator.canShare({ files: [file] });
  var url = URL.createObjectURL(blob);
  var size = blob.size > 1048576 ? (blob.size / 1048576).toFixed(1) + ' MB' : Math.ceil(blob.size / 1024) + ' KB';
  await modal('<p><b>' + esc(label) + ' ist bereit</b><br><span class="small muted">' + esc(name) + ' · ' + size + '</span></p>', [
    canShare ? { label: 'Teilen / Sichern …', cls: 'primary', onClick: function (done) {
      navigator.share({ files: [file] }).then(function () { done(true); }).catch(function (err) { if (err && err.name !== 'AbortError') toast('Teilen fehlgeschlagen: ' + err.message); });
    } } : { label: 'Öffnen / Herunterladen', cls: 'primary', onClick: function () {
      var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    } },
    { label: 'Schliessen', value: true }
  ]);
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
}

// ---------------------------------------------------------------- Einstellungen & Backup
function renderSettings() {
  $('#sCats').value = S.cats.join('\n');
  renderBackupInfo();
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(function (e) {
    $('#storageInfo').textContent = S.letters.length + ' Briefe · belegt ca. ' + (e.usage / 1048576).toFixed(1) + ' MB';
  });
}
async function makeBackup() {
  busy('Backup wird erstellt …');
  try {
    var letters = await DB.all('letters');
    // ZIP: daten.json (alle Angaben) + briefe/JAHR/… als echte JPG- und PDF-Dateien
    var byImg = {};
    letters.forEach(function (l) { (l.images || []).forEach(function (id, k) { byImg[id] = { l: l, k: k + 1 }; }); });
    var z = Zip.writer(), list = [];
    var ids = await p(os('images').getAllKeys());
    for (var i = 0; i < ids.length; i++) {
      var im = await DB.get('images', ids[i]);
      if (!im || !im.data) continue;
      var x = Zip.extOf(im.data), ref = byImg[im.id], path;
      if (ref) {
        var r = ref.l.received || '';
        path = 'briefe/' + (r.slice(0, 4) || 'ohne-datum') + '/' + ([r, Zip.safe(ref.l.sender, 30), Zip.safe(ref.l.title, 40)].filter(Boolean).join('_') || 'Brief') + '_' + ref.k + '.' + x.ext;
      } else path = 'briefe/ohne-brief/' + im.id + '.' + x.ext;
      path = z.add(path, dataToBytes(im.data), ref && ref.l.received ? new Date(ref.l.received + 'T12:00:00') : null);
      var meta = {};
      for (var key in im) if (key !== 'data') meta[key] = im[key];
      meta.file = path; meta.type = x.type;
      list.push(meta);
    }
    var data = { app: 'briefpost', version: 2, format: 'zip', exportedAt: nowISO(), settings: S.settings || {}, letters: letters, images: list };
    z.add('daten.json', JSON.stringify(data));
    z.add('LIESMICH.txt', 'Briefpost-Backup vom ' + fmtDateTime(data.exportedAt) + '\r\n\r\n' +
      'daten.json  – alle Briefe mit Absender, Betreff, To-do, Frist, Status und die Einstellungen\r\n' +
      'briefe/     – alle Fotos und PDFs, nach Jahr geordnet (Datum_Absender_Betreff_Seite)\r\n\r\n' +
      'Zum Wiederherstellen: Briefpost → Einstellungen → Backup einlesen → diese ZIP-Datei wählen.\r\n');
    var blob = z.finish('application/zip');
    await setMeta('lastBackup', nowISO());
    closeModal();
    await deliverFile(blob, 'briefpost-backup-' + todayISO() + '.zip', 'Backup (' + letters.length + ' Briefe, ' + list.length + ' Dateien)');
    renderBackupBanner(); if (!$('#v-settings').hidden) renderSettings();
  } catch (e) { errBox(e); }
}
// Bilder aus dem ZIP einzeln in die Datenbank schreiben (nie alles auf einmal im Speicher)
async function importZipImages(zip, prefix, metas) {
  var missing = 0;
  for (var i = 0; i < metas.length; i++) {
    var m = metas[i], en = zip.get(prefix + m.file);
    if (!en) { missing++; continue; }
    var rec = {};
    for (var k in m) if (k !== 'file' && k !== 'type') rec[k] = m[k];
    rec.data = await Zip.blobToDataURL(await en.blob(m.type));
    await DB.write(['images'], function (o) { o('images').put(rec); });
  }
  return missing;
}
async function importBackup(file) {
  try {
    var zip = await Zip.read(file), data, prefix = '';
    if (zip) {
      var dj = zip.find('daten.json');
      if (!dj) throw new Error('In der ZIP-Datei fehlt «daten.json». Ist das ein Briefpost-Backup?');
      prefix = dj.name.slice(0, dj.name.length - 'daten.json'.length);
      data = JSON.parse(await dj.text());
    } else {
      try { data = JSON.parse(await readAs(file, 'text')); } catch (_) { throw new Error('Diese Datei ist kein Backup (weder ZIP- noch JSON-Backup).'); }
    }
    if (data.app !== 'briefpost') throw new Error('Das ist keine Briefpost-Backupdatei.');
    if (!(await confirmBox('Backup vom ' + fmtDateTime(data.exportedAt) + ' einlesen? ' + data.letters.length + ' Briefe. Briefe mit gleicher ID werden durch die Version aus dem Backup ersetzt, alles andere bleibt.', 'Einlesen'))) return;
    busy('Backup wird eingelesen … Bei vielen Briefen kann das eine Weile dauern.');
    var missing = zip ? await importZipImages(zip, prefix, data.images) : 0;
    await DB.write(['letters', 'images', 'meta'], function (o) {
      if (!zip) data.images.forEach(function (x) { o('images').put(x); });
      data.letters.forEach(function (x) { o('letters').put(x); });
      if (data.settings && !(S.settings.cats && S.settings.cats.length)) o('meta').put({ key: 'settings', value: data.settings });
    });
    await load(); await refresh(); closeModal();
    if (missing) modal('<p><b>Backup eingelesen</b></p><p>' + missing + ' Datei(en) fehlten in der ZIP-Datei und konnten nicht wiederhergestellt werden.</p>');
    else toast('Backup eingelesen');
    renderSettings();
  } catch (e) { errBox(e); }
}

// ---------------------------------------------------------------- Start
function bind() {
  $all('.tabs button').forEach(function (b) { b.onclick = function () { show(b.getAttribute('data-view')); }; });
  $('#quickPhoto').onclick = function () { S.quick = true; $('#camInput').click(); };
  $('#quickPdf').onclick = function () { S.quick = true; $('#pdfInput').click(); };
  $('#quickEmpty').onclick = function () { openForm(null); };
  $('#fCam').onclick = function () { $('#camInput').click(); };
  $('#fLib').onclick = function () { $('#libInput').click(); };
  $('#fPdf').onclick = function () { $('#pdfInput').click(); };
  function onFiles() {
    var files = Array.prototype.slice.call(this.files || []); this.value = '';
    if (!files.length) { S.quick = false; return; }
    if (S.quick) { S.quick = false; openForm(null); }
    addFiles(files).catch(errBox);
  }
  $('#camInput').onchange = onFiles; $('#libInput').onchange = onFiles; $('#pdfInput').onchange = onFiles;
  $('#fImgs').onclick = function (ev) {
    var i = ev.target.getAttribute('data-i'); if (i == null) return;
    var im = S.fImgs[+i];
    if (ev.target.classList.contains('x')) { if (!im.isNew) S.fRemoved.push(im.id); S.fImgs.splice(+i, 1); renderFormImgs(); }
    else viewImage(im).catch(errBox);
  };
  $('#viewer').onclick = function () { $('#viewer').hidden = true; $('#viewerImg').src = ''; };
  $('#fMode').onclick = function (ev) { var b = ev.target.closest('button'); if (b) setMode(b.getAttribute('data-v')); };
  $('#fDueQuick').onclick = function (ev) {
    var b = ev.target.closest('button'); if (!b) return;
    var d = b.getAttribute('data-d'); $('#fDue').value = d ? addDays(todayISO(), +d) : '';
  };
  $('#fCancel').onclick = closeForm;
  $('#fSave').onclick = function () { saveForm().catch(errBox); };
  $('#fDone').onclick = function () { saveForm('done').catch(errBox); };
  $('#fReopen').onclick = function () { saveForm('reopen').catch(errBox); };
  $('#fDelete').onclick = function () { deleteLetter().catch(errBox); };
  $('#fShare').onclick = function () { shareLetter().catch(errBox); };
  function listClick(ev) {
    var ck = ev.target.closest('[data-ck]');
    if (ck) { var l0 = S.letters.filter(function (x) { return x.id === ck.getAttribute('data-ck'); })[0]; if (l0) setDone(l0.id, !l0.done).catch(errBox); return; }
    var li = ev.target.closest('li'); if (!li) return;
    var l = S.letters.filter(function (x) { return x.id === li.getAttribute('data-id'); })[0];
    if (l) openForm(l);
  }
  $('#openGroups').onclick = listClick; $('#allList').onclick = listClick;
  $('#search').oninput = renderAll; $('#fltCat').onchange = renderAll; $('#fltState').onchange = renderAll;
  $('#sCatsSave').onclick = async function () {
    var cats = $('#sCats').value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!cats.length) { toast('Mindestens eine Kategorie'); return; }
    S.cats = cats; S.settings.cats = cats; S.settings.catsVer = 2; await setMeta('settings', S.settings); fillCatFilter(); toast('Kategorien gespeichert');
  };
  $('#backupBtn').onclick = makeBackup;
  $('#importBtn').onclick = function () { $('#importFile').click(); };
  $('#importFile').onchange = function () { var f = this.files[0]; this.value = ''; if (f) importBackup(f); };
  // Fristen neu bewerten, wenn die App nach Stunden wieder geöffnet wird
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { renderOpen(); setTimeout(function () { maybeBackupPrompt(); }, 600); } });
  $('#sBkDays').onchange = $('#sBkCount').onchange = async function () {
    S.settings.bkDays = +$('#sBkDays').value; S.settings.bkCount = +$('#sBkCount').value;
    await setMeta('settings', S.settings); toast('Erinnerung gespeichert'); renderBackupBanner(); renderBackupInfo();
  };
}

(async function init() {
  try {
    db = await openDB();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    await load(); bind(); await refresh();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
    setTimeout(function () { maybeBackupPrompt(); }, 800);
  } catch (e) { errBox(e); }
})();
