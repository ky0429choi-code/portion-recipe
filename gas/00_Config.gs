/**
 * 인당량 가이드 v3 — GitHub Pages 화면 + GAS 게이트 API
 * 서버 비밀값(SHEET_ID 등)은 Script Properties에만 둔다. 코드·GitHub에 넣지 않는다.
 */
var APP_VERSION = '3.1.0-photo-recipe';

var DB_TAB = Object.freeze({
  config: 'CONFIG',
  portions: 'PORTIONS',
  recipes: 'RECIPES',
  feedback: 'FEEDBACK',
  audit: 'AUDIT_LOG',
  users: 'USERS',
  sessions: 'SESSIONS',
  photos: 'PHOTOS'
});

/** 업무 데이터 탭 최대 조회 행. 계정·세션 탭은 제한하지 않는다(0 = 전체). */
var MAX_ROWS = 2500;

var AUTH = Object.freeze({
  SESSION_TTL_MIN: 480,   // 로그인 유지 8시간
  MAX_FAIL: 5,            // 연속 실패 허용 횟수
  LOCK_MIN: 15,           // 잠금 시간(분)
  PBKDF2_ITER: 1000,      // 기본 해시 반복 횟수(속도 우선: 약 1초). Script Property PBKDF2_ITER로 조정. 기존 해시는 로그인 때 자동 갱신
  MIN_PW_LEN: 4,          // 사용자 요청(2026-11-25): 4자리부터 허용. 무차별 대입은 5회 잠금으로 제한
  TEMP_PW_HOURS: 72       // 임시 비밀번호 유효 시간
});

var ROLES = Object.freeze({ ADMIN: 'ADMIN', USER: 'USER' });

var LOGIN_FAIL_MSG = '아이디 또는 비밀번호가 올바르지 않습니다.';

/** 사진 기능(3.1): 비공개 Drive 폴더에 저장하고 시트에는 메타데이터만 둔다. 파일 ID는 응답에 싣지 않는다. */
var PHOTO = Object.freeze({
  MAX_BODY: 560000,        // photoUpload 요청 본문 최대 글자 수(그 외 요청은 20000)
  MAX_BYTES: 300000,       // 원본 최대 바이트
  THUMB_MAX_BYTES: 40000,  // 썸네일 최대 바이트
  MAX_STANDARD: 3,         // 메뉴당 기준 사진(관리자)
  MAX_MEASURED: 3,         // 메뉴당 사업장 실측 사진
  RETENTION_DAYS: 30,      // 삭제 후 복원 가능 기간(이후 cleanupPhotos가 파일 삭제)
  ORPHAN_GRACE_MIN: 60,    // 시트가 참조하지 않는 파일은 생성 60분 후부터 정리
  CLEANUP_BATCH: 100
});

/** 레시피 추가·삭제(3.1) 제한 */
var RECIPE_RULES = Object.freeze({
  NAME: 80, ING_NAME: 60, UNIT: 20, INGREDIENTS: 100, STEPS: 50, STEP_LEN: 500, NOTES: 500,
  REASON: 200, RESTORE_DAYS: 30
});
