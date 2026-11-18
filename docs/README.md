# AutoDocsGen 문서 안내

빠른 시작: `./start.sh`(또는 `./run-dev.sh`) → 브라우저 `http://localhost:3001` → `dev@autodocsgen.local` / `dev1234` → 데모가 필요하면 `cd server && npm run seed:demo`.

## 쓰는 사람
| 문서 | 내용 |
|---|---|
| [manual/manual.md](manual/manual.md) · [PDF](manual/AutoDocsGen-사용자매뉴얼.pdf) | 사용자 매뉴얼. 도식(Mermaid) 작성 가이드는 부록 D, 데모 프로젝트는 부록 C |

## 현황 · 계획
| 문서 | 내용 |
|---|---|
| [progress.md](progress.md) | 지금 상태: 기능 현황, 품질, 남은 일, 알려진 한계, 운영 전 할 일 |
| [history.md](history.md) | 개발 이력: 날짜별 변경, 바뀐 결정·없앤 것, 해결한 이슈 |
| [release-notes.md](release-notes.md) | 버전 이력: 버전별 변경 요약(보고·공유용) |
| [windows-standalone.md](windows-standalone.md) | Windows 설치판: 정한 것, 구성(설치·데이터 폴더), 빌드(GitHub Actions)와 설치 방법, 남은 일 |
| [manual/windows-install.md](manual/windows-install.md) · [PDF](manual/AutoDocsGen-Windows-설치사용안내.pdf) | Windows 설치판 설치·사용 안내(설치 파일과 함께 배포) |
| [identifier-rules.md](identifier-rules.md) | 요구사항·설계·시험 식별자 규칙(형식, 백·십·일자리 번호 체계, 구성 연결, 일괄 재부여) |
| [project-transfer.md](project-transfer.md) | 프로젝트 이전(내보내기·가져오기·합치기): 파일 형식, 합치기 규칙, 한계 |

## 규칙 · 분석 (양식 기준)
| 문서 | 내용 |
|---|---|
| [tailoring-rules.md](tailoring-rules.md) | 문서·절 단위 테일러링 규칙, 작성 규칙 점검과 승인 게이트, 확인이 필요한 판단 |
| [standard-toc-review.md](standard-toc-review.md) | 별첨1-2 기술문서 목록 22종과 표준 목차 대조 결과(새 문서 11종 처리 내용) |
| [section-classification.md](section-classification.md) · [.csv](section-classification.csv) | 전 절 분류(필수·조건부·선택·구분용·자동)와 절별 내용 제한 |
| [shared-items.md](shared-items.md) | 산출문서 간 공유 절과 공유 블록 후보 |
| [diagrams-guide.md](diagrams-guide.md) | 문서별 필요 도식, 생성 방식(자동·AI 초안), 실험 결과, 구현 현황 |

## 설계 · 구조
| 문서 | 내용 |
|---|---|
| [architecture.md](architecture.md) | 화면 흐름도, 데이터 구조(ERD), 코드 구조의 경계 |
| [export-office.md](export-office.md) | 한글(HWPX)·Word(DOCX) 내보내기 구조, 검증 상태, 미확인 가정 |
| [rhwp.md](rhwp.md) | 한글 문서 읽기(rhwp): 설치, 한글 문서에서 구성·식별자 가져오기 규칙, 한계, 보안 |
| [krds-compliance.md](krds-compliance.md) | KRDS 준수 현황(공식 소스 대조), 확장한 것, 미대조 항목 |

## 보안
| 문서 | 내용 |
|---|---|
| [security-review.md](security-review.md) | 보안 점검 결과·조치, **남은 위험과 운영 전 권고**, 재점검 방법 |
| [owasp-review.md](owasp-review.md) | OWASP Top 10:2025·API Top 10:2023 항목별 점검표, 침투성 시험 |

## 개발 방법 · 공유 자료
| 문서 | 내용 |
|---|---|
| 루트 `CLAUDE.md` | 개발 환경·테스트·명령·반드시 지킬 규칙 |
| [claude-code-workflow.md](claude-code-workflow.md) | Claude Code 활용 가이드(작업 사이클, CLAUDE.md·슬래시 명령·훅, 체크리스트) |
| [AX 사례 …(AutoDocsGen).md](AX%20%EC%82%AC%EB%A1%80%20%EA%B5%AD%EB%B0%A9%20SW%20%EC%82%B0%EC%B6%9C%EB%AC%B8%EC%84%9C%20%EC%9E%91%EC%84%B1%20%EC%A7%80%EC%9B%90%EB%8F%84%EA%B5%AC%20%28AutoDocsGen%29.md) | 연구소 AX 사례 공유 초안 |
| [seminar/…_v5.pptx](seminar/ClaudeCode_%EB%B0%94%EC%9D%B4%EB%B8%8C%EC%BD%94%EB%94%A9_%EC%84%B8%EB%AF%B8%EB%82%98_v5.pptx) | 세미나 자료 "말로 시키면, 만들어 준다" |
