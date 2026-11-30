# 인당량 가이드 — STEP 1

작성일: 2026-11-18 / 설계·서버 소스 v1.3.0-step1

이번 산출물은 설계, Sheets 스키마, 전체 Code.gs, GAS 배포 절차입니다. 프런트 HTML·API 호출 모듈·manifest·엑셀 라이브러리·모바일 화면은 확인 신호 이후 STEP 2에서 제작합니다. Google 계정에 접속하거나 실제 배포하지 않았습니다. 실제 회사 자료는 사용하지 않았습니다.

이번 수정의 적용 순서·세션 정리·로그인 측정 및 반복 횟수 조정 절차는 함께 제공한 REVISION-1.3.md에 정리했습니다. 기존 환경도 코드 교체 후 setup()을 한 번 실행하여 완료영수증을 이관해야 합니다.

## 1. 설계 확정 요약

기존 GAS + GitHub Pages 앱의 소스·URL·시트가 제공되지 않아 아래를 신규 설계로 가정했습니다. 기존 구조를 확인했다는 의미가 아닙니다.

| 구분 | 확정 내용 |
|---|---|
| 데이터 경로 | 휴대폰 → GitHub Pages 정적 앱 → GAS JSON API → 비공개 Google Sheets |
| 서버 실행 | V8, Advanced Sheets API v4, 서버 소스는 Code.gs 하나 |
| 원본 | Sheets. 기기에는 사업장별 IndexedDB 조회 캐시·미저장 입력만 유지 |
| 화면 중심 | 인당량. 하단 메뉴: 인당량 / 통합 레시피 / 자료관리 |
| 상세 레시피 | 메뉴 상세 하단 버튼 → 바텀시트. 닫을 때 상세 스크롤 복원 |
| 메뉴·실측 분리 | 공통/사업장 메뉴 기준은 메뉴 시트, 반복 실측은 실측기록에 추가 |
| 적용 사업장 | 기본값은 로그인 사업장. 관리자만 입력 대상 사업장 변경 |
| 다른 사업장 자료 | 열람용임을 표시. 본인 적용 기준·실측으로 자동 대체하지 않음 |
| 실제 제공량 | 선택 사업장·해당 메뉴의 최신 측정일 우선, 같은 날짜는 수정일 최신값. '최신 측정값' 표시 |
| 검증 상태 | 미검증·검증 완료·표준. 관리자만 변경. 제안/승인 워크플로는 후속 |
| 삭제 | 관리자만 소프트 삭제·복구. 연결 자료가 있는 메뉴는 먼저 연결 자료 정리 |
| 복제 | 타 사업장 레시피는 새 ID·새 재료 ID로 복사, 미검증으로 시작 |
| 충돌 | ID + expectedVersion 확인. CONFLICT 응답, 자동 덮어쓰기 금지 |
| 실패 재시도 | requestId 단위 중복 방지. 저장 결과와 변경이력을 원자적 일괄 저장 |
| 가져오기 | 프런트에서 XLSX/CSV 파싱·열 연결, 서버에서 값·권한·중복 재검사. 50행씩 처리 |
| 백업 | 서버에서 권한별 페이지 반환. JSON/XLSX 파일 조립은 STEP 2 |
| 외부 의존성 | 프런트 CDN 없음. XLSX 라이브러리와 라이선스는 앱 배포 파일에 포함 예정 |

**권한은 서버가 판정합니다. 화면에서 버튼을 숨기는 것은 편의 기능이며 보안 통제가 아닙니다.** 일반 사업장도 자신의 사업장 전용 메뉴 기준을 등록·수정할 수 있고 공통 기준은 관리자가 관리합니다. 관리자 계정의 사업장 ID도 유일한 account ID로 사용합니다. 1차는 사업장당 공유 계정 1개이며, 작성자명은 사용자가 입력한 표시명입니다. 개인별 신원 인증을 증명하지 않습니다.

공통 메뉴의 사업장별 허용 편차는 `setTolerance` 전용 API로 본인 사업장 항목만 변경합니다. 가이드 인당량·타 사업장 편차는 변경하지 않습니다. 기준량을 별도로 운영하려면 사업장 전용 메뉴를 신규 등록합니다. 유형 관리도 관리자만 가능합니다.

## 2. Sheets 구조와 헤더

아래 영문 헤더가 실제 저장 헤더입니다. `setup()`이 9개 시트와 헤더를 자동 생성합니다. 이름·순서 변경은 허용하지 않습니다. 날짜는 UTC ISO 문자열, 측정일은 한국 현장 기준 `YYYY-MM-DD` 문자열입니다. UI는 한국시간으로 표시합니다.

| 시트 | 실제 헤더(왼쪽부터) |
|---|---|
| 사업장계정 | `id`, `ownerSite`, `version`, `updatedAt`, `deleted`, `siteName`, `role`, `salt`, `passwordHash`, `iterations`, `active`, `failures`, `lockedUntil`, `authVersion` |
| 메뉴 | `id`, `ownerSite`, `version`, `updatedAt`, `deleted`, `name`, `recipeCode`, `ingredientCode`, `guideG`, `weightBasis`, `yieldPct`, `tolerancePct`, `siteTolerancesJson`, `allergens`, `scope`, `verification`, `author` |
| 실측기록 | `id`, `ownerSite`, `version`, `updatedAt`, `deleted`, `menuId`, `actualG`, `weightBasis`, `measuredOn`, `author`, `visual`, `memo` |
| 레시피 | `id`, `ownerSite`, `version`, `updatedAt`, `deleted`, `menuId`, `name`, `typeId`, `baseServings`, `container`, `servingSalinity`, `potSalinity`, `notes`, `mainIngredientId`, `verification`, `author`, `copiedFrom` |
| 레시피재료 | `id`, `ownerSite`, `version`, `updatedAt`, `deleted`, `recipeId`, `name`, `quantity`, `unit`, `quantityText`, `required`, `note`, `sortOrder` |
| 레시피유형 | `id`, `ownerSite`, `version`, `updatedAt`, `deleted`, `name`, `sortOrder`, `author` |
| 변경이력 | `id`, `updatedAt`, `ownerSite`, `actorId`, `author`, `requestId`, `requestHash`, `entity`, `entityId`, `operation`, `beforeJson`, `afterJson`, `resultJson` |
| 세션 | `id`, `ownerSite`, `accountId`, `authVersion`, `createdAt`, `expiresAt`, `revoked` |
| 완료영수증 | `id`, `updatedAt`, `ownerSite`, `actorId`, `requestId`, `requestHash`, `resultJson` |

공통 컬럼: `id`는 고유 ID, `ownerSite`는 소유 사업장, `version`은 정수 증가 버전, `updatedAt`은 서버 발급 수정일, `deleted`는 Boolean입니다. 레시피와 레시피재료, 실측기록 모두 이를 갖습니다. `author` 또는 변경이력의 작성자명은 쓰기 요청마다 필수입니다.

| 저장 필드 | 의미·형식 |
|---|---|
| role | site / admin |
| salt / passwordHash / iterations | 무작위 솔트 / PBKDF2-HMAC-SHA256 32바이트 해시 / 반복 횟수. 비밀번호 원문 없음 |
| failures / lockedUntil | 연속 로그인 실패 횟수 / 잠금 해제 시각. 5회 실패 → 15분 잠금 |
| authVersion | 계정 변경·암호 변경 시 증가. 기존 세션 즉시 무효화 |
| guideG / actualG | g 단위 숫자. guideG는 null·0 허용하되 비율 계산 안 함. actualG 입력은 필수이며 실제 0은 유효한 값 |
| weightBasis | 조리 전 / 조리 후 / 배식. 메뉴와 실측 모두 저장 |
| yieldPct / tolerancePct | 수율 % / 허용 편차 %. 미설정 null. 수율을 이용해 중량 기준을 자동 변환하지 않음 |
| siteTolerancesJson | 사업장별 편차 JSON. 예: {"DEMO_A":10}. 해당 항목 없으면 메뉴 기본 편차 사용 |
| scope | all(공통) / site(소유 사업장 전용). 생성 후 변경 금지, 새 기준으로 등록 |
| verification | 미검증 / 검증 완료 / 표준. 신규·복사 기본 미검증 |
| baseServings / container | 기준 인분 숫자 / 자유 용기 규격. 용기 간 자동 환산 없음 |
| servingSalinity / potSalinity | 제공염도 / 솥염도 %. 미입력 null, 자동 판정·인분 환산 없음 |
| quantity / unit / quantityText | 수량 / kg·g·L·mL / '조금' 등 정량 없는 문구. 문구형이면 quantity=null, unit='' |
| required / sortOrder | 필수 재료 여부 / 0부터 시작하는 표시 순서. 저장한 재료 배열 순서 반영 |
| mainIngredientId | 주재료로 지정한 재료 ID. 지정 안 하면 비율 표시 없음 |
| copiedFrom | 복사 원본 레시피 ID. 버전 승인·표준화와 무관한 출처 정보 |
| beforeJson / afterJson | 변경 전후 JSON. 레시피 변경은 재료 포함. 계정은 비밀정보 제외 |
| requestId / requestHash / resultJson | 재시도 식별자 / 서버 HMAC 요청 지문 / 이미 완료한 요청 결과 |
| 세션.id | 토큰 SHA-256 해시. 클라이언트 토큰 원문을 시트에 저장하지 않음 |
| expiresAt / revoked | 8시간 만료 / 로그아웃 시 폐기 |

시트를 직원에게 공유하지 않습니다. 시트 직접 편집은 잠금·버전·수정일·변경이력을 우회하므로 운영 데이터 수정은 API만 사용합니다. 변경이력·세션·완료영수증에는 일반 사업장 조회 API가 없습니다. 관리자 계정 목록에서도 솔트·해시·원문 토큰은 반환하지 않습니다.

## 3. 통신·API 계약

모든 업무 요청은 `/exec`로 POST, `Content-Type: text/plain;charset=UTF-8`, 본문은 JSON 문자열입니다. 쿠키·Authorization 헤더·쿼리스트링 토큰을 사용하지 않습니다. GET은 서비스명·버전만 반환합니다.

응답은 `{ "ok": true, "data": ... }` 또는 `{ "ok": false, "error": { "code": "CONFLICT", "message": "...", "details": ... } }`입니다. ContentService의 HTTP 상태만 믿지 말고 `ok`를 검사해야 합니다. GAS가 HTML 오류·로그인 화면을 반환하는 경우는 전송/배포 실패로 처리하여 임시 입력을 보존합니다.

| action | 입력(공통 token 제외) | 결과 |
|---|---|---|
| login | siteId, password | token, expiresAt, account, demo |
| me / logout / sites | 없음 | 현재 계정·설정 / 세션 폐기 / 사업장 표시 목록 |
| sync | entity, since 또는 cursor | items, nextCursor, checkpoint, complete |
| detail | entity, id | 상세. recipes는 재료, menus는 최근 실측 최대 100개와 연결 레시피 요약 포함 |
| history | entity, id, 선택 before | 최신 변경 100건. 다음 페이지 before=마지막 이력 id |
| save | entity, 선택 id·expectedVersion·ownerSite, data, 레시피일 때 ingredients | 저장 데이터·버전 |
| delete / restore | entity, id, expectedVersion | 관리자 소프트 삭제·복구 |
| copyRecipe | id, 선택 name·ownerSite | 본인 사업장 복제. 관리자만 대상 사업장 지정 |
| setTolerance | id(메뉴), expectedVersion, tolerancePct, 선택 ownerSite | 사업장별 편차. null은 개별 설정 삭제·메뉴 기본값 사용 |
| accounts | 없음 | 관리자 계정 목록(비밀정보 제외) |
| accountSave | id, expectedVersion(수정), data | 계정 생성·수정·비활성·삭제·복구·암호 초기화 |
| importPreview | rows, 선택 ownerSite | 행별 ready / skip / error. 저장 안 함 |
| importCommit | rows, 선택 ownerSite | success, excluded, errors, rows |
| backup | entity, 선택 cursor | 본인 자료와 연결 메뉴·공통 기준·유형. 관리자면 전체. recipes는 재료 포함 |
| scaleRecipe | id, targetServings | 환산 재료·주재료 대비 비율·환산값 안내 |
| compareMeasurement | id(실측) | ratio, label |

`entity`는 `menus`, `measurements`, `recipes`, `types` 중 하나입니다. 저장·삭제·복구·복사·계정변경·가져오기 반영·편차설정은 모두 `author`와 고유 `requestId`가 필수입니다. 권장 형식은 `'r' + Date.now() + '-' + crypto.randomUUID()`입니다. 기존 UUID도 지원합니다. 새 형식은 미래 시각을 거절하고 7일 미만일 때만 감사 이력 조회를 생략합니다. 재시도는 토큰 이외 요청 본문을 바꾸지 않고 같은 requestId로 보냅니다. 내용을 고치거나 충돌 해결 후 다시 저장할 때는 새로운 requestId를 발급합니다. JSON 속성 순서까지 동일하게 보존할 수 있도록 최종 요청 본문을 임시 저장합니다.

### 저장 요청 예시(정적 프런트 코드는 STEP 2)

실측 추가:

```json
{
  "action":"save", "entity":"measurements", "token":"로그인 응답 토큰",
  "requestId":"클라이언트에서-발급한-UUID", "author":"시연 작성자",
  "data":{"menuId":"선택한 메뉴 ID","actualG":125,"weightBasis":"배식","measuredOn":"2026-11-18","visual":"국자 1회","memo":"가상 시연"}
}
```

레시피 수정은 `id`, `expectedVersion`, 변경 필드 `data`, 현재 전체 재료 배열 `ingredients`를 보냅니다. 기존 재료 ID는 유지하고 신규 재료 ID는 생략 가능합니다. 배열에서 빠진 기존 재료는 소프트 삭제됩니다. `mainIngredientId`로 지정할 신규 재료는 클라이언트에서 UUID를 먼저 발급합니다. 소유 사업장·수정일·작성자·버전은 서버가 확정합니다.

계정 `data`: `{siteName, role, active, deleted, password?}`. 신규는 password 필수(12자 이상), 수정에서 생략하면 기존 암호 유지. 계정 수정 시 기존 세션이 무효화됩니다. 마지막 활성 관리자의 권한 제거·삭제·비활성은 차단합니다. 잠금 해제는 관리자 accountSave로 수행할 수 있습니다.

### 변경분 동기화

1. 로그인 사업장/계정 및 entity별로 캐시·checkpoint를 분리합니다. 최초에는 since 생략.
2. 메뉴 페이지 크기 1,000건, 그 외 200건. nextCursor가 있으면 동일 entity와 cursor로 후속 요청합니다.
3. 모든 페이지를 IndexedDB에 적용한 뒤에만 checkpoint를 완료 시각으로 저장합니다. 중단 시 이전 완료 시각에서 재시작하고 id/version으로 중복 제거합니다.
4. 다음 동기화는 since=이전 checkpoint. 삭제 행도 tombstone으로 전달하므로 캐시에서 제거합니다.
5. 수정일은 LockService 안에서 단조 증가시킵니다. 읽기는 락을 사용하지 않으며, 데이터와 원자적으로 저장하는 완료영수증의 __watermark__를 동기화 상한으로 사용합니다. 커서는 상한 수정일·마지막 키·계정·authVersion을 서버 서명으로 묶습니다. 페이지 중 변경된 행은 다음 동기화에서 받습니다.
6. 상세 레시피와 재료는 detail 요청으로 지연 로딩합니다. 레시피 sync는 요약만 전송합니다. 메뉴 상세의 오래된 실측은 measurements 캐시/동기화 데이터에서 추가 표시합니다.
7. 로그아웃·계정 교체 시 해당 조회 캐시·토큰을 제거합니다. 미저장 입력은 사업장별 분리하고 로그인 확인 후에만 복원합니다. 세션 만료는 로그인 재요청하며 저장 입력은 남깁니다.

원본 업무 원본 시트의 물리적 행 삭제·수정일 수동 변경·삭제 이력 정리는 동기화를 깨뜨립니다. 1차에서는 수행하지 않습니다. 만료·폐기 세션만 cleanupSessions()로 정리할 수 있습니다. `SHARE_*` 상수를 바꿔 공개 범위를 줄이는 배포를 할 때는 프런트 캐시 버전을 올려 전량 초기화해야 합니다. 현재 코드의 demo=true는 시연 전용 표시입니다.

서버는 Sheets에서 관련 시트를 읽어 필터링합니다. 변경분만 **네트워크 전송**하며 Sheets 자체에 인덱스 DB가 생기는 것은 아닙니다. 5,000건 검색 300ms 목표는 최초 동기화 후 기기 내 검색 기준입니다. 최초 다운로드·GAS 왕복·로그인 속도까지 300ms라고 주장하지 않습니다.

### 저장 일관성과 충돌

`LockService.getScriptLock()`은 쓰기 동작에서 권한 확인·버전 비교·재시도 확인·저장을 수행할 때 사용합니다. 읽기 10개 동작은 락 밖에서 실행합니다. 로그인 PBKDF2 검증도 락 밖이며 실패 횟수·세션 갱신 전에 락 안에서 최신 계정을 재조회합니다. 레시피/재료/변경이력/완료 영수증은 Advanced Sheets `spreadsheets.batchUpdate` 한 번으로 저장합니다. 실패 시 일부만 저장되는 것을 방지합니다. 네트워크 응답 유실은 같은 요청 ID 재시도로 완료 결과를 회수합니다. 모든 셀 문자열은 `stringValue`로 저장하여 수식 실행을 막습니다.

CONFLICT에는 최신 자료가 포함됩니다. STEP 2에서 '최신 자료 보기 / 내 입력 보존 / 비교 후 다시 저장'을 제공하고, 강제 덮어쓰기 API는 만들지 않습니다. 재료 변경은 부모 레시피 버전으로 충돌을 검사합니다. 레시피 삭제는 부모를 소프트 삭제하고 재료를 보존하여 복구 시 활성 재료를 되살려 표시합니다.

주요 오류: REQUEST_EXPIRED(완료 영수증 정리 후 재시도 차단), LOGIN_RETRY(해시 검증 중 계정 변경, 로그인 재시도), VALIDATION, FORBIDDEN, UNAUTHORIZED, LOGIN_FAILED, LOCKED, CONFLICT, NOT_FOUND, BUSY, REQUEST_REUSED, BAD_CURSOR, SERVER_ERROR. 1개 레시피 최대 80재료, 문자열 셀 최대 45,000자 제한, 요청 본문 최대 250,000자입니다. 지나치게 긴 이력은 저장 전 차단합니다.

## 4. 계산·업로드 규칙

비율 = 실제 제공량 ÷ 가이드 인당량 × 100. 계산 내부는 반올림하지 않으며 화면 표시 시 반올림합니다. 중량 기준이 다르면 '기준 확인 필요', 가이드가 null·0이면 계산하지 않습니다. 미입력 실측과 실제 0g은 구분합니다.

허용 편차는 사업장 개별값 → 메뉴 기본값 순으로 적용합니다. 설정이 없으면 '편차 미설정'. 설정이 있으면 100% 기준 절대 차이가 허용 편차 이내인지 확인해 '허용 범위 내 / 허용 편차 초과'만 표시합니다. 사용자 사양에 없는 위험등급 구간은 임의로 만들지 않습니다.

레시피는 목표 인분 ÷ 기준 인분으로 각 정량을 비례 환산합니다. 주재료 비율은 동일 차원만 계산합니다(kg↔g, L↔mL). 질량·부피 혼합 합계는 만들지 않으며 정량 없는 '조금'은 그대로 표시합니다. 염도·용기 규격은 환산하지 않습니다. 결과 안내: **입력 배합의 비례 환산값**.

| 업로드 모드 | 중복 정책 | 처리 |
|---|---|---|
| newMenu | skip | 동일 적용 범위의 레시피코드, 코드 없으면 메뉴명으로 중복 후보 표시·제외 |
| measurement | append | 기존 메뉴 ID에 새 실측 추가. 동일 날짜·수량·기준이어도 명시 선택이면 허용 |
| measurement | skip | 본인 사업장·메뉴·측정일·수량·중량 기준이 같은 실측 제외 |
| updateMenu | update | 명시한 메뉴 id + expectedVersion 필요, 권한 확인 후 기준 수정 |

메뉴의 비어 있지 않은 레시피코드는 같은 적용 범위 내 유일합니다. 식자재코드는 여러 메뉴에 재사용 가능하므로 강제 유일키로 쓰지 않습니다. 공통 코드와 사업장 전용 코드는 범위가 달라 공존 가능하며 UI에서 적용 범위를 같이 표시합니다. 코드가 없는 직접 등록 메뉴는 이름이 같을 수 있으므로 ID를 식별키로 씁니다.

업로드의 `rows` 각 원소는 `{mode,policy,unit:'g',id?,expectedVersion?,data}`입니다. 프런트는 숫자 셀을 JSON number로 정규화하고 단위 환산을 명시해 미리보기에서 보여 줍니다. 서버에는 g만 보냅니다. 잘못된 단위·숫자 문자열·잘못된 날짜·파일 내 중복은 오류입니다. 신규 메뉴와 실측을 같은 행에서 한꺼번에 생성하지 않습니다. 먼저 메뉴를 반영한 뒤 받은 ID를 선택해 실측을 등록합니다.

한 요청 50행, 파일 전체 중복 검사는 프런트에서도 수행합니다. 묶음 내 오류행은 제외하고 유효행만 반영하며, 성공·제외·오류 합계와 원본 행번호는 STEP 2에서 전체 파일 기준으로 합칩니다. 각 묶음은 개별 원자적 저장이므로 이전 묶음 성공 후 후속 묶음 실패 시 이전 성공은 유지됩니다. 동일 묶음 재시도는 같은 requestId, 다음 묶음은 새 requestId를 사용합니다.

백업은 메뉴 1,000건·다른 entity 200건 페이지를 모두 받은 후 JSON/XLSX로 조립합니다. 일반 계정은 본인 소유 실측·레시피와 참조 메뉴·공통 기준·유형을 내보냅니다. 타 사업장 전체 레시피·계정·세션·감사 원문은 내보내지 않습니다. JSON은 정확한 null·숫자·Boolean 유지, XLSX는 문자열 셀을 수식으로 만들지 않습니다. **백업 파일 가져오기/일괄 복원은 이번 범위에 없습니다.** 소프트 삭제 복구와는 별도 기능입니다.

## 5. GAS 배포 절차 — 사용자가 시연용으로 수행

1. 새 **빈 시연용 Google 스프레드시트**를 만듭니다. 일반 공유는 제한됨으로 유지합니다. URL의 `/d/`와 `/edit` 사이 문자열이 Spreadsheet ID입니다.
2. [Google Apps Script](https://script.google.com/)에서 새 프로젝트를 생성합니다. `Code.gs`를 첨부 파일 전체 내용으로 교체합니다.
3. 프로젝트 설정에서 **appsscript.json 매니페스트 파일 표시**를 켜고 첨부 `appsscript.json`으로 교체합니다. V8·Asia/Seoul·Sheets v4 설정입니다.
4. 편집기 **서비스 + → Google Sheets API → v4 → 추가**를 확인합니다. 표준 Google Cloud 프로젝트를 연결했다면 해당 프로젝트에서도 Google Sheets API를 활성화합니다.
5. 프로젝트 설정 → **스크립트 속성**에 아래 3개를 입력합니다. 암호를 Code.gs에 적지 않습니다.

| 속성명 | 입력값 |
|---|---|
| SPREADSHEET_ID | 방금 생성한 시연 시트 ID |
| BOOTSTRAP_ADMIN_ID | 직접 정한 관리자 ID, 영문/숫자/_/- |
| BOOTSTRAP_ADMIN_PASSWORD | 직접 정한 12자 이상 비밀번호 |

6. 함수 목록에서 **setup**을 선택해 한 번 실행하고 시트 접근을 승인합니다. 9개 시트·헤더·관리자가 생성됩니다. 초기 암호 속성은 성공 직후 삭제됩니다. 자동 생성되는 `SERVER_SECRET`, `LAST_WRITE_MS`는 코드로 복사하지 않습니다.
7. 5,000건 가상 데이터가 필요하면 스크립트 속성 `ALLOW_DEMO_SEED=YES`를 추가한 뒤 **seedDemo**를 실행합니다. 메뉴/레시피가 비어 있을 때만 동작합니다. 실행 후 속성은 삭제됩니다. 5,000개 가상 공통 메뉴와 1개 레시피를 생성합니다. 기존 데이터가 있는 시트에는 실행하지 않습니다.
8. **배포 → 새 배포 → 유형: 웹 앱**을 선택합니다.
9. **다음 사용자 인증 정보로 실행(Execute as): 나/배포자**를 선택합니다. Sheets에는 배포자 권한으로 접근하고 업무 권한은 Code.gs가 검사합니다.
10. **액세스 권한(Who has access): 모든 사용자(Anyone, Google 로그인 불필요)**를 선택합니다. 이것은 시트 공개가 아니라 API 진입점 허용입니다. 업무 API는 별도 사업장 로그인 토큰이 필수입니다. 'Google 계정이 있는 모든 사용자'와 구분합니다.
11. 조직 정책상 '모든 사용자'가 없거나 배포가 차단된다면 이 구조를 그대로 배포할 수 없습니다. 정책 설정을 우회하지 않고 지원되는 호스팅/인증 방식으로 구조 변경이 필요합니다. 이번 작업에서는 공개 배포를 실행하지 않았습니다.
12. 배포 결과의 **`/exec` URL**을 보관합니다. `/dev`는 테스트용이므로 프런트 연결에 쓰지 않습니다. STEP 2의 설정 상수 `GAS_URL` 한 곳에만 넣습니다. URL은 비밀키가 아니며 실제 보안은 세션·권한 검사입니다.
13. 브라우저로 `/exec`를 열어 `ok:true`와 서비스명이 보이는지 확인합니다. 이후 STEP 2 브라우저에서 로그인·조회·저장·로그아웃과 리다이렉트 응답을 검증합니다. **GET 성공만으로 프런트 CORS 검증이 완료된 것은 아닙니다.**
14. 코드 수정 후에는 **배포 관리 → 수정 → 새 버전 → 배포**로 갱신합니다. 기존 배포 URL을 유지합니다.

가상 레시피는 요청 예시의 배합을 사용하되 **1,000인분을 계산 시연용으로 임의 가정**했습니다. '6인치 2바트'와 배합의 실제 수용량·맛·염도 관계는 검증하지 않았으며 메모에 명시했습니다. 실측은 기본 생성하지 않아 '미입력' 상태를 확인할 수 있습니다. 사업장 A/B는 STEP 2 관리자 계정 관리에서 직접 생성하거나 API accountSave로 만듭니다. 기본 비밀번호는 코드에 없습니다.

### CORS와 공개 API 제약

`text/plain`은 사전 OPTIONS 요청을 피하는 방식이지 모든 환경에서 CORS를 보장하는 방법은 아닙니다. ContentService 응답은 `script.googleusercontent.com`으로 리다이렉트됩니다. 브라우저 fetch는 리다이렉트를 따라가야 하며, 실제 배포 계정·접근 설정·GitHub Pages 출처에서 JSON을 읽을 수 있는지 확인해야 합니다. `mode:'no-cors'`로 바꾸면 opaque 응답이라 저장 성공을 판정할 수 없으므로 사용하지 않습니다. JSONP도 인증 정보 노출 우려가 있어 구현하지 않습니다.

GAS 런타임·실행 횟수·Sheets 호출 제한과 모든 사용자 공개 API의 요청 부하는 별도 운영 한계입니다. 로그인은 PBKDF2 600,000회이며 GAS 실기 속도 측정이 필요합니다. 쓰기에 필요한 잠금 대기 최대 10초 후 BUSY를 반환합니다. 1차 시연 대상이며 수백 사업장 동시 사용 성능을 보장하지 않습니다. 소스에서 반복 횟수를 임의로 낮춰 성능 문제를 숨기지 않습니다.

## 6. STEP 1 검증과 STEP 2 인계

로컬 기능 테스트 **49/49 PASS**, 실패 **0건**. 환경 Node v24.22.3 / Linux x64 / GAS 모의 어댑터.

- setup: 9 exact headers, bootstrap password removed — PASS
- SHA256 / HMAC / Unicode PBKDF2 against Node crypto — PASS
- PBKDF2 production 600,000 rounds vector — PASS
- create accounts / sanitized output — PASS
- account conflict never returns hash or salt — PASS
- empty menu data — PASS
- new local menu cannot become common — PASS
- menu missing guide / long name / duplicate code — PASS
- record does not overwrite guide / measurement privacy — PASS
- actual zero distinct from missing / mismatched weight / no tolerance — PASS
- recipe + materials / cross-site denied / read and copy — PASS
- bad unit rejected / quantityless ingredient and dimensional scaling — PASS
- optimistic version conflict / ingredient deletion tombstone — PASS
- admin soft delete / restore and reference integrity — PASS
- idempotent retry / request ID reuse rejection — PASS
- common menu site tolerance changes only own override — PASS
- imports preview / skip duplicate / error row / explicit overwrite — PASS
- formula text is stored as literal / secret fields absent in history — PASS
- atomic batch failure leaves menu and audit unchanged — PASS
- 5 failed logins lock account / expired session denied — PASS
- session invalidated on account update / last admin protected — PASS
- paginated delta sync, signed cursor, tombstone, write during paging — PASS
- backup excludes another site records/recipes — PASS
- POST envelope rejects malformed JSON, missing tokens, unknown routes — PASS
- expired first lock: failures 1,2,3,4,5 then second lock — PASS
- expired lock followed by success clears failure count and lock — PASS
- all 10 read routes acquire no lock and write no cells — PASS
- login hash outside lock / latest failure count reread inside lock — PASS
- password/authVersion change during hashing cannot issue stale session — PASS
- new lock during hashing is respected even for correct password — PASS
- auth and logout calculate token hash exactly once — PASS
- write route authenticates under lock and rejects revoked session — PASS
- mutate and idempotent replay never scan audit or receipt table — PASS
- legacy receipts migrate once / retries preserved / setup repeat safe — PASS
- sync watermark excludes reserved but uncommitted write, then includes it — PASS
- session cleanup removes expired/revoked only and preserves live tokens — PASS
- measureLogin produces timings without credentials and removes temporary records — PASS
- session cleanup batch limit preserves all live sessions — PASS
- measureLogin failure also removes temporary account and session — PASS
- deleteRows stable ID resolution, frozen/reserved rows and invalid targets protected — PASS
- 7-day receipts cleanup preserves watermark/recent/unprovable and blocks replay — PASS
- MEASURE cleanup protects fresh/nonmatching/business-owning accounts and removes sessions — PASS
- deleteRows reads ID column once, uses no TextFinder, adds last nonfrozen row — PASS
- new requestId validates time and skips audit only within retention; legacy still queries — PASS
- receipt scan limit and cursor advance past protected rows to later eligible rows — PASS
- receipt four-minute budget stops checks and persists last inspected key — PASS
- cleanup account/session deletion batches stay at 100 and expose lock timing — PASS
- MEASURE cleanup caps combined account plus session deletions at 100 — PASS
- cleanup failure logs lock duration and does not advance receipt cursor — PASS

로컬 테스트는 GAS 서비스 어댑터를 모의 구현하여 서버 경로를 검사했습니다. 실제 Google 권한 승인·Sheets API 호출·LockService 병렬 실행·네트워크 장애·GitHub Pages CORS는 검증하지 않았습니다. 프런트 새로고침 복원·360px·키보드 겹침·Wake Lock·화면 대비·5,000건 검색 성능도 STEP 2 검증 대상입니다.

STEP 2에서는 화면과 API 연결을 완성하고 실제 측정 환경·검색 시간·통과/미검증 항목을 구분합니다. 모바일 IndexedDB, 세션 만료 시 초안 보존, import 진행/중복 실행 방지, manifest·아이콘·로컬 XLSX 라이브러리·입력 양식·JSON/XLSX 백업을 포함합니다. Wake Lock 미지원/권한 거부 시 조리 모드는 유지하고 화면 꺼짐 방지만 미지원으로 알립니다.

후속 확장은 제안·시험 조리·승인·표준 버전, 레시피 엑셀 가져오기, 배합 합산입니다. 이번 `version`은 동시 저장 충돌 방지용이며 승인된 표준 버전과 동일하지 않습니다. 향후 별도 제안/승인/표준 릴리스 테이블로 확장해야 합니다.

## 7. 공식 참고자료

- [GAS 웹 앱과 실행 사용자](https://developers.google.com/apps-script/guides/web)
- [ContentService 응답 리다이렉트](https://developers.google.com/apps-script/guides/content)
- [Advanced Sheets 서비스](https://developers.google.com/apps-script/advanced/sheets)
- [Sheets batchUpdate 원자적 저장](https://developers.google.com/workspace/sheets/api/guides/batch)
- [LockService](https://developers.google.com/apps-script/reference/lock/lock-service)



정리 함수 추가: cleanupReceipts()는 7일 이상 지난 완료 영수증을 정리하며 과거 요청은 감사 이력의 개별 requestId 조회로 재실행을 차단합니다. cleanupMeasureAccounts()는 24시간 이상 지난 측정 전용 계정 중 업무 데이터가 없는 계정과 세션만 정리합니다. 시간 트리거 설정·보호 조건·스모크 측정 상세는 REVISION-1.3.md를 참조합니다.


v1.3 정리 최적화: ID 열을 한 번 읽어 행 매핑, 마지막 비고정 행 삭제 전 빈 행 확보, 100건 검사/4분 검사 예산과 RECEIPT_CLEANUP_CURSOR 재개, 모든 정리의 삭제 합계 최대 100행 및 lockWaitMs·lockHeldMs 로그를 적용했습니다. 세부 경계·한계는 REVISION-1.3.md 참조.

## 8. Code.gs 전체

```javascript
/** 인당량 가이드 / STEP 1 / GAS V8. Advanced Sheets v4 required.
 * UI permissions are convenience only: ALL authorization is enforced here.
 * Never log requests, passwords, raw tokens or account secret fields.
 * Sheets must not be edited directly while the service is running.
 */
const CFG = Object.freeze({
  VERSION: '1.3.0-step1', SESSION_HOURS: 8, LOCK_MINUTES: 15,
  MAX_FAILURES: 5, PASSWORD_ITERATIONS: 600000, PAGE_SIZE: 200, MENU_PAGE_SIZE: 1000,
  SESSION_CLEANUP_BATCH: 100, CLEANUP_SCAN_LIMIT: 100, CLEANUP_BUDGET_MS: 240000, RECEIPT_RETENTION_DAYS: 7, MEASURE_STALE_HOURS: 24,
  MAX_BODY: 250000, MAX_IMPORT: 50, MAX_INGREDIENTS: 80,
  SHARE_RECIPES: true, SHARE_MENUS: true, SHARE_MEASUREMENTS: false
});
const META = ['id','ownerSite','version','updatedAt','deleted'];
const HEADERS = {
  '사업장계정': [...META,'siteName','role','salt','passwordHash','iterations','active','failures','lockedUntil','authVersion'],
  '메뉴': [...META,'name','recipeCode','ingredientCode','guideG','weightBasis','yieldPct','tolerancePct','siteTolerancesJson','allergens','scope','verification','author'],
  '실측기록': [...META,'menuId','actualG','weightBasis','measuredOn','author','visual','memo'],
  '레시피': [...META,'menuId','name','typeId','baseServings','container','servingSalinity','potSalinity','notes','mainIngredientId','verification','author','copiedFrom'],
  '레시피재료': [...META,'recipeId','name','quantity','unit','quantityText','required','note','sortOrder'],
  '레시피유형': [...META,'name','sortOrder','author'],
  '변경이력': ['id','updatedAt','ownerSite','actorId','author','requestId','requestHash','entity','entityId','operation','beforeJson','afterJson','resultJson'],
  '세션': ['id','ownerSite','accountId','authVersion','createdAt','expiresAt','revoked'],
  '완료영수증': ['id','updatedAt','ownerSite','actorId','requestId','requestHash','resultJson']
};
const ENTITIES = {menus:'메뉴',measurements:'실측기록',recipes:'레시피',types:'레시피유형'};
const FIELDS = {
  menus: HEADERS['메뉴'].slice(5).filter(k=>k!=='author'),
  measurements: HEADERS['실측기록'].slice(5).filter(k=>k!=='author'),
  recipes: HEADERS['레시피'].slice(5).filter(k=>!['author','copiedFrom'].includes(k)),
  types: ['name','sortOrder']
};
function fail_(code,message,details) { const e=new Error(message); e.appCode=code; e.details=details; throw e; }
function need_(ok,message) { if(!ok) fail_('VALIDATION',message); }
function props_(){ return PropertiesService.getScriptProperties(); }
function db_(){ const id=props_().getProperty('SPREADSHEET_ID'); need_(id,'SPREADSHEET_ID 설정 필요'); return SpreadsheetApp.openById(id); }
function uid_(){ return Utilities.getUuid(); }
function now_(){ return new Date().toISOString(); }
function stamp_(){ const p=props_(); const n=Math.max(Date.now(),Number(p.getProperty('LAST_WRITE_MS')||0)+1); p.setProperty('LAST_WRITE_MS',String(n)); return new Date(n).toISOString(); }
function text_(v,max,required){ need_(typeof v==='string' || v===undefined || v===null,'문자열 형식 필요'); const s=String(v??'').trim(); need_(s.length<=max && (!required||s.length>0),'문자 길이/필수값 확인'); return s; }
function num_(v,min,max,required){ if(v===''||v===null||v===undefined){need_(!required,'필수 숫자 누락');return null;} need_(typeof v==='number' && Number.isFinite(v) && v>=min && v<=max,'숫자 범위/형식 확인'); return v; }
function pick_(o,keys){ const r={}; keys.forEach(k=>{if(Object.prototype.hasOwnProperty.call(o,k))r[k]=o[k];}); return r; }
function clean_(o){ const r={...o}; delete r._row; return r; }
function json_(v){return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON);}
function locked_(fn){const l=LockService.getScriptLock();if(!l.tryLock(10000))fail_('BUSY','저장 처리 중입니다. 같은 requestId로 재시도하세요.');try{return fn();}finally{l.releaseLock();}}
function doGet(){return json_({ok:true,data:{service:'인당량 가이드',version:CFG.VERSION,method:'POST'}});}
function doPost(e){
  try { const raw=e&&e.postData&&e.postData.contents; need_(typeof raw==='string'&&raw.length<=CFG.MAX_BODY,'요청 크기/형식 확인');
    let q;try{q=JSON.parse(raw);}catch(_){fail_('VALIDATION','JSON 형식 오류');}
    need_(q&&typeof q==='object'&&!Array.isArray(q),'요청 객체 필요');
    // No cookies / query-string tokens / JSONP / no-cors. Bearer token in JSON body only.
    return json_({ok:true,data:dispatch_(q)});
  } catch(e2){return json_({ok:false,error:{code:e2.appCode||'SERVER_ERROR',message:e2.appCode?e2.message:'서버 처리 실패. 입력을 보존하고 같은 요청으로 재시도하세요.',details:e2.appCode?e2.details:undefined}});}
}
function read_(name){
 const sh=db_().getSheetByName(name);need_(sh,'초기화 필요: '+name);
 const vals=sh.getDataRange().getValues();need_(JSON.stringify(vals[0])===JSON.stringify(HEADERS[name]),'시트 헤더 불일치: '+name);
 return vals.slice(1).map((r,i)=>{const o={_row:i+2};HEADERS[name].forEach((h,j)=>o[h]=r[j]===''?null:r[j]);return o;}).filter(r=>r.id);
}
function find_(name,id,allowDeleted){const r=read_(name).find(x=>x.id===id);if(!r||(!allowDeleted&&r.deleted))fail_('NOT_FOUND','자료를 찾을 수 없습니다.');return r;}
function rowById_(name,id){
 const sh=db_().getSheetByName(name);need_(sh,'setup()으로 시트를 초기화하세요: '+name);
 if(sh.getLastRow()<2)return null;
 const match=sh.getRange(2,1,sh.getLastRow()-1,1).createTextFinder(id).matchEntireCell(true).matchCase(true).useRegularExpression(false).findNext();
 if(!match)return null;
 const row=match.getRow(),values=sh.getRange(row,1,1,HEADERS[name].length).getValues()[0],out={_row:row};
 // Physical maintenance can shift rows between read calls. Never return a different row.
 if(values[0]!==id)fail_('BUSY','자료 정리 중입니다. 잠시 후 다시 조회하세요.');
 HEADERS[name].forEach((k,i)=>out[k]=values[i]===''?null:values[i]);return out;
}
function watermark_(){return rowById_('완료영수증','__watermark__')?.updatedAt||'1970-01-01T00:00:00.000Z';}
function cells_(name,obj){return {values:HEADERS[name].map(k=>{const v=obj[k];return {userEnteredValue:v===null||v===undefined?{stringValue:''}:typeof v==='number'?{numberValue:v}:typeof v==='boolean'?{boolValue:v}:{stringValue:String(v)}};})};}
function commit_(changes){
 // One atomic Sheets API batch includes data, ingredient rows and audit/idempotency receipt.
 // Explicit stringValue prevents formula injection (=, +, -, @) at the storage boundary.
 const ss=db_(), requests=[];changes=changes.slice();
 // The sync boundary advances atomically WITH data, never at stamp reservation time.
 // Readers need no ScriptLock and cannot skip a write that has not committed yet.
 const domain=Object.values(ENTITIES),times=changes.filter(c=>domain.includes(c.sheet)).map(c=>c.value.updatedAt).filter(Boolean);
 if(times.length){const old=rowById_('완료영수증','__watermark__');const at=times.reduce((m,x)=>x>m?x:m,old?.updatedAt||'1970-01-01T00:00:00.000Z');changes.push({sheet:'완료영수증',value:{...(old||{}),id:'__watermark__',updatedAt:at}});}
 changes.forEach(c=>{const sh=ss.getSheetByName(c.sheet);const row=c.value._row;
   if(row) requests.push({updateCells:{start:{sheetId:sh.getSheetId(),rowIndex:row-1,columnIndex:0},rows:[cells_(c.sheet,c.value)],fields:'userEnteredValue'}});
   else requests.push({appendCells:{sheetId:sh.getSheetId(),rows:[cells_(c.sheet,c.value)],fields:'userEnteredValue'}});
 });
 changes.forEach(c=>Object.values(c.value).forEach(v=>need_(typeof v!=='string'||v.length<=45000,'저장 셀 길이 초과: 재료 비고·메모를 줄이세요.')));
 if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},ss.getId());
}
function admin_(a){if(a.role!=='admin')fail_('FORBIDDEN','관리자 권한이 필요합니다.');}
function visible_(a,entity,r){if(a.role==='admin'||r.ownerSite===a.ownerSite)return true;
 if(entity==='menus')return r.scope==='all'||CFG.SHARE_MENUS;
 if(entity==='recipes')return CFG.SHARE_RECIPES;
 if(entity==='measurements')return CFG.SHARE_MEASUREMENTS;
 return entity==='types';
}
function writable_(a,entity,r){if(a.role==='admin')return;if(entity==='types'||r.ownerSite!==a.ownerSite||(entity==='menus'&&r.scope==='all'))fail_('FORBIDDEN','본인 사업장 자료만 수정할 수 있습니다.');}
function tokenHash_(token){need_(typeof token==='string'&&token.length>=32&&token.length<=300,'세션 토큰 필요');return hex_(sha_(utf8_(token)));}
function auth_(token,context){
 const sessionId=tokenHash_(token); // Exactly once per authenticated request, independent of row count.
 const s=rowById_('세션',sessionId);
 if(!s||s.revoked||s.expiresAt<=now_())fail_('UNAUTHORIZED','세션이 만료되었거나 유효하지 않습니다.');
 const a=read_('사업장계정').find(x=>x.id===s.accountId);
 if(!a||a.deleted||!a.active||a.authVersion!==s.authVersion)fail_('UNAUTHORIZED','계정이 변경되었습니다. 다시 로그인하세요.');
 if(context){context.session=s;context.sessionId=sessionId;}return a;
}
function login_(q,timing){
 const started=Date.now(),id=text_(q.siteId,60,true),pw=text_(q.password,256,true);
 const snapshot=rowById_('사업장계정',id);
 if(!snapshot||snapshot.deleted||!snapshot.active)fail_('LOGIN_FAILED','사업장ID 또는 비밀번호를 확인하세요.');
 if(snapshot.lockedUntil&&snapshot.lockedUntil>now_())fail_('LOCKED','로그인 잠금 상태입니다.',{lockedUntil:snapshot.lockedUntil});
 const hashStart=Date.now(),matches=equal_(password_(pw,snapshot.salt,snapshot.iterations),snapshot.passwordHash),hashEnd=Date.now();
 if(timing){timing.accountReadMs=hashStart-started;timing.hashMs=hashEnd-hashStart;}
 // Expensive password verification is OUTSIDE ScriptLock. Only reread/update is serialized.
 try{return locked_(()=>{
  const entered=Date.now();if(timing)timing.lockWaitMs=entered-hashEnd;
  try{
   const a=rowById_('사업장계정',id);
   if(!a||a.deleted||!a.active)fail_('LOGIN_FAILED','사업장ID 또는 비밀번호를 확인하세요.');
   if(a.authVersion!==snapshot.authVersion||a.passwordHash!==snapshot.passwordHash||a.salt!==snapshot.salt||a.iterations!==snapshot.iterations)fail_('LOGIN_RETRY','검증 중 계정이 변경되었습니다. 다시 로그인하세요.');
   const current=now_();
   if(a.lockedUntil&&a.lockedUntil>current)fail_('LOCKED','로그인 잠금 상태입니다.',{lockedUntil:a.lockedUntil});
   if(a.lockedUntil&&a.lockedUntil<=current){a.failures=0;a.lockedUntil=null;}
   if(!matches){
    a.failures=Number(a.failures||0)+1;
    if(a.failures>=CFG.MAX_FAILURES)a.lockedUntil=new Date(Date.now()+CFG.LOCK_MINUTES*60000).toISOString();
    commit_([{sheet:'사업장계정',value:a}]);fail_('LOGIN_FAILED','사업장ID 또는 비밀번호를 확인하세요.');
   }
   a.failures=0;a.lockedUntil=null;const token=uid_()+uid_(),sessionId=tokenHash_(token),expiresAt=new Date(Date.now()+CFG.SESSION_HOURS*3600000).toISOString();
   commit_([{sheet:'사업장계정',value:a},{sheet:'세션',value:{id:sessionId,ownerSite:a.ownerSite,accountId:a.id,authVersion:a.authVersion,createdAt:current,expiresAt,revoked:false}}]);
   return {token,expiresAt,account:publicAccount_(a),demo:true};
  }finally{if(timing)timing.lockedMs=Date.now()-entered;}
 });}finally{if(timing)timing.totalMs=Date.now()-started;}
}
function publicAccount_(a){return pick_(a,['id','ownerSite','siteName','role','active','version','updatedAt','deleted','lockedUntil']);}
function dispatch_(q){
 if(q.action==='login')return login_(q);
 // Authentication for writes is performed after acquiring the lock; stale roles cannot write.
 if(['save','delete','restore','copyRecipe','accountSave','importCommit','setTolerance','logout'].includes(q.action))return locked_(()=>{
  const context={},a=auth_(q.token,context);
  if(q.action==='logout'){commit_([{sheet:'세션',value:{...context.session,revoked:true}}]);return {loggedOut:true};}
  return mutate_(a,q);
 });
 // All read-only routes below run without LockService, including importPreview.
 const a=auth_(q.token);
 switch(q.action){
 case 'me':return {account:publicAccount_(a),config:{shareRecipes:CFG.SHARE_RECIPES,shareMenus:CFG.SHARE_MENUS,shareMeasurements:CFG.SHARE_MEASUREMENTS},demo:true};
 case 'sites':return read_('사업장계정').filter(x=>!x.deleted&&x.active).map(x=>pick_(x,['id','ownerSite','siteName']));
 case 'sync':return sync_(a,q,false);
 case 'backup':return sync_(a,q,true);
 case 'detail':return detail_(a,q.entity,q.id);
 case 'history':return history_(a,q);
 case 'scaleRecipe':{const r=detail_(a,'recipes',q.id);return scale_(r,r.ingredients,q.targetServings);}
 case 'compareMeasurement':{const m=detail_(a,'measurements',q.id),menu=detail_(a,'menus',m.menuId);return ratio_(menu,m,m.ownerSite);}
 case 'accounts':admin_(a);return read_('사업장계정').map(publicAccount_);
 case 'importPreview':return importPreview_(a,q);
 default:fail_('BAD_ACTION','지원하지 않는 요청입니다.');
 }
}
function detail_(a,entity,id){need_(ENTITIES[entity],'자료 유형 확인');const r=find_(ENTITIES[entity],id,false);if(!visible_(a,entity,r))fail_('FORBIDDEN','열람 권한이 없습니다.');const result=clean_(r);
 if(entity==='recipes')result.ingredients=read_('레시피재료').filter(i=>i.recipeId===id&&!i.deleted).sort((x,y)=>x.sortOrder-y.sortOrder).map(clean_);
 if(entity==='menus'){
 result.measurements=read_('실측기록').filter(i=>i.menuId===id&&!i.deleted&&visible_(a,'measurements',i)).sort((x,y)=>String(y.measuredOn).localeCompare(String(x.measuredOn))||y.updatedAt.localeCompare(x.updatedAt)).slice(0,100).map(clean_);
 result.recipes=read_('레시피').filter(i=>i.menuId===id&&!i.deleted&&visible_(a,'recipes',i)).map(i=>pick_(i,['id','name','ownerSite','version','updatedAt']));
 }return result;
}
function sign_(obj){const s=JSON.stringify(obj);return Utilities.base64EncodeWebSafe(s)+'.'+hex_(hmac_(utf8_(secret_()),utf8_(s)));}
function unsign_(value){try{const p=value.split('.'),s=Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString();need_(p.length===2&&equal_(p[1],hex_(hmac_(utf8_(secret_()),utf8_(s)))),'커서 서명 불일치');return JSON.parse(s);}catch(_){fail_('BAD_CURSOR','동기화 커서 오류. 마지막 완료 시점부터 다시 요청하세요.');}}
function secret_(){const s=props_().getProperty('SERVER_SECRET');need_(s&&s.length>=32,'서버 초기화 필요');return s;}
function sync_(a,q,backup){
 const ent=q.entity;need_(ENTITIES[ent],'동기화 유형 확인');
 let c=q.cursor?unsign_(q.cursor):{entity:ent,account:a.id,authVersion:a.authVersion,backup,since:q.since||'1970-01-01T00:00:00.000Z',until:watermark_(),after:''};
 need_(c.entity===ent&&c.account===a.id&&c.authVersion===a.authVersion&&c.backup===backup,'커서 범위 불일치');
 need_(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(c.since)&&c.since<=c.until,'동기화 시각 확인');
 const key=r=>r.updatedAt+'|'+r.id;
 const linked=backup&&ent==='menus'?new Set([...read_('레시피'),...read_('실측기록')].filter(r=>r.ownerSite===a.ownerSite).map(r=>r.menuId)):new Set();
 const rows=read_(ENTITIES[ent]).filter(r=>visible_(a,ent,r)&&(!backup||a.role==='admin'||r.ownerSite===a.ownerSite||ent==='types'||(ent==='menus'&&(r.scope==='all'||linked.has(r.id))))&&r.updatedAt>c.since&&r.updatedAt<=c.until&&key(r)>c.after).sort((x,y)=>key(x).localeCompare(key(y)));
 const page=rows.slice(0,ent==='menus'?CFG.MENU_PAGE_SIZE:CFG.PAGE_SIZE);let items=page.map(clean_);
 if(ent==='recipes'){
  if(backup){const all=read_('레시피재료');items=items.map(r=>({...r,ingredients:all.filter(i=>i.recipeId===r.id).map(clean_)}));}
  else items=items.map(r=>pick_(r,[...META,'menuId','name','typeId','baseServings','container','servingSalinity','potSalinity','verification']));
 }
 if(rows.length>page.length)c.after=key(page[page.length-1]);
 return {items,nextCursor:rows.length>page.length?sign_(c):null,checkpoint:c.until,complete:rows.length<=page.length,demo:true};
}
function history_(a,q){need_(ENTITIES[q.entity],'자료 유형 확인');const r=find_(ENTITIES[q.entity],q.id,true);if(!visible_(a,q.entity,r))fail_('FORBIDDEN','열람 권한 없음');
 const before=q.before||'9999';return read_('변경이력').filter(x=>x.entity===q.entity&&x.entityId===q.id&&x.id<before).sort((x,y)=>y.id.localeCompare(x.id)).slice(0,100).map(x=>pick_(x,['id','updatedAt','ownerSite','author','operation','beforeJson','afterJson']));}
function requestHash_(q){return hex_(hmac_(utf8_(secret_()),utf8_(JSON.stringify(Object.fromEntries(Object.entries(q).filter(([k])=>k!=='token'))))));}
function receiptId_(actorId,requestId){return hex_(sha_(utf8_(JSON.stringify([actorId,requestId]))));}
function completedRequest_(actorId,requestId){
 const sh=db_().getSheetByName('변경이력'),col=HEADERS['변경이력'].indexOf('requestId')+1;
 if(sh.getLastRow()<2)return false;
 const matches=sh.getRange(2,col,sh.getLastRow()-1,1).createTextFinder(requestId).matchEntireCell(true).matchCase(true).useRegularExpression(false).findAll();
 return matches.some(m=>{const v=sh.getRange(m.getRow(),1,1,HEADERS['변경이력'].length).getValues()[0];return v[HEADERS['변경이력'].indexOf('actorId')]===actorId&&v[col-1]===requestId;});
}
/** New recommended ID: r + 13-digit epochMs + '-' + UUID. Legacy IDs stay supported. */
function recentRequestId_(id,currentMs){
 const match=/^r(\d{13})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(id);
 if(!match)return false;
 const issued=Number(match[1]),now=currentMs===undefined?Date.now():currentMs;
 need_(Number.isSafeInteger(issued)&&issued>0&&issued<=now,'requestId의 시각이 올바르지 않거나 미래 시각입니다.');
 // At exactly seven days, use durable completion lookup to match cleanup's >= boundary.
 return now-issued<CFG.RECEIPT_RETENTION_DAYS*86400000;
}
function mutate_(a,q){
 need_(typeof q.requestId==='string'&&/^[A-Za-z0-9_-]{16,100}$/.test(q.requestId),'고유 requestId 필요');
 const recent=recentRequestId_(q.requestId),author=text_(q.author,60,true),hash=requestHash_(q);
 const receiptId=receiptId_(a.id,q.requestId),receipt=rowById_('완료영수증',receiptId);
 if(receipt){if(receipt.requestHash!==hash)fail_('REQUEST_REUSED','다른 내용에 같은 requestId를 사용할 수 없습니다.');return JSON.parse(receipt.resultJson);}
 if(!recent&&completedRequest_(a.id,q.requestId))fail_('REQUEST_EXPIRED','완료 영수증 보관기간이 지났습니다. 저장 결과를 조회한 뒤 새 작업으로 진행하세요.');
 const at=stamp_(),changes=[],events=[];let result;
 if(q.action==='setTolerance')result=setTolerance_(a,q,at,changes,events);
 else if(q.action==='accountSave')result=accountSave_(a,q,at,changes,events);
 else if(q.action==='importCommit')result=importCommit_(a,q,at,changes,events);
 else if(q.action==='copyRecipe')result=copyRecipe_(a,q,at,changes,events);
 else result=saveEntity_(a,q,at,changes,events);
 events.forEach((v,i)=>changes.push({sheet:'변경이력',value:{id:at+'|'+uid_(),updatedAt:at,ownerSite:v.after?.ownerSite||v.before?.ownerSite||a.ownerSite,actorId:a.id,author,requestId:q.requestId,requestHash:hash,entity:v.entity,entityId:v.after?.id||v.before?.id,operation:v.operation||q.action,beforeJson:JSON.stringify(v.before||null),afterJson:JSON.stringify(v.after||null)}}));
 changes.push({sheet:'변경이력',value:{id:at+'|'+uid_(),updatedAt:at,ownerSite:a.ownerSite,actorId:a.id,author,requestId:q.requestId,requestHash:hash,entity:'request',entityId:q.requestId,operation:'request-completed'}});
 changes.push({sheet:'완료영수증',value:{id:receiptId,updatedAt:at,ownerSite:a.ownerSite,actorId:a.id,requestId:q.requestId,requestHash:hash,resultJson:JSON.stringify(result)}});
 commit_(changes);return result;
}
function expected_(old,version){if(old&&old.version!==version)fail_('CONFLICT','다른 사용자가 먼저 수정했습니다. 최신 자료와 입력값을 비교하세요.',{current:clean_(old)});if(!old)need_(version===undefined||version===null||version===0,'신규 버전은 0');}
function setTolerance_(a,q,at,changes,events){
 const old=find_('메뉴',q.id,false);need_(old.scope==='all'||old.ownerSite===a.ownerSite||a.role==='admin','해당 사업장에 적용할 수 없는 기준');expected_(old,q.expectedVersion);
 const owner=a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite;
 if(a.role!=='admin'&&q.ownerSite&&q.ownerSite!==owner)fail_('FORBIDDEN','타 사업장 허용 편차 변경 불가');
 const tolerance=num_(q.tolerancePct,0,100,false),t=JSON.parse(old.siteTolerancesJson||'{}');if(tolerance===null)delete t[owner];else t[owner]=tolerance;
 const next={...old,siteTolerancesJson:JSON.stringify(t),version:old.version+1,updatedAt:at,author:q.author};
 changes.push({sheet:'메뉴',value:next});events.push({entity:'menus',before:clean_(old),after:clean_(next)});return clean_(next);
}
function site_(id){const a=read_('사업장계정').find(x=>x.id===id&&x.active&&!x.deleted);need_(a,'유효한 사업장 필요');return a.ownerSite;}
function saveEntity_(a,q,at,changes,events){
 const entity=q.entity,table=ENTITIES[entity];need_(table,'자료 유형 확인');let old=q.id?find_(table,q.id,true):null;
 if(old)writable_(a,entity,old);else if(entity==='types')admin_(a);
 expected_(old,q.expectedVersion);
 if(q.action==='delete'||q.action==='restore'){
  admin_(a);need_(old,'대상 ID 필요');need_((q.action==='restore')===Boolean(old.deleted),'삭제 상태 확인');
  const next={...old,deleted:q.action==='delete',version:old.version+1,updatedAt:at,author:q.author};
  if(q.action==='delete'){
   if(entity==='menus')need_(!read_('레시피').some(r=>r.menuId===old.id&&!r.deleted)&&!read_('실측기록').some(r=>r.menuId===old.id&&!r.deleted),'연결 레시피·실측을 먼저 삭제하세요.');
   if(entity==='types')need_(!read_('레시피').some(r=>r.typeId===old.id&&!r.deleted),'사용 중인 유형은 삭제할 수 없습니다.');
  }else validate_(a,entity,next,old);
  changes.push({sheet:table,value:next});events.push({entity,before:clean_(old),after:clean_(next)});return clean_(next);
 }
 need_(q.action==='save','저장 동작 확인');need_(!old||!old.deleted,'삭제 자료는 관리자가 먼저 복구해야 합니다.');
 const input=q.data||{};const owner=old?old.ownerSite:a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite;
 if(a.role!=='admin'&&q.ownerSite&&q.ownerSite!==a.ownerSite)fail_('FORBIDDEN','타 사업장 소유로 저장 불가');
 const next={...(old||{}),...pick_(input,FIELDS[entity]),id:old?.id||uid_(),ownerSite:owner,version:(old?.version||0)+1,updatedAt:at,deleted:false,author:text_(q.author,60,true)};
 if(entity==='menus'&&!old){next.scope=a.role==='admin'?(input.scope||'site'):'site';next.verification='미검증';}
 if(entity==='recipes'&&!old)next.verification='미검증';
 if(a.role!=='admin'){
  if('verification'in input&&input.verification!==(old?.verification||'미검증'))fail_('FORBIDDEN','검증 상태는 관리자만 변경할 수 있습니다.');
  if(entity==='menus'&&input.scope&&input.scope!=='site')fail_('FORBIDDEN','공통 기준은 관리자만 등록할 수 있습니다.');
 }
 validate_(a,entity,next,old);
 let ingredients;
 if(entity==='recipes'){
  need_(Array.isArray(q.ingredients),'레시피 저장 시 전체 재료 목록 필요');
  ingredients=ingredients_(q.ingredients,next,at);
  need_(!next.mainIngredientId||ingredients.some(i=>i.id===next.mainIngredientId&&i.quantity!==null),'주재료 ID/수량 확인');
  const prev=old?read_('레시피재료').filter(i=>i.recipeId===old.id):[];
  const ids=new Set(ingredients.map(i=>i.id));
  ingredients.forEach(i=>{const p=prev.find(v=>v.id===i.id);if(p){i._row=p._row;i.version=p.version+1;}changes.push({sheet:'레시피재료',value:i});});
  prev.filter(i=>!ids.has(i.id)&&!i.deleted).forEach(i=>changes.push({sheet:'레시피재료',value:{...i,deleted:true,version:i.version+1,updatedAt:at}}));
  events.push({entity,before:old?{...clean_(old),ingredients:prev.filter(i=>!i.deleted).map(clean_)}:null,after:{...clean_(next),ingredients:ingredients.map(clean_)}});
 }else events.push({entity,before:old?clean_(old):null,after:clean_(next)});
 changes.push({sheet:table,value:next});return {...clean_(next),...(ingredients?{ingredients:ingredients.map(clean_)}:{})};
}
function validate_(a,e,n,old){
 if(e==='menus'){
  n.name=text_(n.name,200,true);n.recipeCode=text_(n.recipeCode,80);n.ingredientCode=text_(n.ingredientCode,80);
  n.guideG=num_(n.guideG,0,100000,false);n.yieldPct=num_(n.yieldPct,0,1000,false);n.tolerancePct=num_(n.tolerancePct,0,100,false);
  need_(['조리 전','조리 후','배식'].includes(n.weightBasis),'중량 기준 선택');need_(['site','all'].includes(n.scope),'적용 범위 확인');
  if(old)need_(n.scope===old.scope,'적용 범위는 생성 후 변경 불가: 별도 기준을 등록하세요.');
  n.allergens=text_(n.allergens,500);n.siteTolerancesJson=n.siteTolerancesJson||'{}';let t;
  try{t=JSON.parse(n.siteTolerancesJson);}catch(_){fail_('VALIDATION','사업장별 허용 편차 JSON 오류');}
  need_(t&&typeof t==='object'&&!Array.isArray(t),'사업장 편차 형식 오류');Object.keys(t).forEach(s=>{site_(s);num_(t[s],0,100,true);});
  if(a.role!=='admin')need_(Object.keys(t).every(s=>s===a.ownerSite),'타 사업장 편차 설정 불가');
  n.siteTolerancesJson=JSON.stringify(t);
  // Nonempty recipe codes unique within a scope. Ingredient codes may legitimately repeat.
  if(n.recipeCode)need_(!read_('메뉴').some(r=>!r.deleted&&r.id!==n.id&&r.recipeCode===n.recipeCode&&r.scope===n.scope&&(n.scope==='all'||r.ownerSite===n.ownerSite)),'중복 레시피코드: 기존 메뉴를 선택하세요.');
 }else if(e==='measurements'){
  const m=find_('메뉴',n.menuId,false);need_(m.scope==='all'||m.ownerSite===n.ownerSite,'타 사업장 전용 메뉴에 실측 추가 불가');
  n.actualG=num_(n.actualG,0,100000,true);need_(['조리 전','조리 후','배식'].includes(n.weightBasis),'실측 중량 기준 선택');
  need_(typeof n.measuredOn==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(n.measuredOn)&&!isNaN(Date.parse(n.measuredOn))&&new Date(n.measuredOn).toISOString().slice(0,10)===n.measuredOn,'측정일 YYYY-MM-DD 확인');
  n.visual=text_(n.visual,500);n.memo=text_(n.memo,1500);
 }else if(e==='recipes'){
  const m=find_('메뉴',n.menuId,false);need_(visible_(a,'menus',m),'연결 메뉴 열람 권한 필요');find_('레시피유형',n.typeId,false);
  n.name=text_(n.name,200,true);n.baseServings=num_(n.baseServings,0.01,1000000,true);n.container=text_(n.container,120);
  n.servingSalinity=num_(n.servingSalinity,0,100,false);n.potSalinity=num_(n.potSalinity,0,100,false);n.notes=text_(n.notes,1500);n.mainIngredientId=text_(n.mainIngredientId,80);
 }else if(e==='types'){
  n.name=text_(n.name,60,true);n.sortOrder=num_(n.sortOrder??0,0,10000,true);
  need_(!read_('레시피유형').some(r=>!r.deleted&&r.id!==n.id&&r.name===n.name),'중복 유형명');
 }
 if(e==='menus'||e==='recipes')need_(['미검증','검증 완료','표준'].includes(n.verification),'검증 상태 확인');
}
function ingredients_(rows,recipe,at){
 need_(rows.length>0&&rows.length<=CFG.MAX_INGREDIENTS,'재료 수 1~80개');const known=read_('레시피재료'),seen=new Set();
 return rows.map((r,index)=>{
  const id=r.id||uid_();need_(typeof id==='string'&&id.length<=80&&!seen.has(id),'재료 ID 중복/오류');seen.add(id);
  need_(!known.some(i=>i.id===id&&i.recipeId!==recipe.id),'다른 레시피 재료 ID 사용 불가');
  const quantity=num_(r.quantity,0,1000000,false),unit=text_(r.unit,4),quantityText=text_(r.quantityText,80);
  if(quantity!==null)need_(['kg','g','L','mL'].includes(unit),'허용 단위: kg/g/L/mL');else need_(quantityText.length>0&&!unit,'수량 없는 재료는 문구만 입력');
  need_(typeof r.required==='boolean','필수/선택 구분 필요');
  return {id,ownerSite:recipe.ownerSite,version:1,updatedAt:at,deleted:false,recipeId:recipe.id,name:text_(r.name,100,true),quantity,unit,quantityText,required:r.required,note:text_(r.note,200),sortOrder:index};
 });
}
function copyRecipe_(a,q,at,changes,events){
 const src=detail_(a,'recipes',q.id),map={};src.ingredients.forEach(i=>map[i.id]=uid_());
 const data=pick_(src,FIELDS.recipes);data.name=text_(q.name||src.name+' (복사)',200,true);data.verification='미검증';data.mainIngredientId=map[src.mainIngredientId]||'';
 const out=saveEntity_(a,{action:'save',entity:'recipes',author:q.author,ownerSite:q.ownerSite,data,ingredients:src.ingredients.map(i=>({...i,id:map[i.id]}))},at,changes,events);
 const parent=changes.find(c=>c.sheet==='레시피'&&c.value.id===out.id);parent.value.copiedFrom=src.id;events[events.length-1].after.copiedFrom=src.id;out.copiedFrom=src.id;return out;
}
function accountSave_(a,q,at,changes,events){
 admin_(a);const d=q.data||{},id=text_(q.id,60,true);need_(/^[A-Za-z0-9_-]+$/.test(id),'계정 ID는 영문/숫자/_/-');const old=read_('사업장계정').find(x=>x.id===id);expected_(old?publicAccount_(old):null,q.expectedVersion);
 need_(['site','admin'].includes(d.role),'계정 역할 확인');need_(typeof d.active==='boolean'&&typeof d.deleted==='boolean','계정 활성/삭제 여부 필요');
 if(old&&old.role==='admin'&&old.active&&!old.deleted&&(d.role!=='admin'||!d.active||d.deleted))need_(read_('사업장계정').some(x=>x.id!==id&&x.role==='admin'&&x.active&&!x.deleted),'마지막 관리자는 비활성/삭제 불가');
 const n={...(old||{}),id,ownerSite:id,siteName:text_(d.siteName,100,true),role:d.role,active:d.active,deleted:d.deleted,version:(old?.version||0)+1,updatedAt:at,authVersion:(old?.authVersion||0)+1,failures:0,lockedUntil:null};
 if(d.password!==undefined||!old){const pw=text_(d.password,256,true);need_(pw.length>=12,'비밀번호 12자 이상');n.salt=uid_()+uid_();n.iterations=CFG.PASSWORD_ITERATIONS;n.passwordHash=password_(pw,n.salt,n.iterations);}
 changes.push({sheet:'사업장계정',value:n});events.push({entity:'accounts',before:old?publicAccount_(old):null,after:publicAccount_(n)});return publicAccount_(n);
}
/** CSV/XLSX parsing and column mapping are STEP 2. Server receives canonical rows only.
 * Row mode: newMenu | measurement | updateMenu; policy: skip | append | update.
 * No implicit overwrite. updateMenu requires explicit id and expectedVersion.
 */
function importPreview_(a,q){
 need_(Array.isArray(q.rows)&&q.rows.length>0&&q.rows.length<=CFG.MAX_IMPORT,'한 묶음 1~50행');
 const owner=a.role==='admin'?site_(q.ownerSite||a.ownerSite):a.ownerSite;
 if(a.role!=='admin'&&q.ownerSite&&q.ownerSite!==owner)fail_('FORBIDDEN','업로드 사업장 변경 불가');
 const seen=new Set();return {rows:q.rows.map((r,i)=>{
 try{need_(['newMenu','measurement','updateMenu'].includes(r.mode),'입력 종류 확인');need_(['skip','append','update'].includes(r.policy),'중복 처리 선택 필요');
  const data=r.data||{},isMenu=r.mode!=='measurement';
  if(r.unit!==undefined)need_(r.unit==='g','인당량 업로드 단위는 g');
  const key=isMenu?'menu|'+String(data.recipeCode||data.name||'').trim():'measurement|'+[data.menuId,data.measuredOn,data.actualG,data.weightBasis].join('|');
  need_(!seen.has(key),'파일 안 중복행: 별도 확인 후 재업로드');seen.add(key);
  const dup=isMenu?read_('메뉴').filter(m=>!m.deleted&&(m.ownerSite===owner||m.scope==='all')&&((data.recipeCode&&m.recipeCode===data.recipeCode)||(!data.recipeCode&&m.name===data.name))):read_('실측기록').filter(m=>!m.deleted&&m.ownerSite===owner&&m.menuId===data.menuId&&m.measuredOn===data.measuredOn&&m.actualG===data.actualG&&m.weightBasis===data.weightBasis);
  if(dup.length&&r.policy==='skip')return {row:i+1,status:'skip',reason:'중복',matches:dup.map(x=>({id:x.id,version:x.version}))};
  need_(!(r.mode==='newMenu'&&dup.length),'중복 메뉴: 기존 메뉴 ID로 실측 추가 또는 기준 수정 선택');
  need_(!(r.mode==='measurement'&&r.policy==='update'),'실측은 새 기록 추가 또는 건너뛰기');
  need_(!(r.mode==='updateMenu'&&r.policy!=='update'),'기준 수정 정책 선택 필요');
  if(r.mode==='updateMenu')need_(typeof r.id==='string'&&r.id.length>0,'기준 수정 대상 ID 필요');
  const action={action:'save',entity:isMenu?'menus':'measurements',id:r.mode==='updateMenu'?r.id:undefined,expectedVersion:r.expectedVersion,ownerSite:owner,author:q.author||'미리보기',data};
  const cs=[],es=[];saveEntity_(a,action,now_(),cs,es);
  return {row:i+1,status:'ready',action};
 }catch(e){return {row:i+1,status:'error',code:e.appCode||'SERVER_ERROR',message:e.appCode?e.message:'미리보기 실패'};}
 })};
}
function importCommit_(a,q,at,changes,events){
 const preview=importPreview_(a,q),result={success:0,excluded:0,errors:0,rows:[]};
 const touched=new Set();preview.rows.forEach(r=>{
  if(r.status==='skip'){result.excluded++;result.rows.push(r);return;}
  if(r.status==='error'){result.errors++;result.rows.push(r);return;}
  const action={...r.action,author:q.author};
  if(action.id&&touched.has(action.id)){result.errors++;result.rows.push({row:r.row,status:'error',message:'같은 기준을 한 묶음에서 두 번 수정할 수 없습니다.'});return;}
  if(action.id)touched.add(action.id);
  const out=saveEntity_(a,action,at,changes,events);result.success++;result.rows.push({row:r.row,status:'saved',id:out.id,version:out.version});
 });return result;
}
function ratio_(menu,measurement,site){
 if(!measurement||measurement.actualG===null||measurement.actualG===undefined)return {ratio:null,label:'미입력'};
 if(menu.weightBasis!==measurement.weightBasis)return {ratio:null,label:'기준 확인 필요'};
 if(!(menu.guideG>0))return {ratio:null,label:'가이드 기준량 확인 필요'};
 const ratio=measurement.actualG/menu.guideG*100;const overrides=JSON.parse(menu.siteTolerancesJson||'{}');const tol=Object.prototype.hasOwnProperty.call(overrides,site)?overrides[site]:menu.tolerancePct;
 return {ratio,label:tol===null||tol===undefined||tol===''?'편차 미설정':Math.abs(ratio-100)<=tol?'허용 범위 내':'허용 편차 초과'};
}
function scale_(recipe,ingredients,target){
 num_(target,0.01,1000000,true);need_(recipe.baseServings>0,'기준 인분 필요');const units={kg:['mass',1000],g:['mass',1],L:['volume',1000],mL:['volume',1]};
 const main=ingredients.find(i=>i.id===recipe.mainIngredientId);return {label:'입력 배합의 비례 환산값',ingredients:ingredients.map(i=>{
  const convertible=i.quantity!==null&&i.quantity!==undefined&&units[i.unit];let pct=null;
  if(convertible&&main&&main.quantity>0&&units[main.unit]&&units[i.unit][0]===units[main.unit][0])pct=i.quantity*units[i.unit][1]/(main.quantity*units[main.unit][1])*100;
  return {...i,scaledQuantity:convertible?i.quantity*target/recipe.baseServings:null,mainRatioPct:pct};
 })};
}
/** Setup functions are editor-only; never exposed through dispatch_.
 * Set SPREADSHEET_ID, BOOTSTRAP_ADMIN_ID, BOOTSTRAP_ADMIN_PASSWORD in Script Properties.
 * Removes bootstrap password immediately after successful setup. No default credential.
 */
function setup(){return locked_(()=>{
 const p=props_(),ss=db_();Object.keys(HEADERS).forEach(name=>{let sh=ss.getSheetByName(name);if(!sh)sh=ss.insertSheet(name);if(sh.getLastRow()===0){sh.getRange(1,1,1,HEADERS[name].length).setValues([HEADERS[name]]);sh.setFrozenRows(1);}else read_(name);});
 if(!p.getProperty('SERVER_SECRET'))p.setProperty('SERVER_SECRET',uid_()+uid_()+uid_());
 if(!read_('사업장계정').length){const id=p.getProperty('BOOTSTRAP_ADMIN_ID'),pw=p.getProperty('BOOTSTRAP_ADMIN_PASSWORD');const cs=[],es=[];accountSave_({role:'admin'},{id,data:{siteName:'시연 관리자',role:'admin',active:true,deleted:false,password:pw}},stamp_(),cs,es);commit_(cs);}
 p.deleteProperty('BOOTSTRAP_ADMIN_PASSWORD');p.deleteProperty('BOOTSTRAP_ADMIN_ID');
 const migration=migrateReceipts_();
 return {initialized:true,...migration};
});}
// Called only by setup() under ScriptLock. Preserves legacy audit rows.
function migrateReceipts_(){
 if(props_().getProperty('RECEIPTS_SCHEMA_VERSION')==='1')return {receiptsMigrated:0};
 const existing=new Set(read_('완료영수증').map(r=>r.id)),changes=[];
 read_('변경이력').filter(r=>r.operation==='receipt'&&r.requestId&&r.actorId).forEach(r=>{
  const id=receiptId_(r.actorId,r.requestId);if(existing.has(id))return;existing.add(id);
  changes.push({sheet:'완료영수증',value:{id,updatedAt:r.updatedAt,ownerSite:r.ownerSite,actorId:r.actorId,requestId:r.requestId,requestHash:r.requestHash,resultJson:r.resultJson}});
 });
 const migrated=changes.length;
 // Increment the reservation clock too, so the next data write is strictly newer.
 const old=rowById_('완료영수증','__watermark__');changes.push({sheet:'완료영수증',value:{...(old||{}),id:'__watermark__',updatedAt:stamp_()}});
 commit_(changes);props_().setProperty('RECEIPTS_SCHEMA_VERSION','1');return {receiptsMigrated:migrated};
}
function deleteRows_(name,rows){
 // Called under ScriptLock. Resolve the ID column once, ignoring stale _row positions.
 need_(['세션','완료영수증','사업장계정'].includes(name),'업무 원본 시트의 물리 삭제 금지');
 if(!rows.length)return;
 const sh=db_().getSheetByName(name),protectedEnd=Math.max(1,sh.getFrozenRows()),seen=new Set(),byId=new Map(),last=sh.getLastRow();
 if(last>=2)sh.getRange(2,1,last-1,1).getValues().forEach((r,i)=>{
  if(!r[0])return;need_(!byId.has(r[0]),'시트의 ID가 중복되었습니다. 삭제를 중단합니다.');byId.set(r[0],i+2);
 });
 // Account guards require current role/name/owner, read in one block (no TextFinder).
 const accounts=name==='사업장계정'&&last>=2?sh.getRange(2,2,last-1,HEADERS[name].length-1).getValues():null;
 const selected=rows.map(requested=>{
  need_(requested&&typeof requested.id==='string'&&requested.id&&!requested.id.startsWith('__'),'예약 행 삭제 금지');
  need_(!seen.has(requested.id),'삭제 ID 중복');seen.add(requested.id);
  const row=byId.get(requested.id);need_(Number.isInteger(row),'삭제 대상이 변경되었습니다. 다시 조회하세요.');
  need_(row>protectedEnd,'헤더·고정 행 삭제 금지');
  if(accounts){const current={id:requested.id};HEADERS[name].slice(1).forEach((k,i)=>current[k]=accounts[row-2][i]);need_(isMeasureAccount_(current),'일반 계정 물리 삭제 금지');}
  return row;
 });
 // Sheets cannot delete every non-frozen physical row. Preserve a blank row before deletion.
 const maxRows=sh.getMaxRows();
 if(maxRows-selected.length<=sh.getFrozenRows()){sh.insertRowsAfter(maxRows,1);SpreadsheetApp.flush();}
 Sheets.Spreadsheets.batchUpdate({requests:selected.sort((a,b)=>b-a).map(row=>({deleteDimension:{range:{sheetId:sh.getSheetId(),dimension:'ROWS',startIndex:row-1,endIndex:row}}}))},ssId_());
}
function cleanupLocked_(operation,fn){
 const waiting=Date.now();return locked_(()=>{
  const entered=Date.now();let result,errorCode;
  try{result={...fn(entered),operation,lockWaitMs:entered-waiting};return result;}
  catch(e){errorCode=e.appCode||'SERVER_ERROR';throw e;}
  finally{const lockHeldMs=Date.now()-entered;if(result)result.lockHeldMs=lockHeldMs;console.log(JSON.stringify(result||{operation,ok:false,errorCode,lockWaitMs:entered-waiting,lockHeldMs}));}
 });
}
function isMeasureAccount_(a){return /^MEASURE_[a-f0-9]{32}$/.test(a.id)&&a.ownerSite===a.id&&a.role==='site'&&a.siteName==='[임시] 로그인 성능 측정';}
/** Editor/time-trigger only. Keep watermark and records whose completion cannot be proved. */
function cleanupReceipts(){return cleanupLocked_('cleanupReceipts',started=>{
 const cutoff=new Date(Date.now()-CFG.RECEIPT_RETENTION_DAYS*86400000).toISOString(),property='RECEIPT_CLEANUP_CURSOR';
 const cursor=props_().getProperty(property)||'',key=r=>r.updatedAt+'|'+r.id;
 const aged=read_('완료영수증').filter(r=>!r.id.startsWith('__')&&r.updatedAt&&r.updatedAt<=cutoff&&key(r)>cursor).sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
 const eligible=[];let inspected=0,protectedWithoutAudit=0,last=cursor,stopReason='end';
 for(const r of aged){
  if(Date.now()-started>=CFG.CLEANUP_BUDGET_MS){stopReason='time-budget';break;}
  if(inspected>=CFG.CLEANUP_SCAN_LIMIT){stopReason='scan-limit';break;}
  if(eligible.length>=CFG.SESSION_CLEANUP_BATCH){stopReason='batch-limit';break;}
  if(r.actorId&&r.requestId&&completedRequest_(r.actorId,r.requestId))eligible.push(r);else protectedWithoutAudit++;
  inspected++;last=key(r); // Protected entries also advance the durable cursor.
 }
 deleteRows_('완료영수증',eligible);
 const finished=inspected===aged.length;
 if(finished)props_().deleteProperty(property);else if(inspected)props_().setProperty(property,last);
 return {deleted:eligible.length,inspected,protectedWithoutAudit,remainingToCheck:aged.length-inspected,cutoff,stopReason:finished?'end':stopReason,cursor:finished?null:last};
});}
/** Only generated MEASURE accounts older than 24h, with no owned business data. */
function cleanupMeasureAccounts(){return cleanupLocked_('cleanupMeasureAccounts',()=>{
 const cutoff=new Date(Date.now()-CFG.MEASURE_STALE_HOURS*3600000).toISOString();
 const candidates=read_('사업장계정').filter(a=>isMeasureAccount_(a)&&a.updatedAt&&a.updatedAt<=cutoff);
 const used=new Set(['메뉴','실측기록','레시피','레시피재료','레시피유형'].flatMap(s=>read_(s).map(r=>r.ownerSite)));
 const safe=candidates.filter(a=>!used.has(a.id)),eligible=safe.slice(0,CFG.SESSION_CLEANUP_BATCH),ids=new Set(eligible.map(a=>a.id));
 const sessions=read_('세션').filter(s=>ids.has(s.accountId)),sessionBatch=sessions.slice(0,CFG.SESSION_CLEANUP_BATCH);
 deleteRows_('세션',sessionBatch);
 const pending=new Set(sessions.slice(sessionBatch.length).map(s=>s.accountId)),ready=eligible.filter(a=>!pending.has(a.id)).slice(0,CFG.SESSION_CLEANUP_BATCH-sessionBatch.length);
 deleteRows_('사업장계정',ready);
 return {deletedAccounts:ready.length,deletedSessions:sessionBatch.length,protectedWithData:candidates.length-safe.length,remainingEligible:safe.length-ready.length,cutoff};
});}
/** Editor/time-trigger only; not exposed by dispatch_. Revoked/expired sessions only. */
function cleanupSessions(){return cleanupLocked_('cleanupSessions',()=>{
 const current=now_(),all=read_('세션'),expired=all.filter(s=>s.revoked||(s.expiresAt&&s.expiresAt<=current));
 const batch=expired.slice(0,CFG.SESSION_CLEANUP_BATCH);deleteRows_('세션',batch);
 return {deleted:batch.length,remainingEligible:expired.length-batch.length,checkedAt:current};
});}
/** GAS editor-only end-to-end login measurement; random temporary credential stays in memory.
 * Script Property MEASURE_LOGIN_ITERATIONS overrides benchmark rounds only (NOT live accounts).
 * One sample per execution; repeat >=5 times. No credential/token/account ID is logged.
 */
function measureLogin(){
 const configured=props_().getProperty('MEASURE_LOGIN_ITERATIONS'),iterations=configured?Number(configured):CFG.PASSWORD_ITERATIONS;
 need_(Number.isInteger(iterations)&&iterations>=10000&&iterations<=2000000,'측정 반복 횟수는 10,000~2,000,000 정수');
 const id='MEASURE_'+uid_().replace(/-/g,''),pw=uid_()+uid_(),salt=uid_()+uid_();
 // Fixture construction is deliberately excluded from measured login time.
 const passwordHash=password_(pw,salt,iterations),createdAt=now_();
 const account={id,ownerSite:id,version:1,updatedAt:createdAt,deleted:false,siteName:'[임시] 로그인 성능 측정',role:'site',salt,passwordHash,iterations,active:true,failures:0,lockedUntil:null,authVersion:1};
 const timing={iterations};let result;
 try{
  locked_(()=>commit_([{sheet:'사업장계정',value:account}]));
  login_({siteId:id,password:pw},timing);
  result={runtime:'Google Apps Script V8',measuredAt:now_(),...timing,includesBrowserNetwork:false};
 }finally{
  // Cleanup also runs after a login error. Re-read row positions inside the lock.
  locked_(()=>{deleteRows_('세션',read_('세션').filter(s=>s.accountId===id));const a=rowById_('사업장계정',id);if(a)deleteRows_('사업장계정',[a]);});
 }
 console.log(JSON.stringify(result));return result;
}
function seedDemo(){return locked_(()=>{
 need_(props_().getProperty('ALLOW_DEMO_SEED')==='YES','ALLOW_DEMO_SEED=YES 설정 필요');need_(read_('메뉴').length===0&&read_('레시피').length===0,'비어 있는 시연 저장소에서만 실행 가능');
 const a=read_('사업장계정').find(x=>x.role==='admin'&&x.active&&!x.deleted);need_(a,'관리자 초기화 필요');const at=stamp_(),cs=[],events=[];
 ['고추장류','간장류','소스류','육수류','기타'].forEach((name,i)=>cs.push({sheet:'레시피유형',value:{id:'demo-type-'+i,ownerSite:a.id,version:1,updatedAt:at,deleted:false,name,sortOrder:i,author:'시연 생성'}}));
 for(let i=0;i<5000;i++)cs.push({sheet:'메뉴',value:{id:'demo-menu-'+String(i).padStart(5,'0'),ownerSite:a.id,version:1,updatedAt:at,deleted:false,name:'[가상] '+['돈육고추장볶음','닭간장조림','두부조림','버섯볶음','맑은채소국'][i%5]+' '+(i+1),recipeCode:'DEMO-'+String(i).padStart(5,'0'),ingredientCode:'VIRTUAL-'+i%100,guideG:80+i%120,weightBasis:'배식',yieldPct:null,tolerancePct:null,siteTolerancesJson:'{}',allergens:'시연: 미확인',scope:'all',verification:'미검증',author:'시연 생성'}});
 const r={id:'demo-recipe-1',ownerSite:a.id,version:1,updatedAt:at,deleted:false,menuId:'demo-menu-00000',name:'[가상] 돈육고추장',typeId:'demo-type-0',baseServings:1000,container:'6인치 2바트 (용기 표기 예시)',servingSalinity:null,potSalinity:null,notes:'기준 1,000인분은 계산 시연용 임의 가정. 맛·염도·용기 수용량 미검증.',mainIngredientId:'demo-ingredient-0',verification:'미검증',author:'시연 생성',copiedFrom:''};cs.push({sheet:'레시피',value:r});
 [['고추장',14,'kg'],['고운고춧가루',3,'kg'],['설탕',1.5,'kg'],['물엿',4.5,'kg'],['다진마늘',1,'kg'],['진간장',4,'L'],['물',4,'L'],['후추',null,'']].forEach((v,i)=>cs.push({sheet:'레시피재료',value:{id:'demo-ingredient-'+i,ownerSite:a.id,version:1,updatedAt:at,deleted:false,recipeId:r.id,name:v[0],quantity:v[1],unit:v[2],quantityText:i===7?'조금':'',required:i!==7,note:'시연',sortOrder:i}}));
 cs.push({sheet:'변경이력',value:{id:at+'|'+uid_(),updatedAt:at,ownerSite:a.id,actorId:a.id,author:'시연 생성',entity:'seed',entityId:'demo',operation:'seedDemo',afterJson:JSON.stringify({menus:5000,recipes:1})}});
 // Group appends per sheet to stay below request count/overhead limits; still one atomic call.
 const grouped={};cs.forEach(c=>(grouped[c.sheet]||(grouped[c.sheet]=[])).push(cells_(c.sheet,c.value)));
 const mark=rowById_('완료영수증','__watermark__');need_(mark,'먼저 setup() 실행 필요');
 const requests=Object.keys(grouped).map(s=>({appendCells:{sheetId:db_().getSheetByName(s).getSheetId(),rows:grouped[s],fields:'userEnteredValue'}}));
 requests.push({updateCells:{start:{sheetId:db_().getSheetByName('완료영수증').getSheetId(),rowIndex:mark._row-1,columnIndex:0},rows:[cells_('완료영수증',{...mark,updatedAt:at})],fields:'userEnteredValue'}});
 Sheets.Spreadsheets.batchUpdate({requests},ssId_());
 props_().deleteProperty('ALLOW_DEMO_SEED');return {menus:5000,recipes:1,demo:true};
});}
function ssId_(){return db_().getId();}
/** Pure JS SHA-256/HMAC/PBKDF2 avoids 600,000 remote Utilities calls.
 * Verified against Node crypto vectors in the bundled test. 32-byte derived key.
 */
const K256=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function utf8_(s){return Array.from(unescape(encodeURIComponent(s)),c=>c.charCodeAt(0));}
function hex_(bytes){return bytes.map(b=>(b&255).toString(16).padStart(2,'0')).join('');}
function sha_(input){
 const b=input.slice(),len=b.length*8;b.push(128);while(b.length%64!==56)b.push(0);for(let j=7;j>=0;j--)b.push(j>=4?0:(len>>>j*8)&255);
 const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19],w=new Array(64),rr=(x,n)=>(x>>>n)|(x<<(32-n));
 for(let off=0;off<b.length;off+=64){for(let i=0;i<16;i++)w[i]=(b[off+i*4]<<24)|(b[off+i*4+1]<<16)|(b[off+i*4+2]<<8)|b[off+i*4+3];for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2];w[i]=((rr(x,7)^rr(x,18)^(x>>>3))+w[i-16]+(rr(y,17)^rr(y,19)^(y>>>10))+w[i-7])|0;}
 let [a,c,d,e,f,g,j,k]=h;for(let i=0;i<64;i++){const t1=(k+(rr(f,6)^rr(f,11)^rr(f,25))+((f&g)^(~f&j))+K256[i]+w[i])|0,t2=((rr(a,2)^rr(a,13)^rr(a,22))+((a&c)^(a&d)^(c&d)))|0;k=j;j=g;g=f;f=(e+t1)|0;e=d;d=c;c=a;a=(t1+t2)|0;}[a,c,d,e,f,g,j,k].forEach((v,i)=>h[i]=(h[i]+v)|0);
 }const out=[];h.forEach(v=>{for(let i=3;i>=0;i--)out.push((v>>>i*8)&255);});return out;
}
function hmac_(key,msg){if(key.length>64)key=sha_(key);const i=[],o=[];for(let n=0;n<64;n++){i.push((key[n]||0)^54);o.push((key[n]||0)^92);}return sha_(o.concat(sha_(i.concat(msg))));}
function pbkdf2_(password,salt,iterations){let u=hmac_(password,salt.concat([0,0,0,1])),out=u.slice();for(let n=1;n<iterations;n++){u=hmac_(password,u);for(let i=0;i<32;i++)out[i]^=u[i];}return hex_(out);}
function password_(password,salt,iterations){return pbkdf2_(utf8_(password),utf8_(salt),iterations);}
function equal_(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;}

```
