import dotenv from "dotenv";
import { Pool } from "pg";
import { SqlitePool } from "./db-sqlite";

dotenv.config();

// routes/*.ts는 pool.query()/pool.connect()/client.query()/client.release()만 쓰므로, 이 최소 인터페이스로
// 라우트 코드를 Postgres(pg.Pool)와 SQLite(db-sqlite.ts의 SqlitePool) 양쪽 모두에서 그대로 재사용한다.
export interface QueryResultLike<T = any> {
  rows: T[];
  rowCount: number | null;
}
export interface QueryableClient {
  query(text: string, params?: unknown[]): Promise<QueryResultLike>;
  release(): void;
}
export interface QueryablePool {
  query(text: string, params?: unknown[]): Promise<QueryResultLike>;
  connect(): Promise<QueryableClient>;
  end(): Promise<void>;
}

// DB_DRIVER=sqlite(SQLITE_PATH가 가리키는 파일)면 포터블 데모용 SQLite를 쓰고, 그 외에는 평소대로 Postgres를 쓴다.
// (server/src/db-sqlite.ts 참고 — pg Pool과 같은 모양의 query()/connect()/end()만 구현한 얇은 호환 계층)
function createPool(): QueryablePool {
  if (process.env.DB_DRIVER === "sqlite") {
    const filePath = process.env.SQLITE_PATH ?? "./autodocsgen.sqlite3";
    return new SqlitePool(filePath);
  }
  return new Pool({ connectionString: process.env.DATABASE_URL });
}

export const pool: QueryablePool = createPool();
