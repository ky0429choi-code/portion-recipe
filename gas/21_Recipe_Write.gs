/**
 * 레시피 추가·삭제(3.1). 사업장 계정은 "본인 사업장 소유(ownerSiteId)" 레시피만 추가·삭제·복원한다.
 *  - 관리자: 모든 레시피(공통 포함). 공통 레시피 = ownerSiteId가 빈 레시피(기존 자료 전부).
 *  - 삭제는 소프트 삭제: 행은 남기고 deletedAt/deletedBy/deleteReason만 기록 → 목록에서 빠지고 30일 안에 복원 가능.
 *  - 메뉴(PORTIONS)는 지우지 않는다. 삭제된 레시피를 가리키던 메뉴는 '레시피 미연결' 상태로 보인다.
 *  - 모든 변경은 스크립트 락 안에서 하고, 끝나면 업무 데이터 캐시를 지운다. 변경 내용은 AUDIT_LOG에 남는다(비밀값 없음).
 */
function ownsSite_(ctx, siteId) {
  if (ctx.role === ROLES.ADMIN) return true;
  var s = str_(siteId).trim();
  return s !== '' && ctx.siteScope.indexOf(s) >= 0;
}

function cleanText_(v, max, label, required) {
  var s = str_(v).trim();
  if (required && !s) throw apiError_('INVALID_INPUT', label + '을(를) 입력하세요.');
  if (s.length > max) throw apiError_('INVALID_INPUT', label + '은(는) ' + max + '자 이하로 입력하세요.');
  return s;
}

function cleanIngredients_(v, allowRaw) {
  if (!Array.isArray(v) || !v.length) throw apiError_('INVALID_INPUT', '재료를 1개 이상 입력하세요.');
  if (v.length > RECIPE_RULES.INGREDIENTS) throw apiError_('INVALID_INPUT', '재료는 ' + RECIPE_RULES.INGREDIENTS + '개 이하입니다.');
  return v.map(function (i, idx) {
    if (!i || typeof i !== 'object') throw apiError_('INVALID_INPUT', (idx + 1) + '번째 재료 형식이 올바르지 않습니다.');
    if (allowRaw && (i.quantity === null || i.quantity === undefined || i.quantity === '') && str_(i.raw).trim()) {
      // 원문 계량만 있는 기존 재료(수량 미확인)는 원문 그대로 유지한다.
      return { name: cleanText_(i.name, RECIPE_RULES.ING_NAME, (idx + 1) + '번째 재료명', true), quantity: null, unit: '',
        raw: cleanText_(i.raw, 100, (idx + 1) + '번째 재료 원문', false), conversionStatus: '', issues: [] };
    }
    var q = num_(i.quantity);
    if (q === null || q < 0 || q > 1000000) throw apiError_('INVALID_INPUT', (idx + 1) + '번째 재료 수량을 확인하세요.');
    return {
      name: cleanText_(i.name, RECIPE_RULES.ING_NAME, (idx + 1) + '번째 재료명', true),
      quantity: q, unit: cleanText_(i.unit, RECIPE_RULES.UNIT, (idx + 1) + '번째 재료 단위', true),
      raw: '', conversionStatus: '', issues: []
    };
  });
}

function cleanSteps_(v) {
  if (v === undefined || v === null || v === '') return [];
  if (!Array.isArray(v) || v.length > RECIPE_RULES.STEPS) throw apiError_('INVALID_INPUT', '조리 순서는 ' + RECIPE_RULES.STEPS + '단계 이하입니다.');
  return v.map(function (s, i) { return cleanText_(s, RECIPE_RULES.STEP_LEN, (i + 1) + '번째 조리 순서', true); });
}

function recipeTable_(db) {
  ensureColumns_(sheet_(db, DB_TAB.recipes), RECIPE_EXTRA_COLUMNS);
  return readTable_(db, DB_TAB.recipes, 0);
}

function findRecipeRow_(table, id) {
  for (var i = 0; i < table.rows.length; i++) if (str_(table.rows[i].id) === id) return table.rows[i];
  return null;
}

function recipeId_() { return 'R-' + Utilities.getUuid().replace(/-/g, '').slice(0, 16); }

function apiRecipeCreate_(db, p, ctx) {
  var name = cleanText_(p.name, RECIPE_RULES.NAME, '레시피명', true);
  var base = num_(p.baseServings);
  if (base === null || base <= 0 || base > 100000) throw apiError_('INVALID_INPUT', '기준 인분을 확인하세요.');
  var ingredients = cleanIngredients_(p.ingredients), steps = cleanSteps_(p.steps);
  var notes = cleanText_(p.notes, RECIPE_RULES.NOTES, '메모', false);
  var site = str_(p.siteId).trim();
  if (ctx.role === ROLES.ADMIN) {
    if (site && !/^[A-Za-z0-9_-]{1,40}$/.test(site)) throw apiError_('INVALID_INPUT', '사업장 형식이 올바르지 않습니다.');
  } else {
    if (!site && ctx.siteScope.length === 1 && ctx.siteScope[0] !== '*') site = ctx.siteScope[0];
    if (!ownsSite_(ctx, site)) throw apiError_('FORBIDDEN', '본인 사업장의 레시피만 추가할 수 있습니다.');
  }
  var menuId = str_(p.menuId).trim();

  return withLock_(function () {
    var table = recipeTable_(db);
    if (table.rows.length >= MAX_ROWS) throw apiError_('LIMIT', '레시피가 최대 ' + MAX_ROWS + '건에 도달했습니다. 관리자에게 문의하세요.');
    var menuRow = null, menuTable = null;
    if (menuId) {
      menuTable = readTable_(db, DB_TAB.portions);
      menuRow = menuTable.rows.filter(function (m) { return str_(m.id) === menuId; })[0];
      if (!menuRow || !canSeeSite_(ctx, menuRow.siteId)) throw apiError_('NOT_FOUND', '등록되지 않은 메뉴입니다.');
      if (!ownsSite_(ctx, menuRow.siteId)) throw apiError_('FORBIDDEN', '본인 사업장 메뉴에만 연결할 수 있습니다.');
    }
    var id = recipeId_(), now = new Date();
    appendMapped_(db, DB_TAB.recipes, {
      id: id, name: name, ownerSite: site || '공통', ownerSiteId: site, createdBy: ctx.userId, createdAt: now,
      kind: 'menu', category: '분류 대기', cuisines: '', baseServings: base, rawBasis: '',
      ingredientsJson: JSON.stringify(ingredients), stepsJson: JSON.stringify(steps), notes: notes, issuesJson: '[]'
    });
    if (menuRow) {
      var links = jsonArr_(menuRow.recipeLinksJson).map(str_).filter(function (x) { return x !== id; });
      updateRow_(menuTable, menuRow, { recipeLinksJson: JSON.stringify([id].concat(links)) });
    }
    audit_(db, ctx.userId, 'RECIPE_CREATE', id, '레시피 추가' + (menuId ? ' · 메뉴 연결' : ''));
    cacheDelBig_('data');
    return { id: id, ownerSiteId: site, linkedMenuId: menuId };
  });
}

/** 레시피 수정: 이름·기준 인분·재료·조리 순서·메모. 소유 사업장·연결 메뉴·분류는 바꾸지 않는다. 삭제 권한과 같은 규칙. */
function apiRecipeUpdate_(db, p, ctx) {
  var id = str_(p.id).trim();
  if (!id) throw apiError_('INVALID_INPUT', '레시피를 지정하세요.');
  var name = cleanText_(p.name, RECIPE_RULES.NAME, '레시피명', true);
  var base = num_(p.baseServings);
  if (base === null || base <= 0 || base > 100000) throw apiError_('INVALID_INPUT', '기준 인분을 확인하세요.');
  var ingredients = cleanIngredients_(p.ingredients, true), steps = cleanSteps_(p.steps);
  var notes = cleanText_(p.notes, RECIPE_RULES.NOTES, '메모', false);
  return withLock_(function () {
    var table = recipeTable_(db), r = findRecipeRow_(table, id);
    if (!r || isDeletedRecipe_(r)) throw apiError_('NOT_FOUND', '없는 레시피입니다.');
    if (!ownsSite_(ctx, r.ownerSiteId))
      throw apiError_('FORBIDDEN', ctx.role === ROLES.ADMIN ? '권한이 없습니다.' : '본인 사업장이 추가한 레시피만 수정할 수 있습니다. 공통 레시피는 관리자만 수정합니다.');
    updateRow_(table, r, { name: name, baseServings: base, ingredientsJson: JSON.stringify(ingredients), stepsJson: JSON.stringify(steps), notes: notes, updatedAt: new Date(), updatedBy: ctx.userId });
    audit_(db, ctx.userId, 'RECIPE_UPDATE', id, '레시피 수정');
    cacheDelBig_('data');
    return { id: id, updated: true };
  });
}

function apiRecipeDelete_(db, p, ctx) {
  var id = str_(p.id).trim();
  var reason = cleanText_(p.reason, RECIPE_RULES.REASON, '삭제 사유', true);
  if (!id) throw apiError_('INVALID_INPUT', '레시피를 지정하세요.');
  return withLock_(function () {
    var table = recipeTable_(db), r = findRecipeRow_(table, id);
    if (!r) throw apiError_('NOT_FOUND', '없는 레시피입니다.');
    if (isDeletedRecipe_(r)) return { id: id, deleted: true, already: true };
    if (!ownsSite_(ctx, r.ownerSiteId))
      throw apiError_('FORBIDDEN', ctx.role === ROLES.ADMIN ? '권한이 없습니다.' : '본인 사업장이 추가한 레시피만 삭제할 수 있습니다. 공통 레시피는 관리자만 삭제합니다.');
    updateRow_(table, r, { deletedAt: new Date(), deletedBy: ctx.userId, deleteReason: reason });
    audit_(db, ctx.userId, 'RECIPE_DELETE', id, '레시피 삭제: ' + reason);
    cacheDelBig_('data');
    return { id: id, deleted: true };
  });
}

function apiRecipeRestore_(db, p, ctx) {
  var id = str_(p.id).trim();
  if (!id) throw apiError_('INVALID_INPUT', '레시피를 지정하세요.');
  return withLock_(function () {
    var table = recipeTable_(db), r = findRecipeRow_(table, id);
    if (!r) throw apiError_('NOT_FOUND', '없는 레시피입니다.');
    if (!isDeletedRecipe_(r)) return { id: id, restored: true, already: true };
    if (!ownsSite_(ctx, r.ownerSiteId)) throw apiError_('FORBIDDEN', '권한이 없습니다.');
    if (ctx.role !== ROLES.ADMIN && Date.now() - toMs_(r.deletedAt) > RECIPE_RULES.RESTORE_DAYS * 86400000)
      throw apiError_('EXPIRED', '삭제 후 ' + RECIPE_RULES.RESTORE_DAYS + '일이 지나 복원할 수 없습니다. 관리자에게 문의하세요.');
    updateRow_(table, r, { deletedAt: '', deletedBy: '', deleteReason: '' });
    audit_(db, ctx.userId, 'RECIPE_RESTORE', id, '레시피 복원');
    cacheDelBig_('data');
    return { id: id, restored: true };
  });
}

/** 삭제된 레시피 목록(복원 화면용). 관리자는 전체, 사업장은 본인 사업장 것만. 재료·단계는 싣지 않는다. */
function apiRecipeTrash_(db, p, ctx) {
  var rows = readRows_(db, DB_TAB.recipes, 0).filter(function (r) { return isDeletedRecipe_(r) && ownsSite_(ctx, r.ownerSiteId); });
  return {
    recipes: rows.map(function (r) {
      var at = toMs_(r.deletedAt);
      return {
        id: str_(r.id), name: str_(r.name), ownerSiteId: str_(r.ownerSiteId), deletedBy: str_(r.deletedBy),
        deleteReason: str_(r.deleteReason), deletedAt: at ? new Date(at).toISOString() : '',
        canRestore: ctx.role === ROLES.ADMIN || Date.now() - at <= RECIPE_RULES.RESTORE_DAYS * 86400000
      };
    })
  };
}
