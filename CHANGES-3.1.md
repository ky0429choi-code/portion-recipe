# v3 → 3.1.0-photo-recipe 변경 (기존 13개 파일 구조 유지)

## 파일
- 수정: `gas/00_Config.gs`(버전·PHOTO·RECIPE_RULES), `01_Schema.gs`(PHOTOS 헤더·레시피 선택 열), `03_Repository.gs`(ensureColumns_), `20_DataService.gs`(삭제 레시피 제외), `90_Router.gs`(라우트·본문 한도), `appsscript.json`(Drive v3, 권한 범위)
- 추가: `gas/21_Recipe_Write.gs`, `gas/22_Photo.gs`, `gas/96_Photo_Tools.gs`(편집기 전용)
- 삭제한 파일: 없음

## GAS 적용 순서 (기존 v3 프로젝트)
1. `appsscript.json` 교체 → 위 파일 수정·추가분 반영(파일 삭제 없음).
2. 편집기에서 `setupPhotos()` 실행(권한 재승인 화면이 뜹니다) → PHOTOS 탭, RECIPES 선택 열, 비공개 사진 폴더 생성.
3. `photoSelfTest()` 실행 → `{"ok":true,...}` 확인. 오류면 권한 범위를 넓히지 말고 문구를 보고.
4. 새 배포 버전으로 갱신(그 전에는 기존 /exec 배포는 이전 버전 그대로).
5. 시간 트리거: `cleanupPhotos` 매일.

## 새 API (모두 로그인 필요)
`recipeCreate / recipeDelete / recipeRestore / recipeTrash`, `photoUpload / photoGet / photoList / photoDelete / photoRestore`
- 레시피 열람: 공통(ownerSiteId 빈 값)은 전체, 사업장이 추가한 레시피는 그 사업장 범위 계정과 관리자만.
- 레시피: 사업장은 `ownerSiteId`가 본인 사업장인 레시피만 추가·삭제·복원. 기존(공통) 레시피는 관리자만. 소프트 삭제(사유 필수, 30일 복원).
- 사진: STANDARD(관리자, 메뉴당 3장) / MEASURED(본인 사업장 메뉴, 메뉴당 3장). 원본 ≤300KB, 썸네일 ≤40KB, JPEG/PNG/WebP(매직바이트 판정). 파일 ID 비노출.

## 미검증(실제 GAS 확인 필요)
- `drive.file` + `UrlFetchApp` 파일 읽기(photoSelfTest), Drive 업로드 지연, 회사망의 Drive 접근·외부 저장 정책.
