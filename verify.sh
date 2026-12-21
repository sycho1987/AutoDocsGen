#!/usr/bin/env bash
# 커밋 전 검사를 한 번에 돌리고 결과를 한 표로 보여 준다.
#   ./verify.sh            타입 검사(서버·웹) → lint(서버·웹) → KRDS 점검 → 서버 시험(PostgreSQL·SQLite) → e2e
#   ./verify.sh --quick    e2e를 뺀다(약 4분 단축, 화면을 건드리지 않았을 때)
# 하나가 실패해도 나머지를 계속 돌리고, 끝에 실패한 단계와 그 로그 위치를 알려 준다(종료 코드 1).
# 시험은 각자 임시 DB·업로드 폴더를 쓰므로 개발 DB를 건드리지 않는다(CLAUDE.md "테스트").
set -u
cd "$(dirname "$0")"

QUICK=0
for arg in "$@"; do
  case "$arg" in
    --quick) QUICK=1 ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) echo "알 수 없는 옵션: $arg (--quick, --help)"; exit 2 ;;
  esac
done

LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/autodocsgen-verify-XXXXXX")"
RESULTS=()
FAILED=0

# 단계 실행: $1=이름 $2=폴더 $3...=명령
step() {
  local name="$1" dir="$2"; shift 2
  local log="$LOG_DIR/$(echo "$name" | tr ' /()·' '_____').log"
  local start=$SECONDS
  printf '▶ %s ... ' "$name"
  if (cd "$dir" && "$@") >"$log" 2>&1; then
    local status="통과"
  else
    local status="실패"
    FAILED=1
  fi
  local took=$((SECONDS - start))
  # 시험 개수 요약(Vitest "Tests  N passed", Playwright "N passed")
  local detail
  detail="$(grep -E '^[[:space:]]*Tests[[:space:]]+|^[[:space:]]*[0-9]+ (passed|failed|flaky)' "$log" | tail -3 \
    | sed -E 's/^[[:space:]]+//; s/[[:space:]]+/ /g; s/\|/·/g' | paste -sd ',' - | sed 's/,/, /g')"
  printf '%s (%ss)\n' "$status" "$took"
  RESULTS+=("$status|$name|${took}s|${detail:-}|$log")
}

step "서버 타입 검사" server npx tsc --noEmit -p .
# 웹 tsconfig.json은 참조만 있어 -p .로는 아무것도 검사하지 않는다 — 빌드와 같은 tsc -b를 쓴다.
step "웹 타입 검사" web npx tsc -b
step "API 타입 최신" web npm run check:api --silent
step "서버 lint" server npm run lint --silent
step "웹 lint" web npm run lint --silent
step "KRDS 점검" web npm run check:krds --silent
step "웹 단위 시험" web npm test --silent
step "서버 시험(PostgreSQL)" server npm run test:pg
step "서버 시험(SQLite)" server npm run test:sqlite
if [ "$QUICK" = 0 ]; then
  step "e2e(두 DB)" web npm run test:e2e
fi

echo
echo "| 결과 | 단계 | 시간 | 시험 |"
echo "|---|---|---|---|"
for r in "${RESULTS[@]}"; do
  IFS='|' read -r status name took detail _ <<<"$r"
  echo "| $status | $name | $took | $detail |"
done
[ "$QUICK" = 1 ] && echo "(e2e는 --quick이라 돌리지 않았습니다)"

if [ "$FAILED" = 1 ]; then
  echo
  echo "실패한 단계의 로그:"
  for r in "${RESULTS[@]}"; do
    IFS='|' read -r status name _ _ log <<<"$r"
    [ "$status" = "실패" ] && echo "  $name: $log"
  done
  exit 1
fi
rm -rf "$LOG_DIR"
echo
echo "모두 통과했습니다."
