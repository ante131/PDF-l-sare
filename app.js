const APP_VERSION = '1.6.24';

const pdfjsLib = window.pdfjsLib;
const { PDFDocument, StandardFonts, rgb, degrees } = window.PDFLib;

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function showError(msg) {
  let bar = $('#errorBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'errorBar';
    document.body.appendChild(bar);
  }
  bar.textContent = 'Fel: ' + msg;
  bar.hidden = false;
  clearTimeout(showError._t);
  showError._t = setTimeout(() => { bar.hidden = true; }, 8000);
}
window.addEventListener('error', (e) => showError(e.message));
window.addEventListener('unhandledrejection', (e) => showError((e.reason && e.reason.message) || String(e.reason)));

const state = {
  doc: null,
  fileName: '',
  rawBytes: null,
  pageCount: 0,
  baseViewports: [],
  pages: new Map(),
  renderKey: 0,
  pageNum: 1,
  scale: 1,
  fitMode: null,
  rotation: 0,
  tool: 'select',
  shape: 'circle',
  color: '#000000',
  textDrag: null,
  editDrag: null,
  selEdit: null,
  pageNumbers: false,
  pageRot: {},
  edits: [],
  editSeq: 0,
  search: { query: '', perPage: new Map(), flat: [], index: -1 },
  dragStart: null,
};

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex) || /^#?([0-9a-f]{3})$/i.exec(hex);
  if (!m) return { r: 255, g: 214, b: 10 };
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}
const toRgb = (hex) => {
  const c = hexToRgb(hex);
  return rgb(c.r / 255, c.g / 255, c.b / 255);
};

const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* file:// kan blockera localStorage */ } },
};

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('#btnTheme').textContent = theme === 'dark' ? '☀️' : '🌙';
  storage.set('pdf-theme', theme);
}

function setTool(tool) {
  state.tool = tool;
  $$('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  document.body.classList.toggle('toolEraser', tool === 'eraser');
  document.body.className = [...document.body.classList].filter((c) => !c.startsWith('tool-') || c === 'toolEraser').join(' ') + ' tool-' + tool;
  console.log('[pdf-lasare] verktyg:', tool);
  updateStatus();
  for (const [n, p] of state.pages) {
    if (p.visible) {
      const vp = currentViewportFor(n);
      if (vp) updateOverlay(n, vp);
    }
  }
}

const TOOL_NAMES = { select: 'Markera', highlight: 'Highlight', underline: 'Understryk', edittext: 'Ändra text', censor: 'Svartmarkera', vitmark: 'Vitmarkera', text: 'Text', note: 'Anteckning', rect: 'Rektangel', line: 'Linje', shape: 'Form', eraser: 'Radera' };

function updateStatus() {
  const el = $('#statusBar');
  if (el) {
    const zoomPct = state.fitMode === 'width' ? 'Anpassad bredd' : state.fitMode === 'page' ? 'Anpassad sida' : Math.round(state.scale * 100) + '%';
    el.innerHTML = '';
    const mk = (t) => { const s = document.createElement('span'); s.textContent = t; el.appendChild(s); };
    if (state.doc) {
      mk('Sida ' + state.pageNum + ' / ' + state.pageCount);
      mk('Rotation: ' + (((state.baseViewports[state.pageNum]?.rotation || 0) + state.rotation + (state.pageRot[state.pageNum] || 0)) % 360 + 360) % 360 + '°');
    }
    mk('Zoom: ' + zoomPct);
    mk('Verktyg: ' + (TOOL_NAMES[state.tool] || state.tool));
    mk('Ändringar: ' + state.edits.length);
  }
  renderEditList();
}

const EDIT_NAMES = { highlight: 'Highlight', underline: 'Understryk', edittext: 'Ändra text', text: 'Text', note: 'Anteckning', rect: 'Rektangel', line: 'Linje', shape: 'Form', censor: 'Svartmarkering' };

function currentViewportFor(n) {
  const page = stateDocPage(n);
  if (!page) return null;
  const base = state.baseViewports[n];
  return page.getViewport({ scale: computeScale(n), rotation: effRot(n) });
}

function attachTextAffordances(g, e, n, viewport, x, y, fs) {
  if (state.tool !== 'select') return;
  const NS = 'http://www.w3.org/2000/svg';
  g.style.pointerEvents = 'auto';
  g.style.cursor = 'move';
  const estW = Math.max(40, (e.text || '').length * (e.size || 14) * 0.55 * viewport.scale);
  const bx = x - 6, by = y - fs * 1.05, bw = estW + 14, bh = fs * 1.35;
  const hit = document.createElementNS(NS, 'rect');
  hit.setAttribute('x', bx); hit.setAttribute('y', by);
  hit.setAttribute('width', bw); hit.setAttribute('height', bh);
  hit.setAttribute('fill', 'rgba(0,0,0,0)');
  g.appendChild(hit);
  const ol = document.createElementNS(NS, 'rect');
  ol.setAttribute('x', bx); ol.setAttribute('y', by);
  ol.setAttribute('width', bw); ol.setAttribute('height', bh);
  ol.setAttribute('fill', 'none'); ol.setAttribute('stroke', e.color);
  ol.setAttribute('stroke-width', 1); ol.setAttribute('stroke-dasharray', '5 3'); ol.setAttribute('opacity', 0.8);
  g.appendChild(ol);
  g.addEventListener('mousedown', (ev) => {
    if (state.tool !== 'select' || ev.target.dataset.handle) return;
    ev.stopPropagation();
    ev.preventDefault();
    state.selEdit = e.id;
    const fs2 = $('#fontSize'); if (fs2) fs2.value = String(Math.round(e.size));
    const ff = $('#fontFamily'); if (ff) ff.value = e.font || 'helvetica';
    state.textDrag = { id: e.id, page: n, sx: ev.clientX, sy: ev.clientY, ox: e.x, oy: e.y, vp: viewport, resize: false };
  });
  g.addEventListener('dblclick', (ev) => {
    if (state.tool !== 'select') return;
    ev.stopPropagation();
    ev.preventDefault();
    state.selEdit = e.id;
    const r = g.getBoundingClientRect();
    showPopup(r.left + 10, r.top + 10, (v) => {
      e.text = v;
      const vp = currentViewportFor(n);
      if (vp) updateOverlay(n, vp);
    }, e.text);
  });
  const hs = 14;
  const h = document.createElementNS(NS, 'rect');
  h.setAttribute('x', bx + bw - hs / 2); h.setAttribute('y', by + bh - hs / 2);
  h.setAttribute('width', hs); h.setAttribute('height', hs);
  h.setAttribute('fill', e.color); h.setAttribute('stroke', '#ffffff'); h.setAttribute('stroke-width', 1.5);
  h.dataset.handle = '1';
  h.style.cursor = 'nwse-resize';
  h.addEventListener('mousedown', (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    state.textDrag = { id: e.id, page: n, sy: ev.clientY, osize: e.size, vp: viewport, resize: true };
  });
  g.appendChild(h);
}

function selectedTextEdit() {
  const ed = state.edits.find((x) => x.id === state.selEdit);
  return ed && (ed.type === 'text' || ed.type === 'edittext') ? ed : null;
}

function applyToSelectedEdit(prop, val) {
  const ed = selectedTextEdit();
  if (!ed) return;
  ed[prop] = val;
  const vp = currentViewportFor(ed.page);
  if (vp) updateOverlay(ed.page, vp);
}

const FONT_CSS = {
  helvetica: 'Helvetica, Arial, sans-serif',
  helveticaBold: 'Helvetica, Arial, sans-serif',
  times: 'Times New Roman, Times, serif',
  timesBold: 'Times New Roman, Times, serif',
  timesItalic: 'Times New Roman, Times, serif',
  courier: 'Courier New, Courier, monospace',
  courierBold: 'Courier New, Courier, monospace',
};
const FONT_STYLE = {
  helveticaBold: { 'font-weight': 'bold' },
  timesBold: { 'font-weight': 'bold' },
  timesItalic: { 'font-style': 'italic' },
  courierBold: { 'font-weight': 'bold' },
};
const FONT_PDF = {
  helvetica: 'Helvetica',
  helveticaBold: 'HelveticaBold',
  times: 'TimesRoman',
  timesBold: 'TimesRomanBold',
  timesItalic: 'TimesRomanItalic',
  courier: 'Courier',
  courierBold: 'CourierBold',
};

function shapeGeom(shape, x, y, w, h, vec) {
  const cx = x + w / 2, cy = y + h / 2;
  if (shape === 'circle') return { ellipse: { cx, cy, rx: Math.min(w, h) / 2, ry: Math.min(w, h) / 2 } };
  if (shape === 'ellipse') return { ellipse: { cx, cy, rx: w / 2, ry: h / 2 } };
  if (shape === 'arrow') {
    const x1 = vec ? vec[0] : x, y1 = vec ? vec[1] : cy, x2 = vec ? vec[2] : x + w, y2 = vec ? vec[3] : cy;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const L = Math.hypot(x2 - x1, y2 - y1) || 1;
    const hs = Math.min(20, L * 0.3);
    return { segs: [
      [x1, y1, x2, y2],
      [x2, y2, x2 - hs * Math.cos(ang - 0.45), y2 - hs * Math.sin(ang - 0.45)],
      [x2, y2, x2 - hs * Math.cos(ang + 0.45), y2 - hs * Math.sin(ang + 0.45)],
    ], closed: false };
  }
  if (shape === 'triangle') return { segs: [[x, y, x + w, y], [x + w, y, cx, y + h], [cx, y + h, x, y]], closed: true };
  if (shape === 'check') return { segs: [[x + w * 0.1, y + h * 0.45, x + w * 0.4, y + h * 0.15], [x + w * 0.4, y + h * 0.15, x + w * 0.9, y + h * 0.85]], closed: false };
  if (shape === 'cross') return { segs: [[x, y, x + w, y + h], [x + w, y, x, y + h]], closed: false };
  if (shape === 'star') {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? Math.min(w, h) / 2 : Math.min(w, h) / 4.5;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    const segs = [];
    for (let i = 0; i < 10; i++) { const a = pts[i]; const b = pts[(i + 1) % 10]; segs.push([a[0], a[1], b[0], b[1]]); }
    return { segs, closed: true };
  }
  return { segs: [[x, y, x + w, y + h]], closed: false };
}

function paintSelection() {
  const layer = $('#selLayer');
  if (!layer) return;
  layer.innerHTML = '';
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
  for (let i = 0; i < sel.rangeCount; i++) {
    const range = sel.getRangeAt(i);
    let em = 14;
    const node = range.commonAncestorContainer;
    const span = (node.nodeType === 1 ? node : node.parentElement)?.closest?.('.textLayer span');
    if (span) {
      const fs = parseFloat(getComputedStyle(span).fontSize);
      if (fs > 0) em = fs;
    }
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const d = document.createElement('div');
      d.className = 'selRect';
      d.style.left = (r.left - 1) + 'px';
      d.style.top = (r.top - 1) + 'px';
      d.style.width = (r.width + em * 0.8 + 4) + 'px';
      d.style.height = (r.height + 2) + 'px';
      layer.appendChild(d);
    }
  }
}
document.addEventListener('selectionchange', paintSelection);
window.addEventListener('scroll', paintSelection, true);
window.addEventListener('resize', paintSelection);

function clientDeltaToPdf(d, x0, y0, x1, y1) {
  const p = state.pages.get(d.page);
  if (!p) return [0, 0];
  const rect = p.shell.getBoundingClientRect();
  const a = d.vp.convertToPdfPoint(x0 - rect.left, y0 - rect.top);
  const b = d.vp.convertToPdfPoint(x1 - rect.left, y1 - rect.top);
  return [b[0] - a[0], b[1] - a[1]];
}

function widenTextSpans(container) {
  for (const span of container.querySelectorAll('span')) {
    span.style.transform = '';
    span.style.width = 'auto';
    span.style.paddingRight = '1em';
  }
}

async function textItemsToQuads(n, rect) {
  const page = stateDocPage(n);
  if (!page) return null;
  const tc = await page.getTextContent();
  const lines = new Map();
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    const w = it.width || 0, h = it.height || 10;
    if (x + w > rect.x + 1 && x < rect.x + rect.w - 1 && y < rect.y + rect.h && y - h * 0.2 > rect.y - h) {
      const key = Math.round(y / 3);
      if (!lines.has(key)) lines.set(key, { y, h, x0: x, x1: x + w });
      else {
        const l = lines.get(key);
        l.x0 = Math.min(l.x0, x); l.x1 = Math.max(l.x1, x + w);
        l.h = Math.max(l.h, h);
      }
    }
  }
  const quads = [...lines.values()].map((l) => {
    const x0 = Math.max(l.x0, rect.x);
    const x1 = Math.min(l.x1, rect.x + rect.w);
    return { x: x0, y: l.y - l.h * 0.25, w: Math.max(0, x1 - x0), h: l.h * 1.1 };
  }).filter((q) => q.w > 0);
  return quads.length ? quads : null;
}

function drawDragPreview(n, a, b) {
  const p = state.pages.get(n);
  if (!p) return;
  const page = stateDocPage(n);
  if (!page) return;
  const base = state.baseViewports[n];
  const viewport = page.getViewport({ scale: computeScale(n), rotation: effRot(n) });
  let pv = p.svg.querySelector('.dragPreview');
  if (!pv) {
    pv = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    pv.setAttribute('class', 'dragPreview');
    pv.style.pointerEvents = 'none';
    p.svg.appendChild(pv);
  }
  pv.innerHTML = '';
  const NS = 'http://www.w3.org/2000/svg';
  const toVp = (x, y) => viewport.convertToViewportPoint(x, y);
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
  const col = state.tool === 'vitmark' ? '#ffffff' : state.tool === 'censor' ? '#000000' : state.color;
  if (state.tool === 'line') {
    const [x1, y1] = toVp(a.x, a.y);
    const [x2, y2] = toVp(b.x, b.y);
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', x1); l.setAttribute('y1', y1);
    l.setAttribute('x2', x2); l.setAttribute('y2', y2);
    l.setAttribute('stroke', col); l.setAttribute('stroke-width', 2);
    l.setAttribute('stroke-dasharray', '6 4');
    pv.appendChild(l);
  } else if (['rect', 'censor', 'vitmark', 'highlight', 'underline', 'edittext'].includes(state.tool)) {
    const [x1, y1] = toVp(x, y + h);
    const [x2, y2] = toVp(x + w, y);
    const r = document.createElementNS(NS, 'rect');
    r.setAttribute('x', Math.min(x1, x2)); r.setAttribute('y', Math.min(y1, y2));
    r.setAttribute('width', Math.abs(x2 - x1)); r.setAttribute('height', Math.abs(y2 - y1));
    r.setAttribute('fill', col); r.setAttribute('opacity', 0.55);
    r.setAttribute('stroke', col); r.setAttribute('stroke-width', 2);
    r.setAttribute('stroke-dasharray', '6 4');
    pv.appendChild(r);
  } else if (state.tool === 'shape') {
    const geom = shapeGeom(state.shape, x, y, w, h, state.shape === 'arrow' ? [a.x, a.y, b.x, b.y] : null);
    if (geom.ellipse) {
      const [cx, cy] = toVp(geom.ellipse.cx, geom.ellipse.cy);
      const el = document.createElementNS(NS, 'ellipse');
      el.setAttribute('cx', cx); el.setAttribute('cy', cy);
      el.setAttribute('rx', geom.ellipse.rx * viewport.scale);
      el.setAttribute('ry', geom.ellipse.ry * viewport.scale);
      el.setAttribute('fill', col); el.setAttribute('opacity', 0.25);
      el.setAttribute('stroke', col); el.setAttribute('stroke-width', 2);
      el.setAttribute('stroke-dasharray', '6 4');
      pv.appendChild(el);
    } else {
      const d = geom.segs.map((s) => {
        const [ax, ay] = toVp(s[0], s[1]);
        const [bx, by] = toVp(s[2], s[3]);
        return `M${ax.toFixed(1)} ${ay.toFixed(1)} L${bx.toFixed(1)} ${by.toFixed(1)}`;
      }).join(' ') + (geom.closed ? ' Z' : '');
      const pa = document.createElementNS(NS, 'path');
      pa.setAttribute('d', d);
      pa.setAttribute('fill', geom.closed ? col : 'none'); pa.setAttribute('opacity', 0.25);
      pa.setAttribute('stroke', col); pa.setAttribute('stroke-width', 2);
      pa.setAttribute('stroke-dasharray', '6 4');
      pv.appendChild(pa);
    }
  }
}

function segsToPath(segs, closed) {
  return segs.map((s) => `M${s[0].toFixed(2)} ${s[1].toFixed(2)} L${s[2].toFixed(2)} ${s[3].toFixed(2)}`).join(' ') + (closed ? ' Z' : '');
}

function renderEditList() {
  const list = $('#editList');
  if (!list) return;
  list.innerHTML = '';
  if (!state.edits.length) {
    list.innerHTML = '<div style="color:var(--muted)">Inga ändringar än.</div>';
    return;
  }
  for (const e of state.edits) {
    const row = document.createElement('div');
    row.className = 'editItem';
    const lbl = document.createElement('span');
    lbl.className = 'lbl';
    lbl.textContent = (e.type === 'shape' ? 'Form: ' + e.shape : EDIT_NAMES[e.type] || e.type) + ' – sida ' + e.page;
    lbl.addEventListener('click', () => scrollToPage(e.page));
    const del = document.createElement('button');
    del.textContent = '✕';
    del.title = 'Ta bort ändringen';
    del.addEventListener('click', () => removeEdit(e.id));
    row.append(lbl, del);
    list.appendChild(row);
  }
}

/* ---------- Filöppning ---------- */

async function openFile(file) {
  if (!file || file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return;
  const buf = await file.arrayBuffer();
  await loadDocument(buf, file.name);
}

async function loadDocument(bytes, name) {
  try {
  state.rawBytes = bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer;
  state.doc = await pdfjsLib.getDocument({
    data: state.rawBytes.slice(0),
    standardFontDataUrl: './vendor/standard_fonts/',
    cMapUrl: './vendor/cmaps/',
    cMapPacked: true,
  }).promise;
  state.pageCount = state.doc.numPages;
  state.fileName = name;
  state.edits = [];
  state.editSeq = 0;
  state.search = { query: '', perPage: new Map(), flat: [], index: -1 };
  state.pageNum = 1;
  state.rotation = 0;
  state.fitMode = 'width';
  $('#fileName').textContent = name;
  $('#fileName').title = name;
  $('#pageCount').textContent = '/ ' + state.pageCount;
  $('#welcome').style.display = 'none';
  $('#zoomSelect').value = 'width';
  state.baseViewports = [];
  for (let n = 1; n <= state.pageCount; n++) {
    const page = await state.doc.getPage(n);
    state.baseViewports[n] = page.getViewport({ scale: 1, rotation: page.rotate });
  }
  buildPages();
  buildThumbnails();
  buildBookmarks();
  rerender();
  scrollToPage(1, 'auto');
  } catch (err) {
    console.error(err);
    showError('Kunde inte öppna "' + name + '": ' + (err && err.message ? err.message : err));
  }
}

async function buildBookmarks() {
  const box = $('#bookmarks');
  if (!box || !state.doc) return;
  box.innerHTML = '';
  try {
    const outline = await state.doc.getOutline();
    if (!outline || !outline.length) return;
    const h = document.createElement('h3');
    h.textContent = 'Bokmärken';
    box.appendChild(h);
    for (const item of outline) {
      const d = document.createElement('div');
      d.className = 'bm';
      d.textContent = item.title;
      d.title = item.title;
      d.addEventListener('click', async () => {
        try {
          const idx = await state.doc.getPageIndex(item.dest);
          scrollToPage(idx + 1);
        } catch (err) { console.warn('Bokmärke:', err); }
      });
      box.appendChild(d);
    }
  } catch (err) {
    console.warn('Bokmärken:', err);
  }
}

async function deleteCurrentPage() {
  if (!state.doc || state.pageCount <= 1) return;
  if (!window.confirm('Ta bort sida ' + state.pageNum + ' av ' + state.pageCount + '?')) return;
  const doc = await PDFDocument.load(state.rawBytes);
  doc.removePage(state.pageNum - 1);
  const bytes = await doc.save();
  const keep = state.pageNum;
  state.edits = state.edits
    .filter((e) => e.page !== keep)
    .map((e) => (e.page > keep ? { ...e, page: e.page - 1 } : e));
  await loadDocument(bytes, state.fileName);
  scrollToPage(Math.min(keep, state.pageCount));
}

async function duplicateCurrentPage() {
  if (!state.doc) return;
  const doc = await PDFDocument.load(state.rawBytes);
  const [copied] = await doc.copyPages(doc, [state.pageNum - 1]);
  doc.insertPage(state.pageNum, copied);
  const bytes = await doc.save();
  const at = state.pageNum;
  const copiedEdits = state.edits.filter((e) => e.page === at).map((e) => ({ ...e, id: 0, page: at + 1 }));
  state.edits = state.edits.map((e) => (e.page > at ? { ...e, page: e.page + 1 } : e)).concat(copiedEdits);
  await loadDocument(bytes, state.fileName);
  scrollToPage(at + 1);
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function exportDocx() {
  if (!state.doc) return;
  const paras = [];
  for (let n = 1; n <= state.pageCount; n++) {
    const page = await state.doc.getPage(n);
    const tc = await page.getTextContent();
    const text = tc.items.map((i) => i.str).join(' ');
    for (const line of text.split(/\n+/)) {
      const t = line.trim();
      if (t) paras.push(t);
    }
    paras.push('');
  }
  const body = paras.map((p) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`).join('');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const zip = new window.JSZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.folder('_rels').file('.rels', rels);
  zip.folder('word').file('document.xml', documentXml);
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, state.fileName.replace(/\.pdf$/i, '') + '.docx');
}

async function openDocx(file) {
  try {
    const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
    const entry = zip.file('word/document.xml');
    if (!entry) { showError('Hittade ingen word/document.xml — bara .docx stöds'); return; }
    const xml = await entry.async('string');
    const dom = new DOMParser().parseFromString(xml, 'application/xml');
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const paras = [...dom.getElementsByTagNameNS(W, 'p')].map((p) =>
      [...p.getElementsByTagNameNS(W, 't')].map((t) => t.textContent).join('')
    );
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const fontSize = 11, leading = 15, margin = 50;
    const pageW = 595, pageH = 842;
    const maxW = pageW - margin * 2;
    let page = doc.addPage([pageW, pageH]);
    let y = pageH - margin;
    for (const para of paras) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      const flush = () => {
        if (!line) return;
        if (y < margin) { page = doc.addPage([pageW, pageH]); y = pageH - margin; }
        page.drawText(line, { x: margin, y, size: fontSize, font });
        y -= leading;
        line = '';
      };
      for (const w of words) {
        const test = line ? line + ' ' + w : w;
        if (font.widthOfTextAtSize(test, fontSize) > maxW) { flush(); line = w; } else { line = test; }
      }
      flush();
      y -= leading * 0.4;
    }
    const bytes = await doc.save();
    await loadDocument(bytes, file.name.replace(/\.docx$/i, '.pdf'));
  } catch (err) {
    console.error(err);
    showError('Kunde inte läsa Word-filen: ' + (err && err.message ? err.message : err));
  }
}

async function downloadOriginal() {
  if (!state.rawBytes) return;
  const blob = new Blob([state.rawBytes], { type: 'application/pdf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = state.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}


async function mergePdfs(files) {
  try {
    const out = await PDFDocument.create();
    const sources = [];
    if (state.rawBytes) sources.push(await PDFDocument.load(state.rawBytes));
    for (const f of files) sources.push(await PDFDocument.load(await f.arrayBuffer()));
    for (const src of sources) {
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    }
    const bytes = await out.save();
    await loadDocument(bytes, 'sammanslagen.pdf');
  } catch (err) { console.error(err); showError('Kunde inte slå ihop: ' + (err && err.message ? err.message : err)); }
}

function parseRanges(str, max) {
  const set = new Set();
  for (const part of str.split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let i = a; i <= Math.min(b, max); i++) if (i >= 1) set.add(i - 1);
  }
  return [...set].sort((x, y) => x - y);
}


async function reorderPages(fromIdx, toIdx) {
  if (!state.doc || fromIdx === toIdx) return;
  const order = [...Array(state.pageCount).keys()];
  const [m] = order.splice(fromIdx, 1);
  order.splice(toIdx, 0, m);
  const map = {};
  order.forEach((old, ni) => { map[old + 1] = ni + 1; });
  try {
    const src = await PDFDocument.load(state.rawBytes);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, order);
    pages.forEach((p) => out.addPage(p));
    state.edits = state.edits.map((e) => ({ ...e, page: map[e.page] || e.page }));
    await loadDocument(await out.save(), state.fileName);
    scrollToPage(map[state.pageNum] || 1);
  } catch (err) { console.error(err); showError('Kunde inte flytta sida: ' + (err && err.message ? err.message : err)); }
}

async function splitPdf() {
  if (!state.doc) return;
  const s = window.prompt('DELA PDF: vilka sidor ska sparas som en NY pdf? Skriv t.ex. "1-3,5" (sida 1-3 och 5) eller "alla". Nuvarande fil påverkas inte.', 'alla');
  if (!s) return;
  const idx = /alla/i.test(s || '') ? [...Array(state.pageCount).keys()] : parseRanges(s, state.pageCount);
  if (!idx.length) { showError('Inga giltiga sidnummer'); return; }
  try {
    const src = await PDFDocument.load(state.rawBytes);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, idx);
    pages.forEach((p) => out.addPage(p));
    const bytes = await out.save();
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), state.fileName.replace(/\.pdf$/i, '') + '-sidor.pdf');
  } catch (err) { console.error(err); showError('Kunde inte dela: ' + (err && err.message ? err.message : err)); }
}

async function exportImages() {
  if (!state.doc) return;
  try {
    const zip = new window.JSZip();
    for (let n = 1; n <= state.pageCount; n++) {
      const page = await state.doc.getPage(n);
      const vp = page.getViewport({ scale: 2 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      zip.file('sida-' + n + '.png', blob);
    }
    const out = await zip.generateAsync({ type: 'blob' });
    downloadBlob(out, state.fileName.replace(/\.pdf$/i, '') + '-bilder.zip');
  } catch (err) { console.error(err); showError('Kunde inte skapa bilder: ' + (err && err.message ? err.message : err)); }
}

async function imagesToPdf(files) {
  try {
    const out = await PDFDocument.create();
    for (const f of files) {
      const bytes = await f.arrayBuffer();
      const img = /\.png$/i.test(f.name) ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
    const bytes = await out.save();
    await loadDocument(bytes, 'bilder-till-pdf.pdf');
  } catch (err) { console.error(err); showError('Kunde inte skapa PDF av bilder: ' + (err && err.message ? err.message : err)); }
}

async function createSamplePdf() {
  try {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const paragraphs = [
    ['Välkommen till PDF-läsaren!', 'Detta är ett exempel på en PDF som skapats direkt i webbläsaren.'],
    ['Så använder du läsaren', 'Zooma med + och -, eller välj "Anpassa bredd". Sök med Ctrl+F. Markera text och välj verktyget Highlight för att färglägga den.'],
    ['Redigera och exportera', 'Lägg till text, anteckningar, rektanglar och linjer. Klicka på "Exportera PDF" för att spara en ny fil med dina ändringar. Allt sker lokalt på din dator.'],
  ];
  for (let p = 0; p < 3; p++) {
    const page = doc.addPage([595, 842]);
    page.drawText(paragraphs[p][0], { x: 50, y: 780, size: 22, font: bold });
    paragraphs[p][1].match(/.{1,70}(\s|$)/g).forEach((line, i) => {
      page.drawText(line.trim(), { x: 50, y: 745 - i * 18, size: 12, font });
    });
    page.drawText(`Sida ${p + 1} av 3 — åäö ÅÄÖ`, { x: 50, y: 60, size: 11, font });
  }
  const bytes = await doc.save();
  await loadDocument(bytes, 'exempel.pdf');
  } catch (err) {
    console.error(err);
    showError('Kunde inte skapa exempel-PDF: ' + (err && err.message ? err.message : err));
  }
}

/* ---------- Siduppbyggnad och rendering ---------- */

const docPages = new Map();
function stateDocPage(n) { return docPages.get(n); }

function effRot(n) {
  const base = state.baseViewports[n];
  return ((base ? base.rotation : 0) + state.rotation + (state.pageRot[n] || 0)) % 360;
}

function computeScale(n) {
  const base = state.baseViewports[n];
  const wrap = $('#viewerWrap');
  if (state.fitMode === 'width') return Math.min((wrap.clientWidth - 48) / base.width, 1);
  if (state.fitMode === 'page') return Math.min(Math.min((wrap.clientWidth - 48) / base.width, (wrap.clientHeight - 48) / base.height), 1);
  return state.scale;
}

function buildPages() {
  docPages.clear();
  state.pages.clear();
  $('#viewer').innerHTML = '';
  for (let n = 1; n <= state.pageCount; n++) {
    const shell = document.createElement('div');
    shell.className = 'page';
    shell.dataset.page = n;
    shell.innerHTML = '<canvas></canvas><div class="textLayer"></div><svg class="editLayer"></svg>';
    $('#viewer').appendChild(shell);
    state.pages.set(n, {
      shell,
      canvas: shell.querySelector('canvas'),
      textDiv: shell.querySelector('.textLayer'),
      svg: shell.querySelector('.editLayer'),
      key: null,
      task: null,
    });
    observer.observe(shell);
  }
}

const thumbObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) {
      renderThumb(+e.target.dataset.page);
      thumbObserver.unobserve(e.target);
    }
  }
}, { root: $('#sidebar'), rootMargin: '300px' });

async function buildThumbnails() {
  const box = $('#thumbnails');
  box.innerHTML = '';
  for (let n = 1; n <= state.pageCount; n++) {
    const t = document.createElement('div');
    t.className = 'thumb';
    t.dataset.page = n;
    const label = document.createElement('span');
    label.textContent = 'Sida ' + n;
    t.appendChild(label);
    t.addEventListener('click', () => scrollToPage(n));
    t.draggable = true;
    t.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', String(n)); ev.dataTransfer.effectAllowed = 'move'; });
    t.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; });
    t.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const from = +ev.dataTransfer.getData('text/plain');
      if (from && from !== n) reorderPages(from - 1, n - 1);
    });
    box.appendChild(t);
    thumbObserver.observe(t);
  }
}

async function renderThumb(n) {
  const t = $('#thumbnails').querySelector(`.thumb[data-page="${n}"]`);
  if (!t || t.dataset.done) return;
  t.dataset.done = '1';
  try {
    const page = await state.doc.getPage(n);
    const vp = page.getViewport({ scale: 0.22, rotation: page.rotate });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    t.prepend(canvas);
  } catch (err) {
    console.error('Miniatyr', n, err);
  }
}

const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const n = +e.target.dataset.page;
    const p = state.pages.get(n);
    if (p) p.visible = e.isIntersecting;
    if (e.isIntersecting) renderPage(n);
    else cancelPage(n);
  }
  updateCurrentPage();
}, { root: $('#viewerWrap'), rootMargin: '250px' });

function cancelPage(n) {
  const p = state.pages.get(n);
  if (p && p.task) { p.task.cancel(); p.task = null; p.key = null; }
}

async function renderPage(n) {
  const p = state.pages.get(n);
  if (!p || !state.doc) return;
  const key = state.renderKey + ':' + n;
  if (p.key === key) return;
  p.key = key;
  cancelPage(n);

  const page = await state.doc.getPage(n);
  docPages.set(n, page);
  const base = state.baseViewports[n];
  const scale = computeScale(n);
  const viewport = page.getViewport({ scale, rotation: effRot(n) });

  p.shell.style.width = viewport.width + 'px';
  p.shell.style.height = viewport.height + 'px';

  const dpr = window.devicePixelRatio || 1;
  p.canvas.width = Math.floor(viewport.width * dpr);
  p.canvas.height = Math.floor(viewport.height * dpr);
  p.canvas.style.width = viewport.width + 'px';
  p.canvas.style.height = viewport.height + 'px';
  p.svg.setAttribute('viewBox', `0 0 ${viewport.width} ${viewport.height}`);
  p.svg.setAttribute('width', viewport.width);
  p.svg.setAttribute('height', viewport.height);
  p.svg.style.width = viewport.width + 'px';
  p.svg.style.height = viewport.height + 'px';
  p.textDiv.style.width = viewport.width + 'px';
  p.textDiv.style.height = viewport.height + 'px';
  p.textDiv.style.setProperty('--scale-factor', viewport.scale);

  const ctx = p.canvas.getContext('2d');
  try {
    p.task = page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    });
    await p.task.promise;
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') console.error(err);
    return;
  }
  p.task = null;

  p.textDiv.innerHTML = '';
  try {
    const textTask = pdfjsLib.renderTextLayer({
      textContentSource: page.streamTextContent(),
      container: p.textDiv,
      viewport,
    });
    await textTask.promise;
    widenTextSpans(p.textDiv);
  } catch (err) {
    console.error('Textlager:', err);
  }

  applySearchHighlights(n);
  updateOverlay(n, viewport);
}

function rerender() {
  state.renderKey++;
  for (const [n, p] of state.pages) {
    p.key = null;
    cancelPage(n);
    if (p.visible) renderPage(n);
  }
}

function updateCurrentPage() {
  const wrap = $('#viewerWrap');
  const mid = wrap.scrollTop + wrap.clientHeight / 2;
  let best = 1;
  for (const [n, p] of state.pages) {
    const top = p.shell.offsetTop;
    if (top <= mid) best = n;
  }
  if (best !== state.pageNum) {
    state.pageNum = best;
    $('#pageInput').value = best;
    $$('.thumb').forEach((t) => t.classList.toggle('current', +t.dataset.page === best));
  }
  updateStatus();
}

function scrollToPage(n, behavior = 'smooth') {
  n = Math.min(Math.max(1, n), state.pageCount);
  state.pageNum = n;
  $('#pageInput').value = n;
  $$('.thumb').forEach((t) => t.classList.toggle('current', +t.dataset.page === n));
  const p = state.pages.get(n);
  if (p) p.shell.scrollIntoView({ behavior, block: 'start' });
}

/* ---------- Zoom / rotation ---------- */

function setZoom(value) {
  if (value === 'width' || value === 'page') {
    state.fitMode = value;
  } else {
    state.fitMode = null;
    state.scale = parseFloat(value);
  }
  $('#zoomSelect').value = value;
  rerender();
}

function zoomBy(factor) {
  state.fitMode = null;
  state.scale = Math.min(5, Math.max(0.25, state.scale * factor));
  $('#zoomSelect').value = String(Math.round(state.scale * 100) / 100);
  rerender();
}

/* ---------- Sökning ---------- */

async function runSearch(query) {
  const s = state.search;
  s.query = query.trim();
  s.perPage.clear();
  s.flat = [];
  s.index = -1;
  if (s.query && state.doc) {
    const q = s.query.toLowerCase();
    for (let n = 1; n <= state.pageCount; n++) {
      const page = await state.doc.getPage(n);
      const tc = await page.getTextContent();
      let text = '';
      let lowered = '';
      const items = [];
      for (const it of tc.items) {
        if (!it.str) continue;
        const start = text.length;
        text += it.str + '\n';
        lowered += it.str.toLowerCase() + '\n';
        items.push({ start, end: start + it.str.length });
      }
      const matches = [];
      let i = lowered.indexOf(q);
      while (i !== -1) {
        matches.push({ start: i, end: i + q.length });
        i = lowered.indexOf(q, i + 1);
      }
      if (matches.length) {
        s.perPage.set(n, { items, matches });
        for (const m of matches) s.flat.push({ page: n, start: m.start, end: m.end });
      }
    }
  }
  rerender();
  updateSearchUI();
  if (s.flat.length) gotoMatch(0);
}

function applySearchHighlights(n) {
  const p = state.pages.get(n);
  if (!p || !p.textDiv) return;
  const s = state.search;
  const data = s.perPage.get(n);
  const spans = p.textDiv.querySelectorAll('span');
  if (!data) return;
  let flatIdx = s.flat.findIndex((m) => m.page === n);
  const localMatches = data.matches;
  spans.forEach((span, i) => {
    const item = data.items[i];
    if (!item) return;
    for (let k = 0; k < localMatches.length; k++) {
      const m = localMatches[k];
      if (m.end <= item.start || m.start >= item.end) continue;
      const node = span.firstChild;
      if (!node || node.nodeType !== 3) continue;
      const ls = Math.max(0, m.start - item.start);
      const le = Math.min(node.textContent.length, m.end - item.start);
      if (le <= ls) continue;
      const range = document.createRange();
      range.setStart(node, ls);
      range.setEnd(node, le);
      const mark = document.createElement('mark');
      mark.className = 'searchHit';
      if (flatIdx !== -1 && s.index === flatIdx + k) {
        mark.classList.add('current');
        state.currentMark = mark;
      }
      mark.appendChild(range.extractContents());
      span.appendChild(mark);
    }
  });
}

function updateSearchUI() {
  const s = state.search;
  $('#searchCount').textContent = s.flat.length ? `${s.index + 1} / ${s.flat.length}` : '';
}

function gotoMatch(delta) {
  const s = state.search;
  if (!s.flat.length) return;
  s.index = (s.index + delta + s.flat.length) % s.flat.length;
  const m = s.flat[s.index];
  rerender();
  updateSearchUI();
  scrollToPage(m.page, 'auto');
  let tries = 0;
  const poll = () => {
    const mark = state.pages.get(m.page)?.shell.querySelector('mark.current');
    if (mark) mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else if (++tries < 20) setTimeout(poll, 100);
  };
  setTimeout(poll, 100);
}

/* ---------- Redigering ---------- */

function pageFromEvent(e) {
  const shell = e.target.closest('.page');
  if (!shell) return null;
  return +shell.dataset.page;
}

function eventToPdfPoint(e, n) {
  const p = state.pages.get(n);
  const page = stateDocPage(n);
  if (!p || !page) return null;
  const rect = p.shell.getBoundingClientRect();
  const base = state.baseViewports[n];
  const scale = computeScale(n);
  const viewport = page.getViewport({ scale, rotation: effRot(n) });
  const pt = viewport.convertToPdfPoint(e.clientX - rect.left, e.clientY - rect.top);
  return { x: pt[0], y: pt[1] };
}

function addEdit(edit) {
  edit.id = ++state.editSeq;
  if (!edit.color) {
    edit.color = (edit.type === 'highlight' || edit.type === 'underline') ? '#ffd60a' : state.color;
  }
  state.edits.push(edit);
  console.log('[pdf-lasare] ändring tillagd:', edit.type, 'sida', edit.page, '| totalt:', state.edits.length);
  updateStatus();
  const p = state.pages.get(edit.page);
  if (p) {
    const base = state.baseViewports[edit.page];
    const viewport = stateDocPage(edit.page).getViewport({ scale: computeScale(edit.page), rotation: effRot(edit.page) });
    updateOverlay(edit.page, viewport);
  }
}

function removeEdit(id) {
  const i = state.edits.findIndex((e) => e.id === id);
  if (i !== -1) {
    const page = state.edits[i].page;
    state.edits.splice(i, 1);
    updateStatus();
    const p = state.pages.get(page);
    if (p) {
      const base = state.baseViewports[page];
      const viewport = stateDocPage(page).getViewport({ scale: computeScale(page), rotation: effRot(page) });
      updateOverlay(page, viewport);
    }
  }
}

function updateOverlay(n, viewport) {
  const p = state.pages.get(n);
  if (!p) return;
  const svg = p.svg;
  svg.innerHTML = '';
  if (state.pageNumbers) {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', viewport.width / 2);
    t.setAttribute('y', viewport.height - 12);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', 10 * viewport.scale);
    t.setAttribute('fill', '#666666');
    t.setAttribute('font-family', 'Helvetica, Arial, sans-serif');
    t.textContent = 'Sida ' + n + ' / ' + state.pageCount;
    svg.appendChild(t);
  }
  const toVp = (x, y) => viewport.convertToViewportPoint(x, y);
  for (const e of state.edits.filter((ed) => ed.page === n)) {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', 'edit');
    g.dataset.id = e.id;
    if (e.type === 'highlight' || e.type === 'underline') {
      for (const q of e.quads) {
        const [x1, y1] = toVp(q.x, q.y + q.h);
        const [x2, y2] = toVp(q.x + q.w, q.y);
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        const h = e.type === 'underline' ? Math.max(2, (y2 - y1) * 0.12) : y2 - y1;
        r.setAttribute('x', Math.min(x1, x2));
        r.setAttribute('y', e.type === 'underline' ? Math.max(y1, y2) - h : Math.min(y1, y2));
        r.setAttribute('width', Math.abs(x2 - x1));
        r.setAttribute('height', h);
        r.setAttribute('fill', e.color);
        r.setAttribute('opacity', e.type === 'highlight' ? 0.35 : 0.9);
        g.appendChild(r);
      }
    } else if (e.type === 'text') {
      const [x, y] = toVp(e.x, e.y);
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', x);
      t.setAttribute('y', y);
      t.setAttribute('font-size', e.size * viewport.scale);
      t.setAttribute('fill', e.color);
      t.setAttribute('font-family', FONT_CSS[e.font] || FONT_CSS.helvetica);
      const st = FONT_STYLE[e.font];
      if (st) for (const [k, v] of Object.entries(st)) t.setAttribute(k, v);
      t.textContent = e.text;
      g.appendChild(t);
      attachTextAffordances(g, e, n, viewport, x, y, e.size * viewport.scale);
    } else if (e.type === 'note') {
      const [x, y] = toVp(e.x, e.y);
      const s = 16;
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', x);
      r.setAttribute('y', y - s);
      r.setAttribute('width', s);
      r.setAttribute('height', s);
      r.setAttribute('fill', '#ffd60a');
      r.setAttribute('stroke', '#c9a400');
      g.appendChild(r);
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', x + s + 5);
      t.setAttribute('y', y - 3);
      t.setAttribute('font-size', 12 * viewport.scale);
      t.setAttribute('fill', e.color === '#ffd60a' ? '#c9a400' : e.color);
      t.setAttribute('font-family', 'Helvetica, Arial, sans-serif');
      t.textContent = e.text;
      g.appendChild(t);
    } else if (e.type === 'edittext') {
      const pad = 1.5;
      for (const q of e.quads) {
        const [x1, y1] = toVp(q.x - pad, q.y + q.h + pad);
        const [x2, y2] = toVp(q.x + q.w + pad, q.y - pad);
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        r.setAttribute('x', Math.min(x1, x2));
        r.setAttribute('y', Math.min(y1, y2));
        r.setAttribute('width', Math.abs(x2 - x1));
        r.setAttribute('height', Math.abs(y2 - y1));
        r.setAttribute('fill', '#ffffff');
        g.appendChild(r);
      }
      const q0 = e.quads[0];
      const [tx, ty] = toVp(q0.x, q0.y + q0.h * 0.2);
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', tx);
      t.setAttribute('y', ty);
      t.setAttribute('font-size', e.size * viewport.scale);
      t.setAttribute('fill', e.color);
      t.setAttribute('font-family', FONT_CSS[e.font] || FONT_CSS.helvetica);
      const st2 = FONT_STYLE[e.font];
      if (st2) for (const [k, v] of Object.entries(st2)) t.setAttribute(k, v);
      t.textContent = e.text;
      g.appendChild(t);
      attachTextAffordances(g, e, n, viewport, tx, ty, e.size * viewport.scale);
    } else if (e.type === 'rect') {
      const [x1, y1] = toVp(e.x, e.y + e.h);
      const [x2, y2] = toVp(e.x + e.w, e.y);
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', Math.min(x1, x2));
      r.setAttribute('y', Math.min(y1, y2));
      r.setAttribute('width', Math.abs(x2 - x1));
      r.setAttribute('height', Math.abs(y2 - y1));
      r.setAttribute('fill', e.filled ? e.color : 'none');
      r.setAttribute('stroke', e.color);
      r.setAttribute('stroke-width', 2);
      g.appendChild(r);
    } else if (e.type === 'line') {
      const [x1, y1] = toVp(e.x1, e.y1);
      const [x2, y2] = toVp(e.x2, e.y2);
      const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      l.setAttribute('x1', x1);
      l.setAttribute('y1', y1);
      l.setAttribute('x2', x2);
      l.setAttribute('y2', y2);
      l.setAttribute('stroke', e.color);
      l.setAttribute('stroke-width', 2);
      g.appendChild(l);
    } else if (e.type === 'shape') {
      const geom = shapeGeom(e.shape, e.x, e.y, e.w, e.h, e.x1 !== undefined ? [e.x1, e.y1, e.x2, e.y2] : null);
      if (geom.ellipse) {
        const [cx, cy] = toVp(geom.ellipse.cx, geom.ellipse.cy);
        const el = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        el.setAttribute('cx', cx);
        el.setAttribute('cy', cy);
        el.setAttribute('rx', geom.ellipse.rx * viewport.scale);
        el.setAttribute('ry', geom.ellipse.ry * viewport.scale);
        el.setAttribute('fill', e.filled ? e.color : 'none');
        el.setAttribute('stroke', e.color);
        el.setAttribute('stroke-width', 2);
        g.appendChild(el);
      } else {
        const d = geom.segs.map((s) => {
          const [ax, ay] = toVp(s[0], s[1]);
          const [bx, by] = toVp(s[2], s[3]);
          return `M${ax.toFixed(1)} ${ay.toFixed(1)} L${bx.toFixed(1)} ${by.toFixed(1)}`;
        }).join(' ') + (geom.closed ? ' Z' : '');
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', d);
        p.setAttribute('fill', e.filled && geom.closed ? e.color : 'none');
        p.setAttribute('stroke', e.color);
        p.setAttribute('stroke-width', 2);
        g.appendChild(p);
      }
    }
    g.addEventListener('click', (ev) => {
      if (state.tool !== 'eraser') return;
      ev.stopPropagation();
      removeEdit(e.id);
    });
    if (state.tool === 'select' && ['rect', 'line', 'shape'].includes(e.type)) {
      g.style.pointerEvents = 'auto';
      g.style.cursor = 'move';
      g.addEventListener('mousedown', (ev) => {
        if (state.tool !== 'select') return;
        ev.stopPropagation();
        ev.preventDefault();
        state.selEdit = e.id;
        state.editDrag = { id: e.id, page: n, sx: ev.clientX, sy: ev.clientY, vp: viewport, orig: { x: e.x, y: e.y, x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 } };
      });
    }
    svg.appendChild(g);
  }
}

function selectionToQuads(n) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const p = state.pages.get(n);
  const page = stateDocPage(n);
  if (!p || !page) return null;
  const shellRect = p.shell.getBoundingClientRect();
  const base = state.baseViewports[n];
  const viewport = page.getViewport({ scale: computeScale(n), rotation: effRot(n) });
  const range = sel.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) =>
    r.left < shellRect.right && r.right > shellRect.left && r.top < shellRect.bottom && r.bottom > shellRect.top
  );
  if (!rects.length) return null;
  const quads = rects.map((r) => {
    const a = viewport.convertToPdfPoint(r.left - shellRect.left, r.top - shellRect.top);
    const b = viewport.convertToPdfPoint(r.right - shellRect.left, r.bottom - shellRect.top);
    return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
  });
  return quads;
}

function showPopup(x, y, onOk, initial) {
  document.querySelectorAll('.popup').forEach((el) => el.remove());
  const pop = document.createElement('div');
  pop.className = 'popup';
  pop.style.left = Math.min(x, window.innerWidth - 280) + 'px';
  pop.style.top = Math.min(y, window.innerHeight - 160) + 'px';
  const ta = document.createElement('textarea');
  ta.placeholder = 'Skriv text…';
  if (initial) ta.value = initial;
  const row = document.createElement('div');
  row.className = 'row';
  const ok = document.createElement('button');
  ok.className = 'ok';
  ok.textContent = 'OK';
  const cancel = document.createElement('button');
  cancel.textContent = 'Avbryt';
  row.append(ok, cancel);
  pop.append(ta, row);
  document.body.appendChild(pop);
  ta.focus();
  const close = () => pop.remove();
  ok.addEventListener('click', () => { const v = ta.value.trim(); close(); if (v) onOk(v); });
  cancel.addEventListener('click', close);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { ok.click(); }
    if (e.key === 'Escape') close();
    e.stopPropagation();
  });
}

/* ---------- Export ---------- */

function pageDisplayRot(doc, i) {
  return ((doc.getPage(i).getRotation().angle + state.rotation + (state.pageRot[i + 1] || 0)) % 360 + 360) % 360;
}

async function exportPdf() {
  if (!state.rawBytes) return;
  const doc = await PDFDocument.load(state.rawBytes);
  // Beräkna varje sidas totala visningsrotation EN gång innan den skrivs till
  // dokumentet (annars skulle pageDisplayRot dubbelräkna state.rotation/pageRot
  // efter att /Rotate redan uppdaterats, vilket gav text dubbla rotationen).
  const rotTotal = [];
  for (let i = 0; i < doc.getPageCount(); i++) {
    rotTotal.push(((doc.getPage(i).getRotation().angle + state.rotation + (state.pageRot[i + 1] || 0)) % 360 + 360) % 360);
  }
  if (state.rotation !== 0 || Object.keys(state.pageRot).length > 0) {
    for (let i = 0; i < doc.getPageCount(); i++) {
      const pg = doc.getPage(i);
      const r = rotTotal[i];
      if (r === 0) {
        try { pg.node.delete(PDFLib.PDFName.of('Rotate')); } catch (err) { /* ignore */ }
      } else {
        pg.setRotation({ type: PDFLib.RotationTypes.Degrees, angle: r });
      }
    }
  }
  if (state.pageNumbers) {
    const pf = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < doc.getPageCount(); i++) {
      const pg = doc.getPage(i);
      const label = 'Sida ' + (i + 1) + ' / ' + doc.getPageCount();
      const w = pf.widthOfTextAtSize(label, 10);
      pg.drawText(label, { x: pg.getWidth() / 2 - w / 2, y: 14, size: 10, font: pf, color: rgb(0.4, 0.4, 0.4) });
    }
  }
  const fonts = {};
  for (const [k, name] of Object.entries(FONT_PDF)) fonts[k] = await doc.embedFont(StandardFonts[name]);
  const font = fonts.helvetica;
  for (const e of state.edits) {
    const page = doc.getPage(e.page - 1);
    const col = toRgb(e.color);
    if (e.type === 'highlight') {
      for (const q of e.quads) page.drawRectangle({ x: q.x, y: q.y, width: q.w, height: q.h, color: col, opacity: 0.35 });
    } else if (e.type === 'underline') {
      for (const q of e.quads) page.drawRectangle({ x: q.x, y: q.y, width: q.w, height: Math.max(1, q.h * 0.1), color: col, opacity: 0.9 });
    } else if (e.type === 'text') {
      // Texten ska INTE roteras tillsammans med sidan: rotera glyfen med sidans
      // visningsrotation sa att nettovisningen blir 0 grader (uppratt) pa samma plats.
      const r = rotTotal[e.page - 1];
      page.drawText(e.text, { x: e.x, y: e.y, size: e.size, font: fonts[FONT_PDF[e.font] ? e.font : 'helvetica'] || font, color: col, ...(r ? { rotate: { type: PDFLib.RotationTypes.Degrees, angle: r } } : {}) });
    } else if (e.type === 'note') {
      const r = rotTotal[e.page - 1];
      page.drawRectangle({ x: e.x, y: e.y, width: 16, height: 16, color: rgb(1, 0.84, 0.04) });
      page.drawText(e.text, { x: e.x + 22, y: e.y + 4, size: 10, font, color: rgb(0.2, 0.2, 0.2), ...(r ? { rotate: { type: PDFLib.RotationTypes.Degrees, angle: r } } : {}) });
    } else if (e.type === 'edittext') {
      const r = rotTotal[e.page - 1];
      const pad = 1.5;
      for (const q of e.quads) page.drawRectangle({ x: q.x - pad, y: q.y - pad, width: q.w + 2 * pad, height: q.h + 2 * pad, color: rgb(1, 1, 1) });
      const q0 = e.quads[0];
      page.drawText(e.text, { x: q0.x, y: q0.y + q0.h * 0.2, size: e.size, font: fonts[FONT_PDF[e.font] ? e.font : 'helvetica'] || font, color: col, ...(r ? { rotate: { type: PDFLib.RotationTypes.Degrees, angle: r } } : {}) });
    } else if (e.type === 'rect') {
      if (e.filled) page.drawRectangle({ x: e.x, y: e.y, width: e.w, height: e.h, color: col, borderColor: col, borderWidth: 2 });
      else page.drawRectangle({ x: e.x, y: e.y, width: e.w, height: e.h, borderColor: col, borderWidth: 2 });
    } else if (e.type === 'line') {
      page.drawLine({ start: { x: e.x1, y: e.y1 }, end: { x: e.x2, y: e.y2 }, thickness: 2, color: col });
    } else if (e.type === 'shape') {
      const geom = shapeGeom(e.shape, e.x, e.y, e.w, e.h, e.x1 !== undefined ? [e.x1, e.y1, e.x2, e.y2] : null);
      if (geom.ellipse) {
        page.drawEllipse({ x: geom.ellipse.cx, y: geom.ellipse.cy, xScale: geom.ellipse.rx, yScale: geom.ellipse.ry, borderColor: col, borderWidth: 2, color: e.filled ? col : undefined });
      } else {
        page.drawSvgPath(segsToPath(geom.segs, geom.closed), { x: 0, y: 0, borderColor: col, borderWidth: 2, color: e.filled && geom.closed ? col : undefined });
      }
    }
  }
  const bytes = await doc.save();
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = state.fileName.replace(/\.pdf$/i, '') + '-redigerad.pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- Händelser ---------- */

$('#btnOpen').addEventListener('click', () => $('#fileInput').click());
$('#btnWelcomeOpen').addEventListener('click', () => $('#fileInput').click());
$('#btnSample').addEventListener('click', createSamplePdf);
$('#fileInput').addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  openFile(e.dataTransfer.files[0]);
});

$('#btnPrevPage').addEventListener('click', () => scrollToPage(state.pageNum - 1));
$('#btnNextPage').addEventListener('click', () => scrollToPage(state.pageNum + 1));
$('#pageInput').addEventListener('change', (e) => scrollToPage(+e.target.value || 1));
$('#viewerWrap').addEventListener('scroll', updateCurrentPage);

$('#btnZoomIn').addEventListener('click', () => { zoomBy(1.2); updateStatus(); });
$('#btnZoomOut').addEventListener('click', () => { zoomBy(1 / 1.2); updateStatus(); });
$('#zoomSelect').addEventListener('change', (e) => { setZoom(e.target.value); updateStatus(); });
$('#btnRotatePage').addEventListener('click', async () => {
  state.pageRot[state.pageNum] = ((state.pageRot[state.pageNum] || 0) + 90) % 360;
  const p = state.pages.get(state.pageNum);
  if (p) { p.rendered = false; p.key = null; }
  rerender();
  updateStatus();
});
$('#btnRotate').addEventListener('click', () => { state.rotation = (state.rotation + 90) % 360; rerender(); });
$('#btnHelp').addEventListener('click', () => { const p = $('#helpPanel'); p.hidden = !p.hidden; });
$('#btnHelpClose').addEventListener('click', () => { $('#helpPanel').hidden = true; });
$('#btnTheme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
});

$$('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('#colorPicker').addEventListener('input', (e) => { state.color = e.target.value; applyToSelectedEdit('color', state.color); });
$('#fontSize').addEventListener('change', (e) => applyToSelectedEdit('size', +e.target.value || 14));
$('#fontFamily').addEventListener('change', (e) => applyToSelectedEdit('font', e.target.value));

$('#btnUndo').addEventListener('click', () => { if (state.edits.length) removeEdit(state.edits[state.edits.length - 1].id); });
$('#btnClear').addEventListener('click', () => { state.edits = []; updateStatus(); rerender(); });
$('#btnEdits').addEventListener('click', () => { const p = $('#editPanel'); p.hidden = !p.hidden; renderEditList(); });
$('#btnDelPage').addEventListener('click', deleteCurrentPage);
$('#btnDupPage').addEventListener('click', duplicateCurrentPage);
$('#btnPageUp').addEventListener('click', () => reorderPages(state.pageNum - 1, state.pageNum - 2));
$('#btnPageDown').addEventListener('click', () => reorderPages(state.pageNum - 1, state.pageNum));
$('#btnOrig').addEventListener('click', downloadOriginal);
$('#btnMerge').addEventListener('click', () => $('#mergeInput').click());
$('#mergeInput').addEventListener('change', (e) => { if (e.target.files.length) mergePdfs([...e.target.files]); e.target.value = ''; });
$('#btnSplit').addEventListener('click', splitPdf);
$('#btnToImages').addEventListener('click', exportImages);
$('#btnFromImages').addEventListener('click', () => $('#imgInput').click());
$('#imgInput').addEventListener('change', (e) => { if (e.target.files.length) imagesToPdf([...e.target.files]); e.target.value = ''; });
$('#btnPageNum').addEventListener('click', () => { state.pageNumbers = !state.pageNumbers; rerender(); });
$('#btnToWord').addEventListener('click', exportDocx);
$('#btnFromWord').addEventListener('click', () => $('#docxInput').click());
$('#docxInput').addEventListener('change', (e) => { if (e.target.files[0]) openDocx(e.target.files[0]); e.target.value = ''; });
$('#shapeSelect').addEventListener('change', (e) => { state.shape = e.target.value; setTool('shape'); });
$('#btnExport').addEventListener('click', exportPdf);

const searchBar = $('#searchBar');
$('#btnSearch').addEventListener('click', () => {
  searchBar.hidden = !searchBar.hidden;
  if (!searchBar.hidden) $('#searchInput').focus();
});
$('#btnSearchClose').addEventListener('click', () => { searchBar.hidden = true; runSearch(''); });
let searchTimer = null;
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(e.target.value), 300);
});
$('#searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); gotoMatch(e.shiftKey ? -1 : 1); }
  e.stopPropagation();
});
$('#btnSearchNext').addEventListener('click', () => gotoMatch(1));
$('#btnSearchPrev').addEventListener('click', () => gotoMatch(-1));

const viewerWrap = $('#viewerWrap');

document.addEventListener('mousedown', (e) => {
  if (state.tool === 'select' && e.target.closest && e.target.closest('#viewerWrap') && !e.target.closest('.edit')) state.selEdit = null;
  const n = pageFromEvent(e);
  if (!n || e.button !== 0) return;
  console.log('[pdf-lasare] mousedown på sida', n, 'verktyg:', state.tool);
  const drawTools = ['rect', 'line', 'shape', 'censor', 'vitmark'];
  const textSelTools = ['highlight', 'underline', 'edittext'];
  if (drawTools.includes(state.tool) || textSelTools.includes(state.tool)) {
    const pt = eventToPdfPoint(e, n);
    if (!pt) { console.warn('[pdf-lasare] ingen pdf-punkt för sida', n); return; }
    state.dragStart = { n, pt };
    if (drawTools.includes(state.tool)) e.preventDefault();
  }
});

window.addEventListener('mousemove', (e) => {
  if (state.editDrag) {
    const d = state.editDrag;
    const ed = state.edits.find((x) => x.id === d.id);
    if (!ed) { state.editDrag = null; return; }
    const [dx, dy] = clientDeltaToPdf(d, d.sx, d.sy, e.clientX, e.clientY);
    if (ed.x !== undefined) { ed.x = d.orig.x + dx; ed.y = d.orig.y + dy; }
    if (ed.x1 !== undefined) { ed.x1 = d.orig.x1 + dx; ed.y1 = d.orig.y1 + dy; ed.x2 = d.orig.x2 + dx; ed.y2 = d.orig.y2 + dy; }
    updateOverlay(d.page, d.vp);
    return;
  }
  if (state.textDrag) {
    const d = state.textDrag;
    const ed = state.edits.find((x) => x.id === d.id);
    if (!ed) { state.textDrag = null; return; }
    const scale = d.vp.scale || 1;
    if (d.resize) {
      ed.size = Math.max(6, Math.min(200, d.osize + (e.clientY - d.sy) / scale));
    } else {
      const [dx, dy] = clientDeltaToPdf(d, d.sx, d.sy, e.clientX, e.clientY);
      if (ed.type === 'edittext') {
        for (const q of ed.quads) { q.x += dx; q.y += dy; }
      } else {
        ed.x = d.ox + dx;
        ed.y = d.oy + dy;
      }
    }
    updateOverlay(d.page, d.vp);
    return;
  }
  if (!state.dragStart) return;
  const cur = eventToPdfPoint(e, state.dragStart.n);
  if (cur) {
    state.dragStart.cur = cur;
    drawDragPreview(state.dragStart.n, state.dragStart.pt, cur);
  }
});

document.addEventListener('mouseup', (e) => {
  if (state.editDrag) { state.editDrag = null; updateStatus(); return; }
  if (state.textDrag) { state.textDrag = null; updateStatus(); return; }
  if (state.dragStart) {
    const { n, pt, cur } = state.dragStart;
    state.dragStart = null;
    const pv = state.pages.get(n) && state.pages.get(n).svg.querySelector('.dragPreview');
    if (pv) pv.remove();
    console.log('[pdf-lasare] mouseup efter drag, cur:', !!cur);
    if (!cur) return;
    if (['highlight', 'underline', 'edittext'].includes(state.tool)) {
      (async () => {
        const dragDist = Math.hypot(cur.x - pt.x, cur.y - pt.y);
        let quads = null;
        if (dragDist > 8) {
          quads = await textItemsToQuads(n, { x: Math.min(pt.x, cur.x), y: Math.min(pt.y, cur.y), w: Math.abs(cur.x - pt.x), h: Math.abs(cur.y - pt.y) });
        }
        if (!quads) quads = selectionToQuads(n);
        window.getSelection().removeAllRanges();
        if (!quads) return;
        if (state.tool === 'edittext') {
          let size = Math.max(8, quads[0].h * 0.8);
          let font = 'helvetica';
          try {
            const tc = await stateDocPage(n).getTextContent();
            const q0 = quads[0];
            const item = tc.items.find((it) => it.str && it.str.trim() && it.transform[4] >= q0.x - 2 && it.transform[4] <= q0.x + q0.w + 2 && it.transform[5] >= q0.y - 2 && it.transform[5] <= q0.y + q0.h + 2);
            if (item) {
              if (item.height > 1) size = Math.round(item.height * 2) / 2;
              const fn = (item.fontName || '').toLowerCase();
              if (fn.includes('courier')) font = fn.includes('bold') ? 'courierBold' : 'courier';
              else if (fn.includes('times')) font = fn.includes('bold') ? 'timesBold' : (fn.includes('italic') || fn.includes('oblique') ? 'timesItalic' : 'times');
              else if (fn.includes('bold')) font = 'helveticaBold';
              else if (fn.includes('italic') || fn.includes('oblique')) font = 'timesItalic';
            }
          } catch (err) { console.warn(err); }
          showPopup(e.clientX, e.clientY, (text) => {
            addEdit({ type: 'edittext', page: n, quads, text, size, font, color: '#333333' });
          });
        } else {
          addEdit({ type: state.tool, page: n, quads });
        }
      })();
      return;
    }
    if (state.tool === 'rect' || state.tool === 'shape') {
      const ed = { type: state.tool, shape: state.shape, page: n, x: Math.min(pt.x, cur.x), y: Math.min(pt.y, cur.y), w: Math.abs(pt.x - cur.x), h: Math.abs(pt.y - cur.y), filled: $('#fillRect').checked };
      if (state.tool === 'shape' && state.shape === 'arrow') { ed.x1 = pt.x; ed.y1 = pt.y; ed.x2 = cur.x; ed.y2 = cur.y; }
      addEdit(ed);
    } else if (state.tool === 'vitmark') {
      addEdit({ type: 'rect', page: n, x: Math.min(pt.x, cur.x), y: Math.min(pt.y, cur.y), w: Math.abs(pt.x - cur.x), h: Math.abs(pt.y - cur.y), filled: true, color: '#ffffff' });
    } else if (state.tool === 'censor') {
      const x = Math.min(pt.x, cur.x), y = Math.min(pt.y, cur.y), w = Math.abs(pt.x - cur.x), h = Math.abs(pt.y - cur.y);
      addEdit({ type: 'rect', page: n, x, y, w, h, filled: true, color: '#000000' });
      showPopup(e.clientX, e.clientY, (text) => {
        addEdit({ type: 'text', page: n, x: x + 3, y: y + h * 0.25, text, size: Math.max(8, Math.round(h * 0.6)), font: $('#fontFamily').value, color: '#ffffff' });
      });
    } else if (state.tool === 'line') {
      addEdit({ type: 'line', page: n, x1: pt.x, y1: pt.y, x2: cur.x, y2: cur.y });
    }
    return;
  }
  if (e.target.closest && e.target.closest('.page') && (state.tool === 'highlight' || state.tool === 'underline' || state.tool === 'edittext')) {
    const n = pageFromEvent(e);
    const quads = selectionToQuads(n);
    console.log('[pdf-lasare] mouseup markering, quads:', quads ? quads.length : null);
    if (quads) {
      if (state.tool === 'edittext') {
        (async () => {
          let size = Math.max(8, quads[0].h * 0.8);
          let font = 'helvetica';
          try {
            const page = stateDocPage(n);
            const tc = await page.getTextContent();
            const q0 = quads[0];
            const item = tc.items.find((it) => {
              if (!it.str || !it.str.trim()) return false;
              const ix = it.transform[4], iy = it.transform[5];
              return ix >= q0.x - 2 && ix <= q0.x + q0.w + 2 && iy >= q0.y - 2 && iy <= q0.y + q0.h + 2;
            });
            if (item) {
              if (item.height > 1) size = Math.round(item.height * 2) / 2;
              const fn = (item.fontName || '').toLowerCase();
              if (fn.includes('courier')) font = fn.includes('bold') ? 'courierBold' : 'courier';
              else if (fn.includes('times')) font = fn.includes('bold') ? 'timesBold' : (fn.includes('italic') || fn.includes('oblique') ? 'timesItalic' : 'times');
              else if (fn.includes('bold')) font = 'helveticaBold';
              else if (fn.includes('italic') || fn.includes('oblique')) font = 'timesItalic';
            }
          } catch (err) { console.warn('Kunde inte läsa originalteckensnitt:', err); }
          showPopup(e.clientX, e.clientY, (text) => {
            addEdit({ type: 'edittext', page: n, quads, text, size, font, color: '#333333' });
          });
        })();
      } else {
        addEdit({ type: state.tool, page: n, quads });
      }
      window.getSelection().removeAllRanges();
    }
  }
});

document.addEventListener('click', (e) => {
  const n = pageFromEvent(e);
  if (!n) return;
  console.log('[pdf-lasare] klick på sida', n, 'verktyg:', state.tool);
  if (state.tool === 'text' || state.tool === 'note') {
    const pt = eventToPdfPoint(e, n);
    if (!pt) { console.warn('[pdf-lasare] ingen pdf-punkt för sida', n); return; }
    showPopup(e.clientX, e.clientY, (text) => {
      addEdit({ type: state.tool, page: n, x: pt.x, y: pt.y, text, size: +($('#fontSize').value) || 14, font: $('#fontFamily').value });
    });
  }
});

window.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  if (e.key === 'Escape') {
    document.querySelectorAll('.popup').forEach((el) => el.remove());
    const sb = $('#searchBar'); if (sb && !sb.hidden) sb.hidden = true;
    const hp = $('#helpPanel'); if (hp && !hp.hidden) hp.hidden = true;
    state.selEdit = null;
    return;
  }
  if (e.key === 'Delete' && state.selEdit) {
    removeEdit(state.selEdit);
    state.selEdit = null;
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    searchBar.hidden = false;
    $('#searchInput').focus();
    $('#searchInput').select();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    $('#fileInput').click();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    exportPdf();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (state.edits.length) removeEdit(state.edits[state.edits.length - 1].id);
  } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'ArrowDown') {
    e.preventDefault();
    scrollToPage(state.pageNum + 1);
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'ArrowUp') {
    e.preventDefault();
    scrollToPage(state.pageNum - 1);
  } else if (e.key === 'Home') {
    e.preventDefault();
    scrollToPage(1);
  } else if (e.key === 'End') {
    e.preventDefault();
    scrollToPage(state.pageCount);
  } else if (e.key === '+' || e.key === '=') {
    zoomBy(1.2);
  } else if (e.key === '-') {
    zoomBy(1 / 1.2);
  } else if (e.key === 'Escape') {
    searchBar.hidden = true;
  }
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.fitMode) rerender(); }, 150);
});

applyTheme(storage.get('pdf-theme') || 'dark');
setTool('select');
updateStatus();
document.title = 'PDF-läsare v' + APP_VERSION;
const ver = $('#appVersion');
if (ver) ver.textContent = 'v' + APP_VERSION;
