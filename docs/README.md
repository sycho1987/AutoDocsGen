# AutoDocsGen 문서 안내

| 보려는 것 | 문서 |
|---|---|
| 사용 방법 | [manual/manual.md](manual/manual.md) · [PDF](manual/AutoDocsGen-사용자매뉴얼.pdf) |
| 지금까지의 진행·남은 이슈 | [progress.md](progress.md) |
| 필수/선택·엄격/유연 규칙 | [tailoring-rules.md](tailoring-rules.md) |
| KRDS 준수 현황(공식 소스 대조) | [krds-compliance.md](krds-compliance.md) |
| 절 분류(필수·조건부·선택·구분용·자동) | [section-classification.md](section-classification.md) |
| 문서별 다이어그램과 자동 생성 | [diagrams-guide.md](diagrams-guide.md) |
| 보안 점검 결과·남은 위험·권고 | [security-review.md](security-review.md) |
| OWASP Top 10:2025·API Top 10 점검표·침투성 시험 | [owasp-review.md](owasp-review.md) |
| 도식(Mermaid) 작성 가이드 — 코드를 몰라도 쓰는 법, 유형별 예시, 오류 해결 | [manual/manual.md 부록 D](manual/manual.md) |
| 산출문서 간 공유 항목(문서별 공유 절, 공유 블록 후보) | [shared-items.md](shared-items.md) |
| 화면 흐름도·ERD(데이터 구조) | [architecture.md](architecture.md) |
| 한글(HWPX)·Word 내보내기 구조·검증 상태 | [export-office.md](export-office.md) |
| 연구소 AX 사례 공유 초안 | [AX 사례 국방 SW 산출문서 작성 지원도구 (AutoDocsGen).md](AX%20%EC%82%AC%EB%A1%80%20%EA%B5%AD%EB%B0%A9%20SW%20%EC%82%B0%EC%B6%9C%EB%AC%B8%EC%84%9C%20%EC%9E%91%EC%84%B1%20%EC%A7%80%EC%9B%90%EB%8F%84%EA%B5%AC%20%28AutoDocsGen%29.md) |
| Claude Code 정석 활용 가이드(작업 사이클, CLAUDE.md·슬래시 명령·훅, 체크리스트) | [claude-code-workflow.md](claude-code-workflow.md) |
| 세미나 자료 "말로 시키면, 만들어 준다"(Claude Code 입문·정석 활용·적용 사례) | [seminar/ClaudeCode_바이브코딩_세미나_v5.pptx](seminar/ClaudeCode_%EB%B0%94%EC%9D%B4%EB%B8%8C%EC%BD%94%EB%94%A9_%EC%84%B8%EB%AF%B8%EB%82%98_v5.pptx) |
| Windows standalone 데모(완전 폐쇄망, 설계·검증 결과) | [windows-standalone.md](windows-standalone.md) — `windows` 브랜치 전용 |
| 개발 환경·테스트·명령 | 프로젝트 루트의 `CLAUDE.md` |

빠른 시작: `./run-dev.sh`(Windows는 `.\run-dev.ps1`) → 브라우저 `http://localhost:3001` → `dev@autodocsgen.local` / `dev1234` → 데모가 필요하면 `cd server && npm run seed:demo`. Windows에서 설치 없이 완전 폐쇄망 데모를 시연하려면 `AutoDocsGen-Demo.zip`(부록 E, `windows-standalone.md`).
