# STEP 1 v1.4 서버 (별도 후보안)

기존 v3(`gas/`)와 **구조가 달라 호환되지 않는** 별도 서버 후보입니다. 기존 `gas/`, `docs/`는 이 브랜치에서 바꾸지 않았습니다.

- 시트 10개, 단일 `Code.gs`, 사진(Drive)·레시피 삭제·읽기 캐시·변경이력 보관 포함
- 적용 순서·미검증 항목: `REVISION-1.4.md`
- 시험: `node server.test.cjs` (모의 GAS/Drive, 72개). 실제 GAS 시험은 아직 하지 않았습니다.
- 실데이터·시트 ID·비밀값 없음. 시험용 가상 값만 포함.

## GAS 업로드 (PC PowerShell, 새 프로젝트)
기존 v3 프로젝트는 교체하지 마세요(구조가 다릅니다). 새 프로젝트로 올립니다.
```powershell
npm i -g @google/clasp        # 처음 한 번
clasp login                   # 브라우저에서 구글 로그인(본인이 직접)
# script.google.com/home/usersettings 에서 "Google Apps Script API" 켜기 (처음 한 번)
cd step1-v1.4
clasp create --type standalone --title "인당량가이드 STEP1 v1.4 (시험)"
clasp push -f                 # .claspignore 때문에 Code.gs, appsscript.json만 올라감
clasp open                    # 편집기에서 setup() → photoSelfTest() 실행(권한 승인은 본인이)
```
