#!/usr/bin/env bash
# 한 번에 실행: 필요하면 의존성 설치·빌드를 하고 서버를 띄운다.
#   ./start.sh              PostgreSQL(server/.env의 DATABASE_URL)로 실행
#   DB=sqlite ./start.sh    SQLite로 실행(별도 설치 불필요)
#   ./start.sh --rebuild    소스가 바뀌지 않았어도 다시 빌드
#   PORT=3005 ./start.sh    다른 포트
set -e
cd "$(dirname "$0")"

# 의존성: node_modules가 없을 때만 설치한다.
for dir in server web; do
  [ -d "$dir/node_modules" ] || { echo "[$dir] 의존성 설치..."; (cd "$dir" && npm install --no-audit --no-fund); }
done

# 빌드: 결과물이 없거나, 소스가 결과물보다 새로울 때(또는 --rebuild)만 한다.
needs_build() {  # $1=폴더 $2=결과물 파일 $3...=소스 경로
  local dir="$1" out="$2"; shift 2
  [ "$REBUILD" = 1 ] && return 0
  [ -f "$dir/$out" ] || return 0
  [ -n "$(find "${@/#/$dir/}" -type f -newer "$dir/$out" 2>/dev/null | head -1)" ]
}
REBUILD=0; [ "$1" = "--rebuild" ] && REBUILD=1
if needs_build server dist/app.js src package.json; then echo "[server] 빌드..."; (cd server && npm run build); fi
if needs_build web dist/index.html src public index.html package.json; then echo "[web] 빌드..."; (cd web && npm run build); fi

# 이미 3001(또는 지정한 포트)에서 실행 중이면 안내만 하고 끝낸다.
PORT="${PORT:-3001}"
if lsof -ti ":$PORT" >/dev/null 2>&1; then
  echo "이미 포트 $PORT 에서 실행 중입니다: http://localhost:$PORT"
  echo "다시 시작하려면: lsof -ti :$PORT | xargs kill && ./start.sh"
  exit 0
fi

exec ./run-dev.sh
