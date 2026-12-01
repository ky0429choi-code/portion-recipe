/**
 * 사진 기능 관리자 도구 — Apps Script 편집기에서 직접 [실행]한다. 라우터에 등록되지 않아 외부에서 호출할 수 없다.
 *  1) setupPhotos()     : PHOTOS 탭, RECIPES 선택 열(소유 사업장·삭제 기록), 비공개 사진 폴더를 (없을 때만) 만든다. 권한 승인 필요.
 *  2) photoSelfTest()   : Drive 생성 → 읽기 → 삭제 왕복 확인(OAuth 범위 점검). 실패하면 오류 문구를 그대로 보고한다.
 *  3) cleanupPhotos()   : 삭제 후 30일 지난 사진 파일 삭제 + 시트가 참조하지 않는 파일(60분 경과) 정리. 시간 트리거(매일) 권장.
 */
function setupPhotos() {
  var db = db_(), log = [];
  var r = ensureTab_(db, DB_TAB.photos, NEW_TAB_HEADERS.PHOTOS);
  log.push(DB_TAB.photos + (r.created ? ' 탭 생성' : ' 탭 이미 있음(변경 안 함)'));
  var n = ensureColumns_(sheet_(db, DB_TAB.recipes), RECIPE_EXTRA_COLUMNS);
  log.push('RECIPES 선택 열 ' + n + '개 추가' + (n ? '' : '(이미 있음)'));
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PHOTO_FOLDER_ID')) {
    var id = Drive.Files.create({ name: '인당량가이드-사진(비공개)', mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' }).id;
    props.setProperty('PHOTO_FOLDER_ID', id);
    log.push('비공개 사진 폴더 생성(공유 안 함)');
  } else log.push('사진 폴더 이미 설정됨');
  log.forEach(function (x) { Logger.log(x); });
  return log;
}

function photoSelfTest() {
  var png = Utilities.base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
  var id = null;
  try {
    id = driveCreate_('selftest.png', 'image/png', png);
    var back = driveRead_(id);
    if (sniff_(back) !== 'image/png') throw new Error('읽기 검증 실패');
    var out = { ok: true, bytes: back.length };
    Logger.log(JSON.stringify(out));
    return out;
  } finally { driveRemove_(id); }
}

function cleanupPhotos() {
  var claimed = [], purged = 0;
  withLock_(function () {
    var db = db_(), table = photoRows_(db), cutoff = Date.now() - PHOTO.RETENTION_DAYS * 86400000;
    table.rows.filter(function (r) {
      return str_(r.status).trim().toUpperCase() === 'DELETED' && str_(r.fileId) && toMs_(r.deletedAt) && toMs_(r.deletedAt) <= cutoff;
    }).slice(0, PHOTO.CLEANUP_BATCH).forEach(function (r) {
      claimed.push(str_(r.fileId), str_(r.thumbFileId));
      updateRow_(table, r, { fileId: '', thumbFileId: '', status: 'PURGED' });
      purged++;
    });
  });
  var removed = 0, failed = 0;
  claimed.forEach(function (id) { if (driveRemove_(id)) removed++; else failed++; });
  var referenced = {};
  photoRows_(db_()).rows.forEach(function (r) { [str_(r.fileId), str_(r.thumbFileId)].forEach(function (x) { if (x) referenced[x] = true; }); });
  var grace = Date.now() - PHOTO.ORPHAN_GRACE_MIN * 60000;
  var orphans = driveList_().filter(function (f) { return !referenced[f.id] && f.createdTime && Date.parse(f.createdTime) <= grace; }).slice(0, PHOTO.CLEANUP_BATCH);
  orphans.forEach(function (f) { if (driveRemove_(f.id)) removed++; else failed++; });
  var out = { purgedRows: purged, removedFiles: removed, failedFiles: failed, orphanFiles: orphans.length };
  Logger.log(JSON.stringify(out));
  return out;
}
