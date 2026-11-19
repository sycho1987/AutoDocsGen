---
description: 이번 변경이 영향을 주는 문서·도움말·API 명세·매뉴얼 캡처·PDF를 점검하고 갱신한다
---

방금 한 변경(`git diff`와 대화 내용 기준)이 영향을 주는 문서를 모두 찾아 최신으로 맞춘다.
빠뜨린 곳이 없는지 하나씩 확인하고, 마지막에 무엇을 고쳤고 무엇을 고치지 않았는지(이유 포함) 보고한다.

점검 목록:
1. `CLAUDE.md` — 새 규칙·명령·마이그레이션 목록(`db/migrations/`)이 바뀌었는가
2. `docs/manual/manual.md` — 화면·동작 설명, 흐름표, 부록(데모 프로젝트)
3. `web/src/help/content.tsx` — 해당 화면의 도움말 항목
4. `api/openapi.yaml` — 새·변경된 라우트
5. `docs/status/progress.md` — 완료 항목, 품질 현황의 테스트 수(실제 실행 결과 기준), 남은 일.
   지금 상태만 적고, 날짜·경위·바뀐 결정·해결한 이슈는 `docs/status/history.md`(1장 맨 위에 오늘 날짜로 한 줄, 결정이 바뀌었으면 2장)
6. `docs/security/security-review.md` — 새 라우트·파일 처리·외부 연동이 있으면 점검 항목 추가
7. `docs/design/architecture.md`, `docs/design/architecture/*.mmd` — 화면 흐름·ERD가 바뀌었으면 수정하고 SVG/PNG 다시 생성
8. `docs/design/diagrams-guide.md`, `docs/rules/tailoring-rules.md`, `docs/design/export-office.md` — 해당 주제를 건드렸을 때만
9. 화면이 바뀌었으면 캡처와 PDF 재생성: `cd web && node scripts/manual-screenshots.mjs`(서버·웹 빌드 후) → `cd server && node scripts/build_manual.js`.
   새 화면은 캡처를 직접 열어 확인한다.

규칙: 커밋·푸시는 하지 않는다(요청받았을 때만).
코드를 바꾸지 말고 문서만 고친다.
사실이 아닌 내용(실행하지 않은 테스트 결과 등)을 쓰지 않는다.
