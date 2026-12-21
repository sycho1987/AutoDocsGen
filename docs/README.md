# AutoDocsGen 문서 안내

빠른 시작: `./start.sh`(또는 `./run-dev.sh`) → 브라우저 `http://localhost:3001` → `dev@autodocsgen.local` / `dev1234` → 데모가 필요하면 `cd server && npm run seed:demo`("해안감시체계 시연(2024-6호)"·"(2022-6호)" 프로젝트, 매뉴얼 부록 C).

문서는 종류별 폴더에 둔다.
지난 일·바뀐 결정·해결한 이슈는 `status/history.md`(버전별 요약은 `status/release-notes.md`)에만 적고, 나머지 문서에는 지금 상태만 적는다.

| 폴더 | 종류 |
|---|---|
| `manual/` | 쓰는 사람을 위한 사용자 매뉴얼 |
| `status/` | 현황(지금 상태)과 이력(지난 일) |
| `rules/` | 양식에서 나온 규칙과 분석(테일러링·절 분류·식별자·공유 항목) |
| `design/` | 설계·구조와 기능별 기술 문서 |
| `security/` | 보안 점검 결과와 남은 위험 |
| `sharing/` | 발표·공유 자료(작성 시점의 내용 그대로 둔다) |

## manual — 쓰는 사람
| 문서 | 내용 |
|---|---|
| [manual/manual.md](manual/manual.md) · [PDF](manual/AutoDocsGen-사용자매뉴얼.pdf) | 사용자 매뉴얼. 데모 프로젝트는 부록 C, 도식(Mermaid) 작성 가이드는 부록 D |
| [manual/windows-install.md](manual/windows-install.md) · [PDF](manual/AutoDocsGen-Windows-설치사용안내.pdf) | Windows 설치판 설치·사용 안내(설치 파일과 함께 배포) |
| [manual/operations.md](manual/operations.md) | 운영 안내(관리자): 설치, 새 버전으로 올리기(마이그레이션), 백업·복구, 자동 다시 시작 |

## status — 현황 · 이력
| 문서 | 내용 |
|---|---|
| [status/progress.md](status/progress.md) | 지금 상태: 기능 현황, 품질, 남은 일, 알려진 한계, 운영 전 할 일 |
| [status/history.md](status/history.md) | 개발 이력: 날짜별 변경, 바뀐 결정·없앤 것, 해결한 이슈, 보안 점검 기록, 도식 실험 기록 |
| [status/release-notes.md](status/release-notes.md) | 버전 이력: 버전별 변경 요약(보고·공유용) |

## rules — 규칙 · 분석 (양식 기준)
| 문서 | 내용 |
|---|---|
| [rules/tailoring-rules.md](rules/tailoring-rules.md) | 문서·절 단위 테일러링 규칙, 작성 규칙 점검, 확인이 필요한 판단 |
| [rules/section-classification.md](rules/section-classification.md) · [.csv](rules/section-classification.csv) | 전 절 분류(필수·조건부·선택·구분용·자동)와 절별 내용 제한 |
| [rules/manual-versions.md](rules/manual-versions.md) | 적용 규정(매뉴얼 2024-6호·2022-6호)의 차이와 도구의 처리 |
| [rules/manual-2022-review.md](rules/manual-2022-review.md) | 2022-6호 서식 절 템플릿과 원본 목차 대조(스크립트가 만든다) |
| [rules/standard-toc-review.md](rules/standard-toc-review.md) | 별첨1-2 기술문서 목록 22종과 표준 목차 대조 결과(스크립트가 만든다) |
| [rules/identifier-rules.md](rules/identifier-rules.md) | 요구사항·설계·시험 식별자 규칙(형식, 백·십·일자리 번호 체계, 구성 연결, 일괄 재부여) |
| [rules/shared-items.md](rules/shared-items.md) | 산출문서 간 공유 절과 공유 블록 후보 |

## design — 설계 · 구조 · 기능별 기술 문서
| 문서 | 내용 |
|---|---|
| [design/architecture.md](design/architecture.md) | 화면 흐름도, 데이터 구조(ERD), 코드 경계(그림은 `design/architecture/`) |
| [design/diagrams-guide.md](design/diagrams-guide.md) | 문서별 필요 도식, 만드는 방식(자동 생성·AI 초안), 구현, 한계 |
| [design/ai-assist.md](design/ai-assist.md) | AI 도우미(선택 기능): 공통 원칙, 기능별 설계, 평가, 한계 |
| [design/export-office.md](design/export-office.md) | 한글(HWPX)·Word(DOCX) 내보내기 구조, 검증 상태, 미확인 가정 |
| [design/project-transfer.md](design/project-transfer.md) | 프로젝트 이전(내보내기·가져오기·합치기): 파일 형식, 합치기 규칙, 한계 |
| [design/rhwp.md](design/rhwp.md) | 한글 문서 읽기(rhwp): 설치, 한글 문서에서 구성·식별자 가져오기 규칙, 한계, 보안 |
| [design/windows-installer.md](design/windows-installer.md) | Windows 설치판: 방식, 구성(설치·데이터 폴더), 빌드(GitHub Actions)와 설치 방법, 남은 일과 한계 |
| [design/krds-compliance.md](design/krds-compliance.md) | KRDS 준수 현황(공식 소스 대조), 확장한 것, 미대조 항목 |

## security — 보안
| 문서 | 내용 |
|---|---|
| [security/security-review.md](security/security-review.md) | 지금의 보안 통제, 남은 위험과 운영 전 권고, 다시 점검하는 방법 |
| [security/owasp-review.md](security/owasp-review.md) | OWASP Top 10:2025·API Top 10:2023 항목별 통제·시험·상태 |

## plans — 계획 · 인계
| 문서 | 내용 |
|---|---|
| [plans/main-improvement-work-order.md](plans/main-improvement-work-order.md) | 2026-12-20 검토의 개선 지시문(A-1~A-12)과 수용 판단 |

## sharing — 개발 방법 · 공유 자료
| 문서 | 내용 |
|---|---|
| 루트 `CLAUDE.md` | 개발 환경·테스트·명령·반드시 지킬 규칙 |
| [sharing/claude-code-workflow.md](sharing/claude-code-workflow.md) | Claude Code 활용 가이드(작업 사이클, CLAUDE.md·슬래시 명령·훅, 체크리스트) |
| [AX 사례 …(AutoDocsGen).md](sharing/AX%20%EC%82%AC%EB%A1%80%20%EA%B5%AD%EB%B0%A9%20SW%20%EC%82%B0%EC%B6%9C%EB%AC%B8%EC%84%9C%20%EC%9E%91%EC%84%B1%20%EC%A7%80%EC%9B%90%EB%8F%84%EA%B5%AC%20%28AutoDocsGen%29.md) | 연구소 AX 사례 공유 초안 |
| [sharing/seminar/…_v5.pptx](sharing/seminar/ClaudeCode_%EB%B0%94%EC%9D%B4%EB%B8%8C%EC%BD%94%EB%94%A9_%EC%84%B8%EB%AF%B8%EB%82%98_v5.pptx) | 세미나 자료 "말로 시키면, 만들어 준다" |
