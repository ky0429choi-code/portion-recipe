/** 레시피 추가 · 삭제(사유 필수) · 휴지통/복원 화면. 권한은 서버가 최종 판단한다. */
import { state } from './state.js';
import { $, $$, esc, flash } from './util.js';
import * as gate from './gate.js';
import { isAdmin, inScope, siteLabel, showSites, canDeleteRecipe } from './perm.js';

const fmtDate = (iso) => (iso ? String(iso).slice(0, 10) : '');
let onChanged = async () => {};
export const setRecipeChanged = (fn) => { onChanged = fn; };

/** 사업장 선택 목록: 관리자는 '공통' + 화면에 보이는 사업장, 사업장 계정은 본인 사업장 */
function siteOptions() {
  if (!isAdmin()) return (state.user.siteScope || []).filter((s) => s !== '*').map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
  const ids = [...new Set(state.menus.map((m) => m.siteId).filter(Boolean))].sort();
  return `<option value="">공통(모든 사업장)</option>${ids.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}`;
}
/** 재료 한 줄. 수정 시 원문 계량만 있던 재료는 data-raw로 보존하고, 수량 칸에 원문을 안내로 보여 준다. */
const ingRow = (i) => {
  const x = i || {};
  return `<div class="ing-row" data-raw="${esc(x.quantity === null || x.quantity === undefined ? x.raw || '' : '')}"><input class="ing-name" placeholder="재료명" maxlength="60" aria-label="재료명" value="${esc(x.name || '')}"><input class="ing-qty" type="number" min="0" step="any" inputmode="decimal" placeholder="${esc(x.raw && (x.quantity === null || x.quantity === undefined) ? x.raw : '수량')}" aria-label="수량" value="${x.quantity === null || x.quantity === undefined ? '' : esc(x.quantity)}"><input class="ing-unit" placeholder="단위" maxlength="20" aria-label="단위" value="${esc(x.unit || '')}"><button type="button" class="secondary small" data-ing-del aria-label="재료 삭제">✕</button></div>`;
};
const editing = () => state.recipeMode === 'edit' ? state.recipes.find((r) => r.id === state.selectedRecipe) : null;

export function recipeFormHTML() {
  const e = editing();
  if (state.recipeMode === 'edit' && !e) return '<p class="empty">수정할 레시피를 찾을 수 없습니다.</p>';
  const rows = e ? (e.ingredients.length ? e.ingredients : [{}]).map(ingRow).join('') : ingRow() + ingRow();
  return `<button class="back" data-back>← 레시피 목록</button><h2>${e ? '레시피 수정' : '새 레시피 추가'}</h2>
  <p class="sub">${e ? '이름·기준 인분·재료·조리 순서·메모를 고칠 수 있어요. 사업장과 메뉴 연결은 바뀌지 않아요.' : isAdmin() ? '사업장을 고르면 해당 사업장 계정에만 보입니다. “공통”은 모든 사업장에 보입니다.' : '추가한 레시피는 우리 사업장 계정과 관리자만 볼 수 있어요.'}</p>
  <form id="rf" class="form-grid" novalidate>
    <label>레시피명<input id="rf-name" maxlength="80" required value="${esc(e ? e.name : '')}"></label>
    <label>기준 인분(이 배합이 몇 인분인지)<input id="rf-base" type="number" min="1" max="100000" step="1" inputmode="numeric" required value="${e && e.baseServings ? esc(e.baseServings) : ''}"></label>
    ${e ? '' : `<label>사업장<select id="rf-site">${siteOptions()}</select></label>`}
    <fieldset class="ings"><legend>재료·배합량</legend><div id="rf-ings">${rows}</div><button type="button" class="secondary small" id="rf-add-ing">＋ 재료 추가</button></fieldset>
    <label>조리 순서(한 줄에 한 단계, 선택)<textarea id="rf-steps" class="feedback" maxlength="5000">${esc(e ? (e.steps || []).join('\n') : '')}</textarea></label>
    <label>메모(선택)<input id="rf-notes" maxlength="500" value="${esc(e ? e.notes : '')}"></label>
    ${e ? '' : '<label>인당량 메뉴에 연결(선택)<select id="rf-menu"><option value="">연결 안 함</option></select></label>'}
    <p id="rf-err" class="auth-error" role="alert"></p>
    <div class="row"><button class="primary" id="rf-save" type="submit">저장</button><button class="secondary" id="rf-cancel" type="button">취소</button></div>
  </form>`;
}

function fillMenus() {
  if (!$('#rf-site')) return;
  const site = $('#rf-site').value, sel = $('#rf-menu');
  const list = state.menus.filter((m) => (isAdmin() ? (site ? m.siteId === site : false) : inScope(m.siteId)));
  sel.innerHTML = '<option value="">연결 안 함</option>' + list.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}${showSites() ? ` (${esc(m.siteId)})` : ''}</option>`).join('');
}

export function bindRecipeForm(close) {
  const form = $('#rf'); if (!form) return;
  fillMenus();
  if ($('#rf-site')) $('#rf-site').onchange = fillMenus;
  const e0 = editing();
  $('#rf-add-ing').onclick = () => { $('#rf-ings').insertAdjacentHTML('beforeend', ingRow()); };
  $('#rf-ings').onclick = (e) => { if (e.target.closest('[data-ing-del]')) { const rows = $$('.ing-row'); if (rows.length > 1) e.target.closest('.ing-row').remove(); } };
  $('#rf-cancel').onclick = close;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const err = (t) => { $('#rf-err').textContent = t; };
    const ingredients = $$('.ing-row').map((r) => ({ name: r.querySelector('.ing-name').value.trim(), quantity: r.querySelector('.ing-qty').value, unit: r.querySelector('.ing-unit').value.trim(), raw: r.dataset.raw || '' }))
      .filter((i) => i.name || i.quantity !== '' || i.unit);
    if (!$('#rf-name').value.trim()) return err('레시피명을 입력하세요.');
    if (!(Number($('#rf-base').value) > 0)) return err('기준 인분을 입력하세요.');
    if (!ingredients.length) return err('재료를 1개 이상 입력하세요.');
    const bad = ingredients.findIndex((i) => !i.name || (i.quantity === '' ? !i.raw : (!(Number(i.quantity) >= 0) || !i.unit)));
    if (bad >= 0) return err(`${bad + 1}번째 재료의 이름·수량·단위를 모두 입력하세요.`);
    err('');
    const btn = $('#rf-save'); btn.disabled = true; btn.textContent = '저장 중…';
    try {
      const body = {
        name: $('#rf-name').value.trim(), baseServings: Number($('#rf-base').value),
        ingredients: ingredients.map((i) => (i.quantity === '' ? { name: i.name, quantity: null, unit: '', raw: i.raw } : { name: i.name, quantity: Number(i.quantity), unit: i.unit })),
        steps: $('#rf-steps').value.split('\n').map((s) => s.trim()).filter(Boolean), notes: $('#rf-notes').value.trim()
      };
      if (e0) { await gate.call('recipeUpdate', { ...body, id: e0.id }); flash('레시피를 수정했어요.'); state.selectedRecipe = e0.id; await onChanged(e0.id); return; }
      const res = await gate.call('recipeCreate', { ...body, siteId: $('#rf-site').value, menuId: $('#rf-menu').value });
      flash('레시피를 추가했어요.');
      state.selectedRecipe = res.id; await onChanged(res.id);
    } catch (x) { err(x.message); btn.disabled = false; btn.textContent = '저장'; }
  };
}

/* ---------- 삭제 ---------- */
export function editBtnHTML(r) { return canDeleteRecipe(r) ? '<div class="row end"><button class="secondary small" id="r-edit" type="button">✏ 수정</button></div>' : ''; }
export function deleteBoxHTML(r) {
  if (!canDeleteRecipe(r)) return r.ownerSiteId ? '' : (isAdmin() ? '' : '<p class="hint">공통 레시피는 관리자만 삭제할 수 있어요.</p>');
  return `<section class="section"><h3>레시피 삭제</h3><p class="sub">삭제해도 30일 안에는 휴지통에서 복원할 수 있어요. 연결된 메뉴는 삭제되지 않고 “레시피 미연결”로 바뀝니다.</p>
  <label class="hint" for="rd-reason">삭제 사유(필수)</label><input id="rd-reason" class="search" maxlength="200" placeholder="예: 중복 등록"><div class="row end"><button class="danger" id="rd-go" type="button">삭제</button></div></section>`;
}
export function bindDelete(r) {
  const go = $('#rd-go'); if (!go) return;
  go.onclick = async () => {
    const reason = $('#rd-reason').value.trim();
    if (!reason) { flash('삭제 사유를 입력해 주세요.'); return; }
    if (!window.confirm(`“${r.name}” 레시피를 삭제할까요?`)) return;
    go.disabled = true;
    try { await gate.call('recipeDelete', { id: r.id, reason }); flash('삭제했어요. 휴지통에서 복원할 수 있어요.'); state.selectedRecipe = null; await onChanged(); }
    catch (e) { flash(`삭제 실패: ${e.message}`); go.disabled = false; }
  };
}

/* ---------- 휴지통 ---------- */
export async function trashHTML() {
  let list;
  try { list = (await gate.call('recipeTrash')).recipes || []; } catch (e) { return `<button class="back" data-back>← 레시피 목록</button><p class="empty">${esc(e.message)}</p>`; }
  const rows = list.map((t) => `<div class="log"><strong>${esc(t.name)}</strong> ${showSites() ? `<span class="badge">${esc(siteLabel(t.ownerSiteId))}</span>` : ''}
    <div class="sub">삭제 ${esc(fmtDate(t.deletedAt))}${isAdmin() ? ` · ${esc(t.deletedBy)}` : ''} · 사유: ${esc(t.deleteReason)}</div>
    ${t.canRestore ? `<button class="secondary small" data-restore="${esc(t.id)}" type="button">복원</button>` : '<div class="sub">30일이 지나 관리자만 복원할 수 있어요.</div>'}</div>`).join('');
  return `<button class="back" data-back>← 레시피 목록</button><h2>휴지통</h2><p class="sub">삭제한 레시피는 30일 동안 복원할 수 있어요.</p><div class="logs">${rows || '<p class="empty">휴지통이 비어 있어요.</p>'}</div>`;
}
export function bindTrash() {
  $$('[data-restore]').forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try { await gate.call('recipeRestore', { id: b.dataset.restore }); flash('복원했어요.'); await onChanged(b.dataset.restore); }
      catch (e) { flash(`복원 실패: ${e.message}`); b.disabled = false; }
    };
  });
}
