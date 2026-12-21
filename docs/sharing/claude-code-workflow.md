# Claude Code 정석 활용 가이드 (AutoDocsGen 경험 기반)

> 2026-10-13 작성.
> 이 프로젝트를 Claude Code로 진행하며 겪은 일을 바탕으로, "처음부터 정석대로 썼다면 어떻게 했을까"를 정리했다.
> 도구의 기능 이름과 설정 방식은 버전에 따라 달라질 수 있으니 적용 전에 `/help`나 공식 문서로 확인한다.

## 0. 요약

| 원칙 | 한 줄 설명 |
|---|---|
| 1. 기억은 파일에 둔다 | 세션은 끊기고 압축된다. 규칙·결정·현황은 `CLAUDE.md`와 `docs/`에 적는다 |
| 2. 큰 일은 계획부터 | 범위·선택지를 먼저 정하고(계획 모드, 질문) 구현한다 |
| 3. 기능 하나 = 브랜치 하나 = 커밋(PR) 하나 | 되돌리기 쉽고 리뷰하기 쉬운 단위로 쪼갠다 |
| 4. 검증은 자동으로 | 테스트·타입 검사·e2e를 훅과 명령으로 강제한다 |
| 5. 반복 절차는 명령으로 | 문서 동기화, 출시 절차를 슬래시 명령으로 만든다 |
| 6. 세션은 작업 단위로 | 한 기능이 끝나면 새 세션. 인수인계는 파일이 한다 |
| 7. 폐쇄망·보안 규칙은 명문화 | "외부 전송 금지" 같은 제약을 `CLAUDE.md`에 적어 매번 지키게 한다 |

## 1. 구성 요소 한눈에

| 요소 | 위치 | 용도 | 이 프로젝트에서는 |
|---|---|---|---|
| `CLAUDE.md` | 저장소 루트 | 매 세션 시작 때 읽는 프로젝트 규칙·명령·주의점 | 사용 중(실행, 테스트, 보안, KRDS, 마이그레이션 목록) |
| 슬래시 명령 | `.claude/commands/*.md` | 자주 하는 절차를 `/이름`으로 실행 | 이번에 `docs-sync`, `ship` 추가 |
| 스킬 | `.claude/skills/` 등 | 필요할 때 불러오는 전문 지침(코드 리뷰, 보안 점검 등) | `/code-review`, `/security-review` 사용 가능 |
| 훅 | `.claude/settings.json` | 도구 사용 전후·종료 시 자동 실행(검사, 차단) | 아직 없음(7장 예시) |
| 권한 설정 | `.claude/settings.json`(공유) / `settings.local.json`(개인) | 허용·거부할 명령 | 공유 설정 추가: 읽기·테스트·빌드·`git push origin main` 허용, 강제 푸시·`reset --hard`·`rm -rf` 거부 |
| 서브에이전트 | `.claude/agents/*.md`, 도구 기본 제공 | 넓은 조사·독립 검토를 본 대화와 분리 | 전용 3개 추가(5장 끝) |
| 메모리 | 사용자 홈의 프로젝트 메모리 | 사용자 선호·피드백 등 세션을 넘는 기억 | 사용 중 |
| 계획 모드 | 도구 기능 | 코드를 건드리지 않고 계획을 세우고 승인받기 | 큰 기능 전에 권장 |

## 2. 이 프로젝트에서 있었던 일 → 정석 대응

| 겪은 일 | 정석 대응 |
|---|---|
| 작성 진도·SDD 목차 자동 생성·홈 재배치·일정 기능이 한 커밋에 묶임 | 기능마다 브랜치·커밋. 커밋 메시지에 "왜"를 적고, 병합 전 `/code-review` |
| 매뉴얼·캡처·ERD·보안 점검 문서가 기능보다 늦게 갱신됨 | `/docs-sync` 명령을 기능 완료 정의(Definition of Done)에 포함 |
| 산출물 선택 e2e가 SDP 생성이 느려진 뒤에야 실패(경쟁 상태) | 기능마다 전체 테스트·e2e 실행. 훅 또는 `/ship`이 강제 |
| 긴 세션에서 컨텍스트가 압축되어 앞선 결정의 이유가 요약에만 남음 | 결정은 `docs/status/progress.md`·`CLAUDE.md`에 즉시 기록. 기능이 끝나면 `/clear` 후 새 세션 |
| 삽화 이미지 생성: 31GB 다운로드, 한 장 13~15분 | 무거운 실험은 먼저 한 건으로 시간·용량 측정 → 진행 여부 결정 |
| 새 라우트를 `access.ts`에 분류하지 않으면 403 | 이미 `CLAUDE.md`에 규칙 + 테스트가 검사 → 좋은 사례. 이런 "실패하는 테스트"가 가장 강한 가드다 |
| 사용자 요청이 중간에 끼어듦(메뉴 개편, 이름 표시 등) | 현재 작업을 마무리·커밋한 뒤 다음 요청을 새 브랜치로. 진행 중에 섞이면 커밋이 다시 뭉친다 |

## 3. 기능 하나를 진행하는 권장 사이클

```
1) 계획   : 계획 모드로 범위·선택지·영향 파일 확정 (애매하면 질문 → 사용자 결정)
2) 브랜치 : git switch -c feature/<이름>
3) 구현   : 작게 나눠서. 순수 함수(규칙)와 화면·API를 분리하면 테스트가 쉽다
4) 검증   : 단위·API 테스트 → 화면 확인(스크린샷) → e2e
5) 문서   : /docs-sync (매뉴얼, 도움말, openapi, progress, 캡처, PDF)
6) 점검   : /code-review, 새 라우트·파일 처리가 있으면 /security-review
7) 출시   : /ship (빌드, 전체 테스트, 커밋, 푸시, 서비스 재시작)
8) 정리   : docs/progress.md에 남은 일 기록 → 필요하면 /clear
```

### 완료 정의(DoD) 체크리스트
- [ ] `./verify.sh` 통과(타입 검사·lint(서버·웹)·KRDS·서버 시험 두 DB·e2e, 실패를 숨기지 않고 보고)
- [ ] 푸시한 뒤 GitHub Actions CI(`ci.yml`: 타입 검사·lint·KRDS·서버 시험 두 DB, e2e는 손으로·매주)가 통과했다
- [ ] 화면을 실제로 열어 확인했다(캡처 포함)
- [ ] 새 라우트는 `access.ts` RULES에 분류, 5xx에 원문 오류 없음
- [ ] DB 변경은 `db/schema*.sql`과 `db/migrations/` 양쪽에 반영, `CLAUDE.md` 마이그레이션 목록 갱신
- [ ] 매뉴얼·도움말·`api/openapi.yaml`·`docs/status/progress.md`·`docs/security/security-review.md` 갱신
- [ ] 외부 CDN·외부 전송 없음(폐쇄망)

## 4. CLAUDE.md 작성법

### 담을 것
1. **명령**: 실행, 테스트, 빌드, 시드(복사해서 바로 실행되는 형태)
2. **구조의 비자명한 규칙**: 코드만 봐서는 알 수 없는 것(예: "새 라우트는 RULES에 넣는다", "자동 생성 블록은 직접 고치면 갱신이 멈춘다")
3. **금지·주의**: 외부 CDN 금지, 개발 계정은 개발 전용, 파괴적 작업은 승인 후
4. **문서 지도**: 어떤 주제는 어느 문서에 있는지(`docs/README.md`로 링크)
5. **작업 방식 규칙**: "커밋·푸시는 요청할 때만", "기능 완료 시 `/docs-sync`"

### 담지 않을 것
- 코드를 읽으면 바로 아는 것(파일 목록, 함수 설명)
- 자주 바뀌는 수치(테스트 개수 등) → `docs/status/progress.md`에
- 긴 설계 설명 → `docs/`에 쓰고 `CLAUDE.md`에는 링크만

### 템플릿
```markdown
# 프로젝트
한 줄 설명

## 실행 · 테스트
- 실행: `...`
- 테스트: `...` (설명 한 줄)

## 반드시 지킬 규칙
- (어기면 깨지는 것 위주로, 이유 포함)

## 작업 방식
- 기능 완료 정의: 테스트 통과 → 화면 확인 → `/docs-sync`
- 커밋·푸시는 요청받았을 때만. 커밋 메시지는 "무엇"보다 "왜"

## 문서 안내
- 시작점: `docs/README.md`
```

이 저장소의 `CLAUDE.md`는 1~5를 모두 담고 있다.

## 5. 슬래시 명령

`.claude/commands/`에 마크다운 파일을 두면 `/파일명`으로 실행된다.
이 저장소에 두 개를 추가했다.

| 명령 | 파일 | 하는 일 |
|---|---|---|
| `/docs-sync` | `.claude/commands/docs-sync.md` | 이번 변경이 영향을 주는 문서·도움말·API 명세·캡처·PDF를 점검하고 갱신 |
| `/ship` | `.claude/commands/ship.md` | 빌드 → 전체 테스트·e2e → 커밋 → 푸시 → 서비스 재시작 |

명령 파일은 "다음 순서로 해라"를 적은 지시문이다.
프로젝트가 바뀌면 파일을 고쳐 계속 쓴다.

### 서브에이전트(프로젝트 전용 검토자)

`.claude/agents/*.md`에 역할과 허용 도구를 적어 두면 Claude가 별도 컨텍스트에서 그 역할로 일한다.
리뷰어는 새 눈으로 보게 하려고 **읽기 전용**으로 둔다.

| 이름 | 역할 | 도구 | 호출 예 |
|---|---|---|---|
| `security-reviewer` | 새 라우트·업로드·SQL·HTML 출력·외부 연동을 시큐어 코딩 기준으로 점검 | 읽기 + 조회용 Bash | "security-reviewer로 이번 변경분을 점검해줘" |
| `docs-sync-checker` | 변경이 영향을 주는 문서·도움말·API 명세·캡처의 누락 점검 | 읽기 + 조회용 Bash | "docs-sync-checker로 빠진 문서를 찾아줘" |
| `test-triager` | 실패한 테스트·e2e를 재현해 코드 결함, 테스트 결함, 경쟁 상태, 환경 문제로 분류 | 읽기 + 실행 | "test-triager로 이 e2e 실패 원인을 분류해줘" |

- 리뷰어에게는 "정확성과 요구사항에 영향을 주는 것만 지적"하게 한다(과잉 수정 방지).
  세 에이전트 모두 그 형식으로 보고하도록 적어 두었다.
- 작은 수정에는 쓰지 않는다.
  서브에이전트는 토큰을 따로 쓴다.
- `.gitignore`는 `.claude/agents/`, `.claude/commands/`, `.claude/settings.json`만 저장소에 올리고 개인 설정(`settings.local.json`)은 제외한다.

## 6. 세션 관리

- **한 세션 = 한 기능**.
  끝나면 `/clear`(또는 새 세션).
- 대화가 길어지면 자동으로 요약되므로, **결정과 이유는 그 자리에서 파일에 적는다**(남은 일은 `docs/status/progress.md`, 지난 일·바뀐 결정은 `docs/status/history.md`, 규칙은 `CLAUDE.md`).
- 이전 세션의 일을 이어갈 때는 `CLAUDE.md`와 `docs/status/progress.md`를 먼저 읽게 한다.
- 사용자가 중간에 새 요청을 하면 "지금 하던 것 마무리 → 커밋 → 새 요청"의 순서를 합의한다.

## 7. 훅 예시 (아직 적용하지 않음)

훅은 Claude가 아니라 도구가 실행하므로 "잊지 않게" 만드는 가장 확실한 방법이다.
`.claude/settings.json`에 넣는 예시:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command", "command": "cd \"$CLAUDE_PROJECT_DIR\" && (cd server && npx tsc --noEmit -p . 2>&1 | head -5); (cd web && npx tsc --noEmit 2>&1 | head -5)" }
        ]
      }
    ]
  }
}
```

- 위 예시는 파일을 고칠 때마다 서버·웹 타입 검사를 돌려 오류를 바로 보여 준다(느리면 웹·서버 중 하나만 남긴다).
- 종료 시 테스트를 강제하는 `Stop` 훅도 가능하지만, 전체 테스트가 1~2분이라 `/ship`에서 돌리는 편이 낫다.
- 설정은 `/update-config` 안내를 따르거나 직접 편집한다.
  적용 전에 팀과 합의한다.

## 8. 권한과 안전

- 허용 목록은 **읽기 전용 명령**(`git status`, `npm test`, `lsof`)부터 넓힌다.
  삭제·강제 푸시·DB 초기화는 항상 확인을 받는다.
- 이 프로젝트의 고정 규칙: 외부 서비스로 문서 내용을 보내지 않는다(로컬 LLM만), 외부 CDN을 쓰지 않는다, 개발 계정·비밀번호를 운영에 쓰지 않는다.
- 사용자의 실제 비밀번호·키는 파일·메모리·커밋에 남기지 않는다.
- 큰 파일·빌드 산출물(예: Windows 설치 파일)은 `.gitignore`나 별도 배포 경로로 관리하고, 만드는 스크립트를 저장소에 둔다(스크립트 없이 산출물만 있으면 지운 뒤 다시 만들 수 없다 — `history.md` 2026-10-14).

## 9. 흔한 함정

| 함정 | 예방 |
|---|---|
| "고쳤습니다"만 말하고 확인 안 함 | 화면·테스트 결과를 근거로 보고. 실패하면 실패라고 보고 |
| 통과를 위해 테스트를 약하게 고침 | 테스트가 틀렸는지, 코드가 틀렸는지 원인을 먼저 확인 |
| 서버 변경 후 빌드 없이 e2e | e2e는 `dist`를 쓴다 → 변경 후 빌드(`/ship`이 순서를 보장) |
| 요청 범위를 넘는 리팩터링 | 요청 안에서만 고치고, 발견한 숙제는 `progress.md`에 기록 |
| 문서 갱신 누락 | DoD 체크리스트와 `/docs-sync` |

## 10. 참고
- 이 프로젝트의 규칙·명령: 저장소 루트 `CLAUDE.md`
- 진행 현황·남은 일: [progress.md](../status/progress.md)
- 보안 점검: [security-review.md](../security/security-review.md)

## 11. 참고 자료 (2026-10-13 확인)

### 공식 문서(code.claude.com/docs/en/…)
권장 학습 순서: Quickstart(`quickstart`) → How Claude Code works(`how-claude-code-works`) → CLAUDE.md와 메모리(`memory`) → 권한(`permissions`, `permission-modes`) → Common workflows(`common-workflows`) → Skills(`skills`)·Hooks(`hooks-guide`) → Subagents(`sub-agents`)·Worktrees(`worktrees`).
그 밖에 `best-practices`, `features-overview`, `mcp`, `settings`, `costs`, `commands`, `cli-reference`, `security`.

### 강의
- Anthropic Academy(anthropic.skilljar.com): Claude Code 101, Claude Code in Action, Introduction to agent skills, Introduction to subagents.
  차시 수와 분량은 사이트 소개 페이지에 표시되지 않아 확인하지 못했다.

### 글과 서적
- 블로그: "Steering Claude Code: when to use CLAUDE.md, skills, hooks, and subagents"(Michael Segner, claude.com/blog).
  예전 Anthropic 엔지니어링 글 "Best practices"는 공식 문서(`best-practices`)로 이전되었다.
- 서적(유료, 웹 검색 기준): Eden Marco, *Agentic Coding with Claude Code*(Packt, 2026년 3월, 376쪽). 『혼자 공부하는 바이브 코딩 with 클로드 코드』(전자책 2025-12-08).
  무료로 읽을 수 있는 서적은 확인하지 못했다.
- 세미나 자료에 있던 편집자P(youtube.com/@editorp89) 채널과 저서 정보는 이전 자료 기준이며 확인하지 못했다.

문서의 수치(예: 200줄 권장, 서브에이전트 한도, 평균 비용)와 설정 방식은 작성 시점 기준이며 버전에 따라 바뀔 수 있다.
적용 전에 최신 문서로 확인한다.
