#!/usr/bin/env bash
# macOS/Linux용 로컬 실행 스크립트 (웹 빌드 결과를 서버가 함께 서빙)
#   ./run-dev.sh          PostgreSQL (server/.env의 DATABASE_URL)
#   DB=sqlite ./run-dev.sh  SQLite (server/autodocsgen.sqlite3, 별도 설치 불필요)
set -e
cd "$(dirname "$0")"

export WEB_DIST_DIR="$PWD/web/dist"
export PORT="${PORT:-3001}"
export JWT_SECRET="${JWT_SECRET:-autodocsgen-local-dev}"
export CORS_ORIGIN="http://localhost:$PORT"

if [ "${DB:-pg}" = "sqlite" ]; then
  export DB_DRIVER=sqlite
  export SQLITE_PATH="$PWD/server/autodocsgen.sqlite3"
  if [ ! -f "$SQLITE_PATH" ]; then
    echo "SQLite DB 초기화..."
    (cd server && node scripts/init_sqlite.js && npm run seed)
  fi
else
  unset DB_DRIVER
  pg_isready -q || { echo "PostgreSQL이 실행 중이 아닙니다. (brew services start postgresql@18)"; exit 1; }
fi

echo "AutoDocsGen: http://localhost:$PORT [${DB:-pg}]  (dev@autodocsgen.local / dev1234)"
( sleep 2 && open "http://localhost:$PORT" ) &
cd server
exec node dist/app.js
