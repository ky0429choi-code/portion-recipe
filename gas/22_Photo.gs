/**
 * 인당량(메뉴) 사진(3.1). 파일은 스크립트 소유자의 비공개 Drive 폴더에 두고, 시트(PHOTOS)에는 메타데이터만 둔다.
 *  - 종류: STANDARD(기준 사진, 관리자만 등록·메뉴당 3장) / MEASURED(사업장 실측 사진, 본인 사업장 메뉴·메뉴당 3장)
 *  - 열람: 그 메뉴를 볼 수 있는 계정(사업장 범위) 전체. 링크 공유는 하지 않고 photoGet으로만 내려준다(권한 확인 후 base64).
 *  - Drive 파일 ID는 어떤 응답에도 싣지 않는다.
 *  - 업로드 순서: (락 없이) 권한·형식·크기 검사 → Drive에 파일 생성 → (락 안에서) 재검사 후 PHOTOS 행 추가.
 *    실패하면 방금 만든 파일을 지운다. 같은 사진 id로 재전송하면 중복 저장 없이 기존 결과를 돌려준다.
 *  - 삭제는 소프트 삭제(30일 복원). 파일은 cleanupPhotos()(편집기/시간 트리거)가 기간이 지난 뒤 지운다.
 */
var PHOTO_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
var PHOTO_KINDS = Object.freeze({ STANDARD: true, MEASURED: true });

function photoFolderId_() {
  var id = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID');
  if (!id) throw apiError_('CONFIG_ERROR', '사진 폴더가 아직 설정되지 않았습니다. 관리자가 setupPhotos()를 실행해야 합니다.');
  return id;
}

function driveCreate_(name, mime, bytes) {
  return Drive.Files.create({ name: name, mimeType: mime, parents: [photoFolderId_()] }, Utilities.newBlob(bytes, mime, name), { fields: 'id' }).id;
}

function driveRemove_(id) {
  if (!id) return true;
  try { Drive.Files.remove(id); return true; } catch (e) {
    if (/not found|404/i.test(String(e && e.message))) return true;
    console.error('[driveRemove] 실패');
    return false;
  }
}

function driveRead_(id) {
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw apiError_('NOT_FOUND', '사진 파일을 읽을 수 없습니다.');
  return r.getContent();
}

function driveList_() {
  var out = [], token;
  do {
    var page = Drive.Files.list({ q: "'" + photoFolderId_() + "' in parents and trashed=false", fields: 'nextPageToken,files(id,createdTime)', pageSize: 200, pageToken: token });
    (page.files || []).forEach(function (f) { out.push(f); });
    token = page.nextPageToken;
  } while (token && out.length < 5000);
  return out;
}

var PHOTO_EXT = Object.freeze({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' });

/** 파일 앞부분(매직바이트)으로 형식 판정. 클라이언트가 말한 형식은 믿지 않는다. */
function sniff_(bytes) {
  function b(i) { return bytes[i] & 255; }
  if (bytes.length >= 3 && b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF) return 'image/jpeg';
  if (bytes.length >= 8 && [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A].every(function (v, i) { return b(i) === v; })) return 'image/png';
  if (bytes.length >= 12 && b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return 'image/webp';
  return null;
}

function photoBytes_(b64, max, label) {
  if (typeof b64 !== 'string' || !b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+\/]+={0,2}$/.test(b64))
    throw apiError_('INVALID_INPUT', label + ' 형식 오류(base64)');
  if (b64.length > Math.ceil(max / 3) * 4) throw apiError_('INVALID_INPUT', label + ' 크기 초과(최대 ' + max + '바이트)');
  var bytes = Utilities.base64Decode(b64);
  if (!bytes.length || bytes.length > max) throw apiError_('INVALID_INPUT', label + ' 크기 초과(최대 ' + max + '바이트)');
  var mime = sniff_(bytes);
  if (!mime) throw apiError_('INVALID_INPUT', label + ' 형식은 JPEG/PNG/WebP만 허용됩니다.');
  return { bytes: bytes, mime: mime };
}

function photoDate_(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v)
    throw apiError_('INVALID_INPUT', '촬영일은 YYYY-MM-DD 형식입니다.');
  return v;
}

function photoActive_(r) { return str_(r.status).trim().toUpperCase() === 'ACTIVE'; }

function photoView_(r) {
  var at = toMs_(r.createdAt);
  return {
    id: str_(r.id), menuId: str_(r.menuId), siteId: str_(r.siteId), kind: str_(r.kind), caption: str_(r.caption),
    takenAt: str_(r.takenAt instanceof Date ? r.takenAt.toISOString().slice(0, 10) : r.takenAt),
    createdAt: at ? new Date(at).toISOString() : '', createdBy: str_(r.createdBy)
  };
}

function photoRows_(db) { return readTable_(db, DB_TAB.photos, 0); }

function liveCount_(rows, menuId, kind) {
  return rows.filter(function (r) { return photoActive_(r) && str_(r.menuId) === menuId && str_(r.kind) === kind; }).length;
}

function menuFor_(db, ctx, menuId) {
  var id = str_(menuId).trim();
  if (!id) throw apiError_('INVALID_INPUT', '메뉴를 지정하세요.');
  var m = readRows_(db, DB_TAB.portions).filter(function (x) { return str_(x.id) === id; })[0];
  if (!m || !canSeeSite_(ctx, m.siteId)) throw apiError_('NOT_FOUND', '등록되지 않은 메뉴입니다.');
  return m;
}

/** 권한·개수 검사. 락 밖(불필요한 업로드 방지)과 락 안(최종)에서 각각 한 번씩 호출한다. */
function photoTarget_(db, ctx, p, rows) {
  var kind = str_(p.kind).trim().toUpperCase();
  if (!PHOTO_KINDS[kind]) throw apiError_('INVALID_INPUT', '사진 종류는 STANDARD 또는 MEASURED입니다.');
  var m = menuFor_(db, ctx, p.menuId);
  if (kind === 'STANDARD') {
    requireRole_(ctx, ROLES.ADMIN);
    if (liveCount_(rows, str_(m.id), kind) >= PHOTO.MAX_STANDARD) throw apiError_('LIMIT', '메뉴당 기준 사진은 최대 ' + PHOTO.MAX_STANDARD + '장입니다.');
  } else {
    if (!ownsSite_(ctx, m.siteId)) throw apiError_('FORBIDDEN', '본인 사업장 메뉴에만 실측 사진을 올릴 수 있습니다.');
    if (liveCount_(rows, str_(m.id), kind) >= PHOTO.MAX_MEASURED) throw apiError_('LIMIT', '메뉴당 실측 사진은 최대 ' + PHOTO.MAX_MEASURED + '장입니다.');
  }
  return { kind: kind, menuId: str_(m.id), siteId: str_(m.siteId) };
}

function photoDiscard_(files) { [files.fileId, files.thumbFileId].forEach(function (id) { if (id) driveRemove_(id); }); }

function apiPhotoUpload_(db, p, ctx) {
  var id = str_(p.id).trim();
  if (!PHOTO_ID_RE.test(id)) throw apiError_('INVALID_INPUT', '사진 고유 id(16~64자 영문·숫자·_-)가 필요합니다.');
  var caption = cleanText_(p.caption, 200, '설명', false), takenAt = photoDate_(p.takenAt);

  var rows0 = photoRows_(db).rows;
  var dup = rows0.filter(function (r) { return str_(r.id) === id; })[0];
  if (dup) return photoReplay_(dup, ctx, p);
  var target0 = photoTarget_(db, ctx, p, rows0);
  var orig = photoBytes_(p.imageBase64, PHOTO.MAX_BYTES, '사진'), thumb = photoBytes_(p.thumbBase64, PHOTO.THUMB_MAX_BYTES, '썸네일');

  var files = { fileId: '', thumbFileId: '' }, committed = false;
  try {
    files.fileId = driveCreate_(id + PHOTO_EXT[orig.mime], orig.mime, orig.bytes);
    files.thumbFileId = driveCreate_(id + '-t' + PHOTO_EXT[thumb.mime], thumb.mime, thumb.bytes);
    var out = withLock_(function () {
      var table = photoRows_(db), again = table.rows.filter(function (r) { return str_(r.id) === id; })[0];
      if (again) return photoReplay_(again, ctx, p);
      var t = photoTarget_(db, ctx, p, table.rows);
      appendMapped_(db, DB_TAB.photos, {
        id: id, menuId: t.menuId, siteId: t.siteId, kind: t.kind, fileId: files.fileId, thumbFileId: files.thumbFileId,
        caption: caption, takenAt: takenAt, createdAt: new Date(), createdBy: ctx.userId, status: 'ACTIVE', deletedAt: ''
      });
      committed = true;
      return { photo: photoView_({ id: id, menuId: t.menuId, siteId: t.siteId, kind: t.kind, caption: caption, takenAt: takenAt, createdAt: new Date(), createdBy: ctx.userId }) };
    });
    if (!committed) photoDiscard_(files); // 같은 id가 이미 저장돼 있던 경우: 방금 만든 파일은 불필요
    else { try { audit_(db, ctx.userId, 'PHOTO_UPLOAD', id, target0.kind + ' 사진 등록'); } catch (e) { /* 감사 기록 실패는 업로드를 되돌리지 않는다 */ } }
    return out;
  } catch (e) {
    // 시트 기록이 적용됐는데 호출이 오류로 끝난 경우를 구분한다: 적용됐다면 파일을 지우면 안 된다.
    var applied = committed;
    if (!applied && files.fileId) {
      try { applied = photoRows_(db).rows.some(function (r) { return str_(r.fileId) === files.fileId; }); } catch (_) { applied = true; }
    }
    if (!applied) photoDiscard_(files);
    else if (!committed) {
      try {
        var saved = photoRowById_(photoRows_(db), id);
        if (saved) return { photo: photoView_(saved), already: true };
      } catch (_) { /* 확인 불가: 파일은 보존하고 오류를 그대로 전달(같은 id로 재시도하면 기존 결과를 돌려줌) */ }
    }
    throw e;
  }
}

/** 같은 id 재전송: 같은 계정·같은 메뉴일 때만 기존 결과를 돌려준다. */
function photoReplay_(row, ctx, p) {
  if (str_(row.createdBy) !== ctx.userId || str_(row.menuId) !== str_(p.menuId).trim())
    throw apiError_('CONFLICT', '이미 사용된 사진 id입니다. 새 id로 다시 시도하세요.');
  return { photo: photoView_(row), already: true };
}

function photoRowById_(table, id) {
  for (var i = 0; i < table.rows.length; i++) if (str_(table.rows[i].id) === id) return table.rows[i];
  return null;
}

function apiPhotoList_(db, p, ctx) {
  var m = menuFor_(db, ctx, p.menuId);
  return { photos: photoRows_(db).rows.filter(function (r) { return photoActive_(r) && str_(r.menuId) === str_(m.id); }).map(photoView_) };
}

function apiPhotoGet_(db, p, ctx) {
  var id = str_(p.id).trim(), variant = str_(p.variant || 'thumb');
  if (variant !== 'thumb' && variant !== 'original') throw apiError_('INVALID_INPUT', 'variant는 thumb 또는 original입니다.');
  var r = photoRowById_(photoRows_(db), id);
  if (!r || !photoActive_(r) || !canSeeSite_(ctx, r.siteId)) throw apiError_('NOT_FOUND', '사진을 찾을 수 없습니다.');
  var fid = variant === 'original' ? str_(r.fileId) : str_(r.thumbFileId);
  if (!fid) throw apiError_('NOT_FOUND', '사진 파일이 정리되었습니다.');
  var bytes = driveRead_(fid), mime = sniff_(bytes);
  if (!mime) throw apiError_('NOT_FOUND', '사진 파일을 읽을 수 없습니다.');
  return { id: id, variant: variant, mime: mime, base64: Utilities.base64Encode(bytes) };
}

/** 삭제 권한: 관리자 전부 / 사업장은 본인 사업장의 MEASURED만 */
function canDeletePhoto_(ctx, r) {
  return ctx.role === ROLES.ADMIN || (str_(r.kind) === 'MEASURED' && ownsSite_(ctx, r.siteId));
}

function apiPhotoDelete_(db, p, ctx) {
  var id = str_(p.id).trim();
  return withLock_(function () {
    var table = photoRows_(db), r = photoRowById_(table, id);
    if (!r || !canSeeSite_(ctx, r.siteId)) throw apiError_('NOT_FOUND', '사진을 찾을 수 없습니다.');
    if (!canDeletePhoto_(ctx, r)) throw apiError_('FORBIDDEN', '삭제 권한이 없습니다.');
    if (!photoActive_(r)) return { id: id, deleted: true, already: true };
    updateRow_(table, r, { status: 'DELETED', deletedAt: new Date() });
    audit_(db, ctx.userId, 'PHOTO_DELETE', id, str_(r.kind) + ' 사진 삭제');
    return { id: id, deleted: true };
  });
}

function apiPhotoRestore_(db, p, ctx) {
  var id = str_(p.id).trim();
  return withLock_(function () {
    var table = photoRows_(db), r = photoRowById_(table, id);
    if (!r || !canSeeSite_(ctx, r.siteId)) throw apiError_('NOT_FOUND', '사진을 찾을 수 없습니다.');
    if (!canDeletePhoto_(ctx, r)) throw apiError_('FORBIDDEN', '복원 권한이 없습니다.');
    if (photoActive_(r)) return { id: id, restored: true, already: true };
    if (!str_(r.fileId)) throw apiError_('EXPIRED', '보관 기간이 지나 파일이 정리되어 복원할 수 없습니다.');
    if (ctx.role !== ROLES.ADMIN && Date.now() - toMs_(r.deletedAt) > PHOTO.RETENTION_DAYS * 86400000)
      throw apiError_('EXPIRED', '삭제 후 ' + PHOTO.RETENTION_DAYS + '일이 지나 복원할 수 없습니다.');
    var limit = str_(r.kind) === 'STANDARD' ? PHOTO.MAX_STANDARD : PHOTO.MAX_MEASURED;
    if (liveCount_(table.rows, str_(r.menuId), str_(r.kind)) >= limit) throw apiError_('LIMIT', '사진 개수 한도에 도달해 복원할 수 없습니다.');
    updateRow_(table, r, { status: 'ACTIVE', deletedAt: '' });
    audit_(db, ctx.userId, 'PHOTO_RESTORE', id, str_(r.kind) + ' 사진 복원');
    return { id: id, restored: true };
  });
}
