/* 사진·레시피 추가/삭제(3.1) 시험 (합성 데이터 + 모의 Drive). 실행: node tests/test-photo-recipe.js */
const assert = require('assert'), crypto = require('crypto');
const { createGasEnv, syntheticTabs, seedUser } = require('./gas-sim');

const results = [];
function test(name, fn) { try { fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message]); } }

const PW = 'SynPass-2026x';
function freshEnv() {
  const env = createGasEnv({ tabs: syntheticTabs(), props: { SHEET_ID: 'SYN', ADMIN_USER_ID: 'syn.admin' } });
  env.run('setupV3'); env.run('setupPhotos');
  seedUser(env, { userId: 'syn.admin', password: PW, role: 'ADMIN', siteScope: '*' });
  seedUser(env, { userId: 'syn.a', password: PW, siteScope: 'SITE-A' });
  seedUser(env, { userId: 'syn.b', password: PW, siteScope: 'SITE-B' });
  // setupV3가 만든 PENDING 관리자 행 제거 → seed 관리자만 사용
  env.tabs.USERS.splice(1, 1);
  return env;
}
const tokens = {};
function tok(env, id) { const r = env.api('login', { userId: id, password: PW }); assert.ok(r.ok, JSON.stringify(r)); return r.data.token; }
function img(kind, n) {
  const head = kind === 'png' ? [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] : kind === 'webp' ? [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50] : [0xFF, 0xD8, 0xFF, 0xE0];
  const b = Buffer.alloc(n, 7); Buffer.from(head).copy(b); return b.toString('base64');
}
let seq = 0; const pid = () => 'photo' + String(++seq).padStart(14, '0');
function upload(env, t, over = {}) {
  return env.api('photoUpload', Object.assign({ id: pid(), menuId: 'SYN-A1', kind: 'MEASURED', caption: '시험', imageBase64: img('jpeg', 2000), thumbBase64: img('jpeg', 500) }, over), t);
}
const REC = { name: '합성 신규 레시피', baseServings: 50, ingredients: [{ name: '재료 다', quantity: 5, unit: 'kg' }], steps: ['볶는다'] };
const recipeRow = (env, id) => { const t = env.tabs.RECIPES, h = t[0]; const r = t.find((x, i) => i && x[h.indexOf('id')] === id); return r && Object.fromEntries(h.map((k, i) => [k, r[i]])); };
const photoRows = (env) => { const t = env.tabs.PHOTOS, h = t[0]; return t.slice(1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const photoFileCount = (env) => Array.from(env.drive.files.values()).filter((f) => f.bytes).length;

test('setupPhotos: PHOTOS 탭·레시피 열·비공개 폴더 생성, 재실행 안전, 기존 데이터 불변', () => {
  const env = createGasEnv({ tabs: syntheticTabs(), props: { SHEET_ID: 'S' } });
  const snap = () => JSON.stringify(env.tabs.PORTIONS) + JSON.stringify(env.tabs.RECIPES.slice(1).map((r) => r.slice(0, 12)));
  const before = snap();
  env.run('setupPhotos'); const folder = env.props.PHOTO_FOLDER_ID; env.run('setupPhotos');
  assert.ok(env.tabs.PHOTOS && folder, '탭·폴더 생성'); assert.strictEqual(env.props.PHOTO_FOLDER_ID, folder, '폴더는 한 번만 생성');
  ['ownerSiteId', 'deletedAt', 'deleteReason'].forEach((c) => assert.strictEqual(env.tabs.RECIPES[0].filter((x) => x === c).length, 1));
  assert.strictEqual(snap(), before, '기존 메뉴·레시피 데이터 불변');
  assert.strictEqual(env.drive.files.size, 1, '폴더 1개만');
});

test('레시피 추가: 사업장은 본인 사업장 소유로 저장, 다른 사업장·타 사업장 메뉴 연결은 차단', () => {
  const env = freshEnv(), a = tok(env, 'syn.a');
  const r = env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC), a);
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(recipeRow(env, r.data.id).ownerSiteId, 'SITE-A');
  assert.strictEqual(recipeRow(env, r.data.id).createdBy, 'syn.a');
  assert.strictEqual(env.api('recipeCreate', Object.assign({ siteId: 'SITE-B' }, REC), a).code, 'FORBIDDEN');
  assert.strictEqual(env.api('recipeCreate', Object.assign({ siteId: 'SITE-A', menuId: 'SYN-B1' }, REC), a).code, 'NOT_FOUND');
  assert.strictEqual(env.api('recipeCreate', Object.assign({ siteId: 'SITE-A', menuId: 'SYN-U1' }, REC), a).code, 'NOT_FOUND');
  const l = env.api('recipeCreate', Object.assign({ menuId: 'SYN-A1' }, REC), a);
  assert.ok(l.ok, JSON.stringify(l));
  const menu = env.api('bootstrap', {}, a).data.menus.find((m) => m.id === 'SYN-A1');
  assert.strictEqual(menu.recipe.id, l.data.id, '새 레시피가 우선 연결');
});

test('레시피 열람 범위: 사업장이 추가한 레시피는 그 사업장과 관리자만, 공통은 전체', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), b = tok(env, 'syn.b'), ad = tok(env, 'syn.admin');
  const ida = env.api('recipeCreate', Object.assign({ siteId: 'SITE-A', menuId: 'SYN-A1' }, REC), a).data.id;
  const ids = (t) => env.api('bootstrap', {}, t).data.recipes.map((r) => r.id);
  assert.ok(ids(a).includes(ida) && ids(a).includes('SYN-R1'), 'A: 본인 + 공통');
  assert.ok(!ids(b).includes(ida) && ids(b).includes('SYN-R1'), 'B: 타 사업장 레시피 숨김, 공통은 보임');
  assert.ok(ids(ad).includes(ida), '관리자: 전체');
  assert.strictEqual(env.api('bootstrap', {}, b).data.stats.recipeCount, 2, '건수도 보이는 범위 기준');
  env.api('recipeCreate', Object.assign({ siteId: 'SITE-B', menuId: 'SYN-B1' }, REC), b);
  const ida2 = env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC, { name: 'A 전용 2' }), a).data.id;
  assert.ok(!ids(b).includes(ida2));
  // 관리자가 B 메뉴에 A 소유 레시피를 연결해 둔 경우: B 화면에서는 연결 표시도 숨김
  const t = env.tabs.PORTIONS, h = t[0]; t.find((r) => r[0] === 'SYN-B1')[h.indexOf('recipeLinksJson')] = JSON.stringify([ida]);
  env.clearCache();
  assert.strictEqual(env.api('bootstrap', {}, b).data.menus.find((m) => m.id === 'SYN-B1').recipe, null);
});

test('레시피 추가 입력 검증: 이름·인분·재료·단계·수식 주입', () => {
  const env = freshEnv(), a = tok(env, 'syn.a');
  const bad = (o, msg) => assert.strictEqual(env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC, o), a).code, 'INVALID_INPUT', msg);
  bad({ name: '' }, 'name'); bad({ name: 'x'.repeat(81) }, 'name long'); bad({ baseServings: 0 }, 'base'); bad({ baseServings: 'abc' }, 'base nan');
  bad({ ingredients: [] }, 'no ing'); bad({ ingredients: [{ name: 'a', quantity: -1, unit: 'g' }] }, 'neg'); bad({ ingredients: [{ name: 'a', quantity: 1, unit: '' }] }, 'unit');
  bad({ ingredients: Array(101).fill({ name: 'a', quantity: 1, unit: 'g' }) }, '101'); bad({ steps: Array(51).fill('x') }, 'steps');
  const f = env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC, { name: '=HYPERLINK("x")' }), a);
  assert.ok(f.ok); assert.ok(String(env.tabs.RECIPES.find((r) => r[0] === f.data.id)[env.tabs.RECIPES[0].indexOf('name')]).startsWith('=HYPERLINK'), '시트에는 텍스트로 저장');
  assert.strictEqual(env.api('recipeCreate', REC, tok(env, 'syn.b')).ok, true, '범위가 1개인 계정은 siteId 생략 가능');
});

test('레시피 삭제: 본인 소유만, 사유 필수, 공통·타 사업장 불가, 메뉴 유지, 관리자는 전체', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), b = tok(env, 'syn.b'), ad = tok(env, 'syn.admin');
  const id = env.api('recipeCreate', Object.assign({ menuId: 'SYN-A1' }, REC), a).data.id;
  assert.strictEqual(env.api('recipeDelete', { id, reason: '' }, a).code, 'INVALID_INPUT');
  assert.strictEqual(env.api('recipeDelete', { id, reason: '사유' }, b).code, 'FORBIDDEN');
  assert.strictEqual(env.api('recipeDelete', { id: 'SYN-R1', reason: '사유' }, a).code, 'FORBIDDEN', '공통(기존) 레시피는 사업장 삭제 불가');
  assert.strictEqual(env.api('recipeDelete', { id: 'NOPE', reason: '사유' }, a).code, 'NOT_FOUND');
  env.api('bootstrap', {}, a); // 캐시를 먼저 채워 둔다
  assert.ok(env.api('recipeDelete', { id, reason: '중복 등록' }, a).ok);
  const row = recipeRow(env, id); assert.strictEqual(row.deleteReason, '중복 등록'); assert.strictEqual(row.deletedBy, 'syn.a'); assert.ok(row.deletedAt);
  const boot = env.api('bootstrap', {}, a).data;
  assert.ok(!boot.recipes.some((r) => r.id === id), '목록에서 즉시 제외(캐시 무효화)');
  assert.strictEqual(boot.menus.find((m) => m.id === 'SYN-A1').recipe.id, 'SYN-R1', '메뉴는 남고, 삭제된 레시피 대신 이전 연결 레시피가 보임');
  const id2 = env.api('recipeCreate', Object.assign({ menuId: 'SYN-U1' }, REC), ad).data.id;
  env.api('recipeDelete', { id: id2, reason: '연결 해제 확인' }, ad);
  assert.strictEqual(env.api('bootstrap', {}, ad).data.menus.find((m) => m.id === 'SYN-U1').recipe, null, '다른 연결이 없으면 미연결');
  assert.ok(env.api('recipeDelete', { id, reason: '재시도' }, a).data.already, '재전송 안전');
  assert.ok(env.api('recipeDelete', { id: 'SYN-R1', reason: '관리자 정리' }, ad).ok, '관리자는 공통 레시피도 삭제');
});

test('레시피 수정: 본인 소유만, 공통은 관리자만, 소유·연결 불변, 원문 계량 유지, 입력 검증, 캐시 즉시 반영', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), b = tok(env, 'syn.b'), ad = tok(env, 'syn.admin');
  const id = env.api('recipeCreate', Object.assign({ siteId: 'SITE-A', menuId: 'SYN-A1' }, REC), a).data.id;
  const edit = Object.assign({ id }, REC, { name: '수정된 이름', baseServings: 80, ingredients: [{ name: '재료 라', quantity: 7, unit: 'kg' }, { name: '양념', quantity: null, unit: '', raw: '적당량' }], steps: ['굽는다', '담는다'], notes: '메모' });
  env.api('bootstrap', {}, a); // 캐시 채움
  assert.strictEqual(env.api('recipeUpdate', edit, b).code, 'FORBIDDEN', '다른 사업장 불가');
  assert.strictEqual(env.api('recipeUpdate', Object.assign({}, edit, { id: 'SYN-R1' }), a).code, 'FORBIDDEN', '공통은 사업장 불가');
  assert.strictEqual(env.api('recipeUpdate', Object.assign({}, edit, { id: 'NOPE' }), a).code, 'NOT_FOUND');
  assert.strictEqual(env.api('recipeUpdate', Object.assign({}, edit, { name: '' }), a).code, 'INVALID_INPUT');
  assert.strictEqual(env.api('recipeUpdate', Object.assign({}, edit, { baseServings: 0 }), a).code, 'INVALID_INPUT');
  assert.strictEqual(env.api('recipeUpdate', Object.assign({}, edit, { ingredients: [] }), a).code, 'INVALID_INPUT');
  assert.strictEqual(env.api('recipeUpdate', Object.assign({}, edit, { ingredients: [{ name: 'x', quantity: null, unit: '' }] }), a).code, 'INVALID_INPUT', '원문도 수량도 없으면 거부');
  assert.ok(env.api('recipeUpdate', Object.assign({}, edit, { ownerSiteId: 'SITE-B', siteId: 'SITE-B' }), a).ok);
  const row = recipeRow(env, id);
  assert.strictEqual(row.ownerSiteId, 'SITE-A', '소유 사업장은 바뀌지 않음'); assert.strictEqual(row.name, '수정된 이름');
  assert.strictEqual(row.updatedBy, 'syn.a'); assert.ok(row.updatedAt);
  const boot = env.api('bootstrap', {}, a).data;
  const rec = boot.recipes.find((r) => r.id === id);
  assert.strictEqual(rec.baseServings, 80); assert.deepStrictEqual(rec.steps, ['굽는다', '담는다']);
  assert.strictEqual(rec.ingredients[1].raw, '적당량'); assert.strictEqual(rec.ingredients[1].quantity, null);
  assert.strictEqual(boot.menus.find((m) => m.id === 'SYN-A1').recipe.name, '수정된 이름', '메뉴 연결 유지·즉시 반영');
  assert.ok(env.api('recipeUpdate', Object.assign({}, edit, { id: 'SYN-R1', name: '관리자 수정' }), ad).ok, '관리자는 공통도 수정');
  env.api('recipeDelete', { id, reason: '시험' }, a);
  assert.strictEqual(env.api('recipeUpdate', edit, a).code, 'NOT_FOUND', '삭제된 레시피는 수정 불가');
  assert.ok(/RECIPE_UPDATE/.test(JSON.stringify(env.tabs.AUDIT_LOG || env.tabs)), '감사 기록');
});

test('레시피 복원: 삭제 목록은 본인 사업장만, 30일 지나면 사업장 불가·관리자 가능', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), b = tok(env, 'syn.b'), ad = tok(env, 'syn.admin');
  const id = env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC), a).data.id;
  env.api('recipeDelete', { id, reason: '시험' }, a);
  assert.strictEqual(env.api('recipeTrash', {}, a).data.recipes.length, 1);
  assert.strictEqual(env.api('recipeTrash', {}, b).data.recipes.length, 0, '타 사업장에는 보이지 않음');
  assert.strictEqual(env.api('recipeRestore', { id }, b).code, 'FORBIDDEN');
  const h = env.tabs.RECIPES[0], r = env.tabs.RECIPES.find((x) => x[0] === id);
  r[h.indexOf('deletedAt')] = new Date(Date.now() - 31 * 86400000);
  assert.strictEqual(env.api('recipeRestore', { id }, a).code, 'EXPIRED');
  assert.ok(env.api('recipeRestore', { id }, ad).ok);
  assert.ok(env.api('bootstrap', {}, a).data.recipes.some((x) => x.id === id));
  assert.ok(env.api('recipeDelete', { id, reason: '다시' }, a).ok);
  r[h.indexOf('deletedAt')] = new Date(Date.now() - 2 * 86400000);
  assert.ok(env.api('recipeRestore', { id }, a).ok, '30일 안에는 본인 복원');
});

test('레시피 추가·삭제 전에는 로그인 필수, 변경 이력(AUDIT_LOG)에 비밀값 없음', () => {
  const env = freshEnv(), a = tok(env, 'syn.a');
  assert.strictEqual(env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC), 'x'.repeat(40)).code, 'AUTH_REQUIRED');
  env.api('recipeCreate', Object.assign({ siteId: 'SITE-A' }, REC), a);
  const audit = JSON.stringify(env.tabs.AUDIT_LOG);
  assert.ok(audit.includes('RECIPE_CREATE')); assert.ok(!audit.includes(PW)); assert.ok(!audit.includes(a));
});

test('사진 업로드: 권한(STANDARD 관리자만, MEASURED 본인 사업장), 형식·크기·개수 제한', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), b = tok(env, 'syn.b'), ad = tok(env, 'syn.admin');
  assert.strictEqual(upload(env, a, { kind: 'STANDARD' }).code, 'FORBIDDEN', '사업장은 기준 사진 불가');
  assert.strictEqual(upload(env, b).code, 'NOT_FOUND', '타 사업장 메뉴는 존재도 숨김');
  assert.strictEqual(upload(env, a, { menuId: 'SYN-U1' }).code, 'NOT_FOUND');
  assert.ok(upload(env, ad, { kind: 'STANDARD' }).ok);
  assert.ok(upload(env, ad, { kind: 'MEASURED' }).ok, '관리자는 실측도 가능');
  assert.strictEqual(upload(env, a, { imageBase64: Buffer.from('<svg onload=1>').toString('base64') + '=='.slice(0, 0) }).code, 'INVALID_INPUT');
  assert.strictEqual(upload(env, a, { imageBase64: Buffer.from('GIF89a'.padEnd(100, 'x')).toString('base64') }).code, 'INVALID_INPUT', 'GIF 등 허용 외 형식');
  assert.strictEqual(upload(env, a, { imageBase64: img('jpeg', 300001) }).code, 'INVALID_INPUT', '원본 크기 초과');
  assert.strictEqual(upload(env, a, { thumbBase64: img('jpeg', 40001) }).code, 'INVALID_INPUT', '썸네일 크기 초과');
  assert.strictEqual(upload(env, a, { id: 'short' }).code, 'INVALID_INPUT');
  assert.strictEqual(upload(env, a, { takenAt: '2026-13-40' }).code, 'INVALID_INPUT');
  assert.ok(upload(env, a, { imageBase64: img('png', 800), thumbBase64: img('webp', 300) }).ok, 'PNG/WebP 허용');
  assert.ok(upload(env, a).ok);
  assert.strictEqual(upload(env, a).code, 'LIMIT', '메뉴당 실측 3장(관리자 1 + 사업장 2는 별개 사용자지만 같은 메뉴 합계)');
});

test('사진: 파일 ID는 어떤 응답에도 없고, 모든 Drive 생성·삭제는 락 밖에서 실행', () => {
  const env = freshEnv(), a = tok(env, 'syn.a');
  const u = upload(env, a); assert.ok(u.ok);
  const ids = Array.from(env.drive.files.keys());
  const all = JSON.stringify([u, env.api('photoList', { menuId: 'SYN-A1' }, a), env.api('bootstrap', {}, a), env.api('recipeTrash', {}, a)]);
  ids.forEach((id) => assert.ok(!all.includes(id), '파일 ID 노출 없음'));
  assert.ok(env.drive.calls.length >= 2); env.drive.calls.forEach((c) => assert.strictEqual(c[2], 0, c[0] + ' 은 락 밖에서'));
  assert.ok(upload(env, a, { id: u.data.photo.id }).data.already, '같은 id 재전송은 중복 없이 기존 결과');
  assert.strictEqual(photoRows(env).length, 1); assert.strictEqual(photoFileCount(env), 2, '재전송 때 만든 파일도 정리됨');
  assert.strictEqual(upload(env, tok(env, 'syn.admin'), { id: u.data.photo.id }).code, 'CONFLICT', '다른 계정의 같은 id 거부');
});

test('동시 업로드: 사전 확인 뒤 같은 id가 먼저 저장되면 락 안 재확인으로 중복 없이 기존 결과, 새 파일 정리', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), id = pid(), origCreate = env.ctx.driveCreate_, origAppend = env.ctx.appendMapped_;
  let injected = false;
  env.ctx.driveCreate_ = (n, m, b) => {
    const fid = origCreate(n, m, b);
    if (!injected) { injected = true; origAppend(env.run('db_'), 'PHOTOS', { id, menuId: 'SYN-A1', siteId: 'SITE-A', kind: 'MEASURED', fileId: 'EXISTING', thumbFileId: 'EXISTING-T', createdBy: 'syn.a', status: 'ACTIVE', createdAt: new Date() }); }
    return fid;
  };
  const r = upload(env, a, { id });
  assert.ok(r.ok && r.data.already, JSON.stringify(r)); assert.strictEqual(photoRows(env).length, 1, '중복 행 없음'); assert.strictEqual(photoFileCount(env), 0, '새로 만든 파일 정리');
});

test('사진 열람: 권한 있는 계정만 photoGet, 형식은 파일 내용 기준', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), b = tok(env, 'syn.b'), ad = tok(env, 'syn.admin');
  const id = upload(env, a, { imageBase64: img('png', 900), thumbBase64: img('png', 200) }).data.photo.id;
  const g = env.api('photoGet', { id, variant: 'original' }, a);
  assert.ok(g.ok); assert.strictEqual(g.data.mime, 'image/png'); assert.strictEqual(Buffer.from(g.data.base64, 'base64').length, 900);
  assert.strictEqual(env.api('photoGet', { id }, a).data.base64.length > 0, true);
  assert.ok(env.api('photoGet', { id }, ad).ok, '관리자 열람');
  assert.strictEqual(env.api('photoGet', { id }, b).code, 'NOT_FOUND', '타 사업장 열람 차단');
  assert.strictEqual(env.api('photoList', { menuId: 'SYN-A1' }, b).code, 'NOT_FOUND');
  assert.strictEqual(env.api('photoGet', { id, variant: 'raw' }, a).code, 'INVALID_INPUT');
  assert.strictEqual(env.api('photoGet', { id: 'none' }, a).code, 'NOT_FOUND');
});

test('기준 사진(STANDARD)은 그 메뉴를 보는 모든 계정이 열람하고 관리자만 삭제', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), ad = tok(env, 'syn.admin');
  const id = upload(env, ad, { kind: 'STANDARD' }).data.photo.id;
  assert.ok(env.api('photoGet', { id }, a).ok); assert.strictEqual(env.api('photoList', { menuId: 'SYN-A1' }, a).data.photos.length, 1);
  assert.strictEqual(env.api('photoDelete', { id }, a).code, 'FORBIDDEN');
  assert.ok(env.api('photoDelete', { id }, ad).ok);
});

test('업로드 롤백: 락 획득·시트 기록 실패 시 방금 만든 Drive 파일 삭제', () => {
  const env = freshEnv(), a = tok(env, 'syn.a');
  const orig = env.ctx.appendMapped_;
  env.ctx.appendMapped_ = (db, name, obj) => { if (name === 'PHOTOS') throw new Error('sheet down'); return orig(db, name, obj); };
  const r = upload(env, a); assert.strictEqual(r.code, 'SERVER_ERROR');
  assert.strictEqual(photoFileCount(env), 0, '고아 파일 없음'); assert.strictEqual(photoRows(env).length, 0);
  env.ctx.appendMapped_ = orig;
  const e2 = freshEnv(), a2 = tok(e2, 'syn.a');
  e2.drive.createFail = 2; // 폴더(1) + 원본(2)까지 성공, 썸네일 생성 실패
  assert.strictEqual(upload(e2, a2).code, 'SERVER_ERROR'); assert.strictEqual(photoFileCount(e2), 0, '원본만 만들어진 경우도 정리');
});

test('애매한 실패(시트 기록은 됐는데 오류): 파일 보존, 같은 id 재시도 시 기존 결과', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), orig = env.ctx.appendMapped_, id = pid();
  env.ctx.appendMapped_ = (db, name, obj) => { orig(db, name, obj); if (name === 'PHOTOS') throw new Error('timeout after write'); };
  const r = upload(env, a, { id });
  assert.ok(r.ok && r.data.already, JSON.stringify(r));
  assert.strictEqual(photoFileCount(env), 2, '파일 보존'); assert.strictEqual(photoRows(env).length, 1);
  env.ctx.appendMapped_ = orig;
  assert.ok(upload(env, a, { id }).data.already); assert.strictEqual(photoRows(env).length, 1);
});

test('사진 삭제·복원·정리: 소프트 삭제, 30일 후 사업장 복원 불가, cleanupPhotos가 파일·고아 정리', () => {
  const env = freshEnv(), a = tok(env, 'syn.a'), ad = tok(env, 'syn.admin'), b = tok(env, 'syn.b');
  const id = upload(env, a).data.photo.id;
  assert.strictEqual(env.api('photoDelete', { id }, b).code, 'NOT_FOUND');
  assert.ok(env.api('photoDelete', { id }, a).ok);
  assert.strictEqual(env.api('photoGet', { id }, a).code, 'NOT_FOUND'); assert.strictEqual(env.api('photoList', { menuId: 'SYN-A1' }, a).data.photos.length, 0);
  assert.ok(env.api('photoRestore', { id }, a).ok); assert.ok(env.api('photoGet', { id }, a).ok);
  env.api('photoDelete', { id }, a);
  const h = env.tabs.PHOTOS[0], row = env.tabs.PHOTOS[1];
  row[h.indexOf('deletedAt')] = new Date(Date.now() - 31 * 86400000);
  assert.strictEqual(env.api('photoRestore', { id }, a).code, 'EXPIRED');
  // 고아: 폴더에 있으나 시트가 모르는 파일 — 오래된 것만 삭제, 새 것은 보호
  const folder = env.props.PHOTO_FOLDER_ID;
  const old = env.ctx.Drive.Files.create({ name: 'old', parents: [folder] }, { getBytes: () => [1] }), fresh = env.ctx.Drive.Files.create({ name: 'new', parents: [folder] }, { getBytes: () => [1] });
  env.drive.files.get(old.id).createdTime = new Date(Date.now() - 2 * 3600000).toISOString();
  const out = env.run('cleanupPhotos');
  assert.strictEqual(out.purgedRows, 1); assert.ok(!env.drive.files.has(old.id)); assert.ok(env.drive.files.has(fresh.id), '진행 중 업로드 보호(60분 유예)');
  assert.strictEqual(photoRows(env)[0].status, 'PURGED'); assert.strictEqual(photoRows(env)[0].fileId, '');
  assert.strictEqual(env.api('photoRestore', { id }, ad).code, 'EXPIRED', '정리된 사진은 관리자도 복원 불가');
  env.drive.calls.forEach((c) => assert.strictEqual(c[2], 0, '정리의 Drive 삭제도 락 밖'));
});

test('본문 크기: 사진 업로드만 큰 본문 허용, 그 외 요청은 20000자 한도 유지', () => {
  const env = freshEnv(), a = tok(env, 'syn.a');
  assert.strictEqual(env.api('suggestion', { menuId: 'SYN-A1', message: 'x'.repeat(21000) }, a).code, 'BAD_REQUEST');
  assert.strictEqual(env.raw(JSON.stringify({ action: 'photoUpload', payload: { pad: 'x'.repeat(600000) }, token: a })).code, 'BAD_REQUEST');
  const big = env.api('photoUpload', { id: pid(), menuId: 'SYN-A1', kind: 'MEASURED', imageBase64: img('jpeg', 299000), thumbBase64: img('jpeg', 39000) }, a);
  assert.ok(big.ok, JSON.stringify(big));
});

test('PHOTOS 탭이 없는 기존 배포: 기존 기능은 정상, 사진 요청만 안전하게 거부', () => {
  const env = createGasEnv({ tabs: syntheticTabs(), props: { SHEET_ID: 'S', ADMIN_USER_ID: 'x' } });
  env.run('setupV3'); seedUser(env, { userId: 'syn.a', password: PW, siteScope: 'SITE-A' });
  const t = env.api('login', { userId: 'syn.a', password: PW }).data.token;
  assert.ok(env.api('bootstrap', {}, t).ok);
  assert.strictEqual(env.api('photoList', { menuId: 'SYN-A1' }, t).code, 'CONFIG_ERROR');
  assert.strictEqual(env.api('photoUpload', { id: pid(), menuId: 'SYN-A1', kind: 'MEASURED', imageBase64: img('jpeg', 100), thumbBase64: img('jpeg', 50) }, t).code, 'CONFIG_ERROR');
});

test('photoSelfTest: Drive 생성→읽기→삭제 왕복, 남는 파일 없음', () => {
  const env = freshEnv();
  const out = env.run('photoSelfTest'); assert.strictEqual(out.ok, true); assert.strictEqual(photoFileCount(env), 0);
});

results.forEach(([s, n, m]) => console.log(`${s}  ${n}${m ? '\n      ' + m : ''}`));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n사진·레시피 시험: ${results.length - failed} PASS / ${failed} FAIL`);
process.exitCode = failed ? 1 : 0;
