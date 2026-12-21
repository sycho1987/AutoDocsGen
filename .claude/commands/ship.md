---
description: 빌드 → 전체 테스트·e2e → 커밋 → 푸시 → 서비스 재시작 (이 명령을 실행한 것이 커밋·푸시 요청이다)
---

다음 순서로 진행한다.
어느 단계든 실패하면 멈추고 실패 내용을 그대로 보고한다(통과한 것처럼 말하지 않는다).

1. `git status`로 변경 범위를 확인한다.
   한 커밋에 서로 다른 기능이 섞여 있으면 기능별로 나눠 커밋할지 먼저 제안한다.
   `AutoDocsGen-Demo/`(휴대용 빌드)는 커밋하지 않는다.
2. 빌드: `cd server && npm run build`, `cd web && npm run build`
3. 검사: `./verify.sh`(타입 검사·API 타입 최신·lint·KRDS·웹 단위 시험·서버 시험 두 DB·e2e를 한 번에, 끝에 결과 표).
   15분 안팎이라 백그라운드로 실행해 결과를 기다린다.
   단계별 결과(시험 개수)와 실패를 그대로 보고한다.
4. (3에 포함) 하나씩 돌려야 하면 `cd server && npm test`, `cd web && npm test`, `cd web && npm run test:e2e`
5. 문서가 코드와 맞는지 `/docs-sync` 기준으로 확인한다(필요하면 먼저 실행).
6. 커밋: 메시지는 첫 줄에 "무엇", 본문에 "왜"를 적고 끝에 공동 작성자 줄을 붙인다.
   `git push origin main`
7. 서비스 재시작: `lsof -ti :3001 | xargs kill; ./start.sh` 후 `curl localhost:3001/health`가 ok인지 확인한다.
8. 결과 요약: 커밋 해시, 테스트 수, 남은 일.
