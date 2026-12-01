/**
 * 시연 모드용 가상 서버(메모리). 새로고침하면 사라지고 어디에도 저장되지 않는다.
 * 실제 서버의 규칙을 흉내 내어 화면 동작을 확인하는 용도다. 주소 끝에 #site 를 붙이면 사업장(DEMO-A) 계정으로 본다.
 */
import { DEMO_DATA } from './demo-data.js';
import { ApiError } from './api.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const db = { menus: clone(DEMO_DATA.menus), recipes: clone(DEMO_DATA.recipes), photos: [], blobs: {}, deleted: [] };
// 1x1 가상 사진(JPEG 대신 PNG) — 시연에서 실제 사진 대신 쓴다.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

export const demoUser = () => (location.hash === '#site'
  ? { userId: 'demo-a', displayName: '시연 사업장 계정', role: 'USER', siteScope: ['DEMO-A'] }
  : { userId: 'demo-admin', displayName: '시연 관리자', role: 'ADMIN', siteScope: ['*'] });

const fail = (code, msg) => { throw new ApiError(code, msg); };
const adm = () => demoUser().role === 'ADMIN';
const mine = (s) => adm() || (s && demoUser().siteScope.includes(s));
const wait = () => new Promise((r) => setTimeout(r, 120));

function view() {
  const u = demoUser();
  const seeM = (m) => adm() || u.siteScope.includes(m.siteId);
  const seeR = (r) => adm() || !r.ownerSiteId || u.siteScope.includes(r.ownerSiteId);
  const live = db.recipes.filter((r) => !db.deleted.includes(r.id));
  const menus = db.menus.filter(seeM).map((m) => {
    const r = live.find((x) => x.id === m.recipeCode && seeR(x));
    return { ...clone(m), recipe: r ? clone(r) : null };
  });
  return { mode: 'DEMO', user: clone(u), menus, recipes: clone(live.filter(seeR)), suggestions: clone(DEMO_DATA.suggestions) };
}

export async function call(action, p = {}) {
  await wait();
  const u = demoUser();
  switch (action) {
    case 'bootstrap': return view();
    case 'suggestion': return {};
    case 'photoList': {
      const m = db.menus.find((x) => x.id === p.menuId);
      if (!m || !(adm() || u.siteScope.includes(m.siteId))) fail('NOT_FOUND', '등록되지 않은 메뉴입니다.');
      return { photos: clone(db.photos.filter((x) => x.menuId === m.id)) };
    }
    case 'photoGet': return { id: p.id, variant: p.variant, mime: 'image/png', base64: db.blobs[p.id] || PNG };
    case 'photoUpload': {
      const m = db.menus.find((x) => x.id === p.menuId);
      if (!m || !(adm() || u.siteScope.includes(m.siteId))) fail('NOT_FOUND', '등록되지 않은 메뉴입니다.');
      const dup = db.photos.find((x) => x.id === p.id);
      if (dup) return { photo: clone(dup), already: true };
      if (p.kind === 'STANDARD' && !adm()) fail('FORBIDDEN', '기준 사진은 관리자만 올릴 수 있습니다.');
      if (p.kind === 'MEASURED' && !mine(m.siteId)) fail('FORBIDDEN', '본인 사업장 메뉴에만 실측 사진을 올릴 수 있습니다.');
      if (db.photos.filter((x) => x.menuId === m.id && x.kind === p.kind).length >= 3) fail('LIMIT', `메뉴당 ${p.kind === 'STANDARD' ? '기준' : '실측'} 사진은 최대 3장입니다.`);
      const photo = { id: p.id, menuId: m.id, siteId: m.siteId, kind: p.kind, caption: p.caption || '', takenAt: p.takenAt || '', createdAt: new Date().toISOString(), createdBy: u.userId };
      db.photos.push(photo); db.blobs[p.id] = p.thumbBase64;
      return { photo: clone(photo) };
    }
    case 'photoDelete': {
      const i = db.photos.findIndex((x) => x.id === p.id);
      if (i < 0) fail('NOT_FOUND', '사진을 찾을 수 없습니다.');
      const ph = db.photos[i];
      if (!(adm() || (ph.kind === 'MEASURED' && mine(ph.siteId)))) fail('FORBIDDEN', '삭제 권한이 없습니다.');
      db.photos.splice(i, 1); db.trashPhotos = (db.trashPhotos || []).concat(ph);
      return { id: p.id, deleted: true };
    }
    case 'photoRestore': {
      const t = (db.trashPhotos || []).find((x) => x.id === p.id);
      if (!t) fail('NOT_FOUND', '복원할 사진이 없습니다.');
      db.trashPhotos = db.trashPhotos.filter((x) => x !== t); db.photos.push(t);
      return { photo: clone(t) };
    }
    case 'recipeCreate': {
      let site = String(p.siteId || '').trim();
      if (!adm()) { site = site || u.siteScope[0]; if (!mine(site)) fail('FORBIDDEN', '본인 사업장의 레시피만 추가할 수 있습니다.'); }
      if (!p.name || !String(p.name).trim()) fail('INVALID_INPUT', '레시피명을 입력하세요.');
      const id = 'R-demo' + String(Date.now()).slice(-8);
      db.recipes.push({ id, name: String(p.name).trim(), ownerSite: site || '공통', ownerSiteId: site, createdBy: u.userId, createdAt: new Date().toISOString(), category: '분류 대기', baseServings: Number(p.baseServings), rawBasis: '', notes: p.notes || '', ingredients: clone(p.ingredients), steps: clone(p.steps || []) });
      if (p.menuId) { const m = db.menus.find((x) => x.id === p.menuId); if (m) m.recipeCode = id; }
      return { id, ownerSiteId: site, linkedMenuId: p.menuId || '' };
    }
    case 'recipeUpdate': {
      const r = db.recipes.find((x) => x.id === p.id && !db.deleted.includes(x.id));
      if (!r) fail('NOT_FOUND', '없는 레시피입니다.');
      if (!(adm() || (r.ownerSiteId && mine(r.ownerSiteId)))) fail('FORBIDDEN', '본인 사업장이 추가한 레시피만 수정할 수 있습니다. 공통 레시피는 관리자만 수정합니다.');
      if (!p.name || !String(p.name).trim()) fail('INVALID_INPUT', '레시피명을 입력하세요.');
      Object.assign(r, { name: String(p.name).trim(), baseServings: Number(p.baseServings), notes: p.notes || '', steps: clone(p.steps || []), ingredients: p.ingredients.map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit || '', raw: i.raw || '' })), updatedBy: u.userId, updatedAt: new Date().toISOString() });
      return { id: r.id, updated: true };
    }
    case 'recipeDelete': {
      const r = db.recipes.find((x) => x.id === p.id);
      if (!r) fail('NOT_FOUND', '없는 레시피입니다.');
      if (!(adm() || (r.ownerSiteId && mine(r.ownerSiteId)))) fail('FORBIDDEN', '본인 사업장이 추가한 레시피만 삭제할 수 있습니다. 공통 레시피는 관리자만 삭제합니다.');
      if (!String(p.reason || '').trim()) fail('INVALID_INPUT', '삭제 사유을(를) 입력하세요.');
      db.deleted.push(r.id); r.deletedAt = new Date().toISOString(); r.deletedBy = u.userId; r.deleteReason = p.reason;
      return { id: r.id, deleted: true };
    }
    case 'recipeRestore': {
      db.deleted = db.deleted.filter((x) => x !== p.id);
      return { id: p.id, restored: true };
    }
    case 'recipeTrash': {
      return { recipes: db.recipes.filter((r) => db.deleted.includes(r.id) && (adm() || (r.ownerSiteId && mine(r.ownerSiteId))))
        .map((r) => ({ id: r.id, name: r.name, ownerSiteId: r.ownerSiteId, deletedBy: r.deletedBy, deleteReason: r.deleteReason, deletedAt: r.deletedAt, canRestore: true })) };
    }
    default: return fail('NOT_FOUND', '시연 모드에서 지원하지 않는 기능입니다.');
  }
}
