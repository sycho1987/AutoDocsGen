# 참고 자료 (reference/)

이 폴더의 자료는 보안 규정에 따라 저장소에 올리지 않는다(`.gitignore`, 이 README만 포함).
새 PC에서는 기관에서 받은 원본을 아래 위치에 둔다.
서버 실행에는 필요 없다(양식 구조는 `server/src/seed-data`, 한글 서식 조각은 `server/assets/hwpx`에 반영되어 있다).

| 폴더 | 내용 | 쓰는 곳 |
|---|---|---|
| `format/2024-6/`, `format/2022-6/` | 국방 SW 기술문서 양식(매뉴얼 판별): 별첨1-1(작성 가이드), 별첨1-2(작성서식·기술문서 목록·표준 목차), 문서별 서식(2024: 별첨1-3~1-17, 2022: 별첨1-3~1-14, 시험 문서 STP·STD·STR). `.hwp` 원본, `.hwpx` 변환본, `.pdf` 변환본 | `server/scripts/build_hwpx_templates.py`(두 판의 `.hwpx` → 한글 서식 조각), `server/scripts/build_standard_toc.py`(2024 별첨1-2 `.pdf` → 표준 목차), `server/scripts/build_manual_2022.py`(2022 `.pdf` → 서식 대조), `server/test/rhwpVerify.test.ts`(2024 별첨1-5 `.hwp`, 없으면 건너뜀) |
| `format/report/` | 「보고서 작성 및 관리요령」 전문(`.hwp` 또는 `.hwpx`) | `server/scripts/build_report_form.py`(별지 제1호 → 일반보고서 서식, 결과도 저장소에 올리지 않는다) |
| `guide/2024-6/`, `guide/2022-6/` | 「무기체계 소프트웨어 개발 및 관리 매뉴얼」 본문·부록(PDF): 2024-6호 개정안, 2022-6호 원안 | 규칙의 근거(문서 기본 선택, 테일러링, 검토회의 준비도). 코드가 읽지는 않는다 |
| `ci/` | 국방과학연구소 로고 원본(`.ai`, `.png`, `.jpg`) | 쓰지 않는다. 화면 로고는 `web/public`에 있다 |
| `samples/` | 양식으로 작성해 본 문서 | 쓰지 않는다(참고용) |

- 파일 이름은 NFC로 둔다(macOS에서 받은 파일은 한글 자모가 나뉜 NFD일 수 있어 Windows·스크립트에서 이름이 어긋난다).
- 판별 차이와 도구의 처리는 `docs/rules/manual-versions.md`.
- 양식이 바뀌면 `format/<판>/`의 파일을 바꾸고 위 스크립트를 다시 실행한 뒤 `cd server && npm run seed`, `npm test`로 확인한다.
