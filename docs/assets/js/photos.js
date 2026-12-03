/**
 * 인당량 사진: 촬영/선택 → 기기에서 줄이기(캔버스) → 업로드, 목록(작은 사진) → 눌러서 크게, 삭제·되돌리기.
 * 사진은 data: 주소로만 표시한다(CSP img-src 'self' data:). 업로드는 고유 id로 보내서, 응답이 끊겨 다시 보내도 중복되지 않는다.
 */
import { state } from './state.js';
import { $, $$, esc, flash } from './util.js';
import * as gate from './gate.js';
import { isAdmin, showSites, siteLabel, canDeletePhoto, canAddMeasured } from './perm.js';

const KINDS = { STANDARD: '기준 사진', MEASURED: '현장 실측 사진' };
const MAX = 3;
const thumbs = new Map();          // 사진 id → data: 주소 (화면에 오래 두지 않도록 메뉴를 바꾸면 비운다)
let current = { menuId: '', photos: [], pending: null, undo: null, busy: false };

export function photoSectionHTML() {
  return '<section class="section" id="photo-section"><h3>사진</h3><div id="photo-body"><p class="sub">사진을 불러오는 중…</p></div></section>';
}

/* ---------- 이미지 줄이기 ---------- */
function readDataURL(blob) {
  return new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = () => rej(new Error('read')); f.readAsDataURL(blob); });
}
async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = await readDataURL(file);
    return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('decode')); i.src = url; });
  }
}
const toBlob = (canvas, q) => new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));

/** 긴 변 edge 이하, 용량 maxBytes 이하의 JPEG로 만든다. */
export async function shrink(src, edge, maxBytes) {
  const w0 = src.width, h0 = src.height;
  let e = edge;
  for (let round = 0; round < 6; round++) {
    const k = Math.min(1, e / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.7, 0.58, 0.46, 0.34]) {
      const b = await toBlob(c, q);
      if (b && b.size <= maxBytes) return b;
    }
    e = Math.round(e * 0.8);
  }
  throw new Error('size');
}
const b64 = async (blob) => (await readDataURL(blob)).split(',')[1];
const newId = () => (self.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}x`).slice(0, 40);
const today = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/* ---------- 화면 ---------- */
const menuOf = () => state.menus.find((m) => m.id === current.menuId);
const countOf = (kind) => current.photos.filter((p) => p.kind === kind).length;

function cardHTML(p) {
  const img = thumbs.get(p.id);
  const who = isAdmin() && p.createdBy ? ` · ${esc(p.createdBy)}` : '';
  return `<figure class="pcard"><button class="pimg" type="button" data-photo-open="${esc(p.id)}" aria-label="사진 크게 보기">${img ? `<img alt="${esc(p.caption || KINDS[p.kind])}" data-photo-img="${esc(p.id)}">` : '<span class="pwait">…</span>'}</button>
  <figcaption><span>${esc(p.caption || '설명 없음')}</span><small>${esc(p.takenAt || '')}${who}</small>${showSites() ? `<small><span class="badge">${esc(siteLabel(p.siteId))}</span></small>` : ''}
  ${canDeletePhoto(p) ? `<button class="danger sm" type="button" data-photo-del="${esc(p.id)}">삭제</button>` : ''}</figcaption></figure>`;
}

function addFormHTML(m) {
  const kinds = [];
  if (isAdmin()) kinds.push(['STANDARD', KINDS.STANDARD]);
  if (canAddMeasured(m)) kinds.push(['MEASURED', KINDS.MEASURED]);
  if (!kinds.length) return '<p class="hint">이 메뉴에는 사진을 올릴 수 없습니다.</p>';
  const opts = kinds.map(([k, t]) => `<option value="${k}">${t} (${countOf(k)}/${MAX})</option>`).join('');
  const pend = current.pending ? `<div class="notice">업로드가 끝나지 않았습니다. <button class="secondary small" type="button" id="photo-retry">다시 시도</button> <button class="linkish inline" type="button" id="photo-drop">취소</button></div>` : '';
  return `${pend}<div class="photo-add"><label>종류<select id="photo-kind">${opts}</select></label><label>설명(선택)<input id="photo-caption" maxlength="200" placeholder="예: 1인 배식량 담음 모습"></label><label>촬영일<input id="photo-date" type="date" value="${today()}"></label>
  <div class="row wrap"><label class="secondary filebtn">📷 촬영<input id="photo-cam" type="file" accept="image/*" capture="environment" hidden></label><label class="secondary filebtn">🖼 앨범에서 선택<input id="photo-pick" type="file" accept="image/*" hidden></label><button class="secondary filebtn" id="photo-paste" type="button">📋 붙여넣기</button></div>
  <p class="hint">사진은 기기에서 자동으로 줄여서 올립니다. 종류별 최대 ${MAX}장. 복사한 이미지는 [붙여넣기] 버튼이나 Ctrl+V로 올릴 수 있어요.</p></div>`;
}

function paint() {
  const body = $('#photo-body'); if (!body) return;
  const m = menuOf(); if (!m) return;
  const groups = Object.keys(KINDS).map((k) => {
    const list = current.photos.filter((p) => p.kind === k);
    return list.length ? `<h4>${KINDS[k]}</h4><div class="pgrid">${list.map(cardHTML).join('')}</div>` : '';
  }).join('') || '<p class="empty">등록된 사진이 없습니다.</p>';
  const undo = current.undo ? `<div class="notice">사진을 삭제했습니다. <button class="secondary small" type="button" id="photo-undo">되돌리기</button></div>` : '';
  body.innerHTML = `${undo}${groups}<details class="padd" ${current.pending ? 'open' : ''}><summary>＋ 사진 추가</summary>${addFormHTML(m)}</details>`;
  $$('[data-photo-img]').forEach((i) => { i.src = thumbs.get(i.dataset.photoImg); });
  bind();
}

async function loadThumbs() {
  for (const p of current.photos) {
    if (thumbs.has(p.id)) continue;
    try { const r = await gate.call('photoGet', { id: p.id, variant: 'thumb' }); thumbs.set(p.id, `data:${r.mime};base64,${r.base64}`); }
    catch { thumbs.set(p.id, 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3" fill="#e4e8f0"/></svg>')); }
    if (state.selected !== current.menuId) return;
    const img = document.querySelector(`[data-photo-img="${CSS.escape(p.id)}"]`);
    if (img) img.src = thumbs.get(p.id); else paint();
  }
}

export async function initPhotos() {
  const sec = $('#photo-section'), m = state.menus.find((x) => x.id === state.selected);
  if (!sec || !m) return;
  if (current.menuId !== m.id) { current = { menuId: m.id, photos: [], pending: null, undo: null, busy: false }; }
  const id = m.id;
  try {
    const r = await gate.call('photoList', { menuId: id });
    if (state.selected !== id) return;
    current.photos = r.photos || [];
  } catch (e) { const b = $('#photo-body'); if (b) b.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  paint(); loadThumbs();
}

function bind() {
  $$('[data-photo-open]').forEach((b) => { b.onclick = () => openLarge(b.dataset.photoOpen); });
  $$('[data-photo-del]').forEach((b) => { b.onclick = () => removePhoto(b.dataset.photoDel); });
  const u = $('#photo-undo'); if (u) u.onclick = undoDelete;
  [$('#photo-cam'), $('#photo-pick')].forEach((inp) => { if (inp) inp.onchange = () => { const f = inp.files && inp.files[0]; inp.value = ''; if (f) startUpload(f); }; });
  const pb = $('#photo-paste'); if (pb) pb.onclick = pasteFromClipboard;
  const r = $('#photo-retry'); if (r) r.onclick = () => send();
  const d = $('#photo-drop'); if (d) d.onclick = () => { current.pending = null; paint(); };
}

/** 붙여넣기: 클립보드에 복사된 이미지를 같은 업로드 흐름(줄이기→업로드)으로 보낸다. */
async function pasteFromClipboard() {
  if (!navigator.clipboard || !navigator.clipboard.read) { flash('이 브라우저는 붙여넣기 버튼을 지원하지 않아요. 입력 칸을 누른 뒤 붙여넣기(Ctrl+V)를 써 주세요.'); return; }
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) { await startUpload(await item.getType(type)); return; }
    }
    flash('클립보드에 복사된 이미지가 없어요.');
  } catch { flash('클립보드를 읽을 수 없어요. 허용 여부를 확인하거나 Ctrl+V를 써 주세요.'); }
}

/** Ctrl+V(또는 길게 눌러 붙여넣기): 사진 영역이 열려 있을 때 클립보드의 이미지를 올린다. */
document.addEventListener('paste', (e) => {
  if (!$('#photo-section') || !$('#photo-kind')) return;
  const f = Array.from((e.clipboardData && e.clipboardData.items) || []).find((i) => i.kind === 'file' && i.type.startsWith('image/'));
  const file = f && f.getAsFile();
  if (!file) return;
  e.preventDefault();
  const d = $('.padd'); if (d) d.open = true;
  startUpload(file);
});

async function startUpload(file) {
  if (current.busy) return;
  const kind = $('#photo-kind').value, caption = $('#photo-caption').value.trim(), takenAt = $('#photo-date').value;
  if (countOf(kind) >= MAX) { flash(`${KINDS[kind]}은 최대 ${MAX}장입니다. 먼저 삭제해 주세요.`); return; }
  if (!/^image\//.test(file.type) && file.type) { flash('사진 파일만 올릴 수 있어요.'); return; }
  current.busy = true; flash('사진을 줄이는 중…');
  try {
    const src = await decode(file);
    const original = await shrink(src, 1280, 280000), thumb = await shrink(src, 320, 38000);
    current.pending = { id: newId(), menuId: current.menuId, kind, caption, takenAt, imageBase64: await b64(original), thumbBase64: await b64(thumb) };
  } catch {
    current.busy = false; flash('이 사진은 처리할 수 없어요. 다른 사진(JPEG·PNG)으로 시도해 주세요.'); return;
  }
  current.busy = false;
  await send();
}

async function send() {
  const p = current.pending; if (!p || current.busy) return;
  current.busy = true; flash('사진을 올리는 중…');
  try {
    const r = await gate.call('photoUpload', p);
    current.pending = null;
    const ph = r.photo; if (ph && !current.photos.some((x) => x.id === ph.id)) current.photos.push(ph);
    if (state.selected === p.menuId) { paint(); loadThumbs(); }
    flash(r.already ? '이미 올라간 사진이에요.' : '사진을 올렸어요.');
  } catch (e) {
    if (['LIMIT', 'FORBIDDEN', 'INVALID_INPUT', 'NOT_FOUND'].includes(e.code)) current.pending = null; // 다시 보내도 같은 결과 → 버림
    flash(`사진 업로드 실패: ${e.message}`);
    if (state.selected === p.menuId) paint();
  } finally { current.busy = false; }
}

async function removePhoto(id) {
  if (current.busy || !window.confirm('이 사진을 삭제할까요? 방금 삭제한 사진은 [되돌리기]로 복원할 수 있어요.')) return;
  current.busy = true;
  try {
    await gate.call('photoDelete', { id });
    current.photos = current.photos.filter((p) => p.id !== id); current.undo = id; paint(); flash('삭제했어요.');
  } catch (e) { flash(`삭제 실패: ${e.message}`); } finally { current.busy = false; }
}

async function undoDelete() {
  const id = current.undo; if (!id || current.busy) return;
  current.busy = true;
  try { const r = await gate.call('photoRestore', { id }); if (r.photo) current.photos.push(r.photo); current.undo = null; paint(); flash('복원했어요.'); }
  catch (e) { flash(`복원 실패: ${e.message}`); } finally { current.busy = false; }
}

async function openLarge(id) {
  const ov = document.createElement('div'); ov.className = 'lightbox'; ov.setAttribute('role', 'dialog');
  ov.innerHTML = '<button type="button" class="lb-close" aria-label="닫기">✕</button><img alt=""><p class="lb-msg">불러오는 중…</p>';
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  ov.onclick = close; document.addEventListener('keydown', onKey); document.body.appendChild(ov);
  const img = ov.querySelector('img'), msg = ov.querySelector('.lb-msg');
  img.src = thumbs.get(id) || '';
  try { const r = await gate.call('photoGet', { id, variant: 'original' }); img.src = `data:${r.mime};base64,${r.base64}`; msg.remove(); }
  catch (e) { msg.textContent = e.message; }
}

export function clearPhotoCache() { thumbs.clear(); current = { menuId: '', photos: [], pending: null, undo: null, busy: false }; }
