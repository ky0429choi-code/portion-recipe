/** 시트의 열 순서가 바뀌어도 헤더명을 기준으로 논리 필드를 조회한다. */
var REQUIRED_HEADERS = Object.freeze({
  CONFIG: ['key', 'value'],
  PORTIONS: ['id', 'name', 'guideG', 'ratioPct', 'recipeLinksJson'],
  RECIPES: ['id', 'name', 'baseServings', 'ingredientsJson'],
  FEEDBACK: ['id', 'createdAt', 'siteId', 'menuId', 'message', 'status', 'adminNote'],
  AUDIT_LOG: ['id', 'createdAt', 'actor', 'action', 'entityId', 'summary'],
  USERS: ['userId', 'displayName', 'role', 'siteScope', 'status', 'passwordHash', 'mustChange',
    'passwordSetAt', 'failCount', 'lockedUntil', 'lastLoginAt'],
  SESSIONS: ['tokenHash', 'userId', 'createdAt', 'expiresAt', 'active'],
  PHOTOS: ['id', 'menuId', 'siteId', 'kind', 'fileId', 'thumbFileId', 'status']
});

/** setupV3()가 새로 만드는 탭의 헤더. 기존 탭은 건드리지 않는다. */
var NEW_TAB_HEADERS = Object.freeze({
  USERS: ['userId', 'displayName', 'role', 'siteScope', 'status', 'passwordHash', 'mustChange',
    'passwordSetAt', 'failCount', 'lockedUntil', 'lastLoginAt', 'note'],
  SESSIONS: ['tokenHash', 'userId', 'createdAt', 'expiresAt', 'active'],
  PHOTOS: ['id', 'menuId', 'siteId', 'kind', 'fileId', 'thumbFileId', 'caption', 'takenAt', 'createdAt',
    'createdBy', 'status', 'deletedAt']
});

/** 레시피 추가·삭제(3.1)용 선택 열. setupPhotos()가 RECIPES 탭 오른쪽 끝에 (없을 때만) 추가한다. */
var RECIPE_EXTRA_COLUMNS = Object.freeze(['ownerSiteId', 'createdBy', 'createdAt', 'deletedAt', 'deletedBy', 'deleteReason', 'updatedAt', 'updatedBy']);

function normalizePortion_(m, byRecipe) {
  var links = jsonArr_(m.recipeLinksJson);
  var recipe = links.map(function (id) { return byRecipe[str_(id)]; }).filter(Boolean)[0] || null;
  return {
    id: str_(m.id), name: str_(m.name), siteId: str_(m.siteId),
    guideG: num_(m.guideG), actualG: num_(m.actualG), commonGuideG: num_(m.commonGuideG),
    ratioPct: num_(m.ratioPct), recipeCode: str_(m.recipeCode), alt: str_(m.alt), visual: str_(m.visual),
    reviewNotes: str_(m.reviewNotes), memo: str_(m.memo), recipeLinks: links, recipe: recipe
  };
}

function normalizeRecipe_(r) {
  var list = jsonArr_(r.ingredientsJson);
  return {
    id: str_(r.id), name: str_(r.name), ownerSite: str_(r.ownerSite), ownerSiteId: str_(r.ownerSiteId), createdBy: str_(r.createdBy), createdAt: (toMs_(r.createdAt) ? new Date(toMs_(r.createdAt)).toISOString() : ''), updatedBy: str_(r.updatedBy), updatedAt: (toMs_(r.updatedAt) ? new Date(toMs_(r.updatedAt)).toISOString() : ''), category: str_(r.category || '분류 대기'),
    kind: str_(r.kind), cuisines: str_(r.cuisines), baseServings: num_(r.baseServings), rawBasis: str_(r.rawBasis),
    notes: str_(r.notes), issues: jsonArr_(r.issuesJson),
    ingredients: list.map(function (i) {
      return {
        name: str_(i.name), quantity: num_(i.quantity), unit: str_(i.unit),
        raw: str_(i.raw), conversionStatus: str_(i.conversionStatus), issues: i.issues || []
      };
    }),
    steps: jsonArr_(r.stepsJson).map(String), needsBaseServings: num_(r.baseServings) === null,
    classificationPending: str_(r.category) === '분류 대기'
  };
}
