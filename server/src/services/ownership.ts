import { pool } from "../db";

// "요청으로 받은 id가 이 프로젝트(문서·CSCI)의 것인가"를 확인하는 조회를 한곳에 모은다.
// 다른 프로젝트의 장비·문서·절을 끼워 넣는 것을 막는 검사라 라우트마다 따로 쓰면 빠뜨리기 쉽다.
// 새 라우트가 본문·쿼리로 id를 받으면 저장 전에 여기의 함수로 확인한다(경로의 id는 access.ts가 확인한다).

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };

const exists = async (db: Db, sql: string, params: unknown[]): Promise<boolean> => Boolean((await db.query(sql, params)).rows[0]);

/** CSCI/장비가 이 프로젝트의 것인지 */
export const deviceInProject = (deviceId: string, projectId: string, db: Db = pool) =>
  exists(db, `SELECT 1 AS x FROM devices WHERE id = $1 AND project_id = $2`, [deviceId, projectId]);

/** 문서가 이 프로젝트의 것인지 */
export const documentInProject = (documentId: string, projectId: string | undefined, db: Db = pool) =>
  exists(db, `SELECT 1 AS x FROM project_documents WHERE id = $1 AND project_id = $2`, [documentId, projectId]);

/** 절이 이 문서의 것인지 */
export const sectionInDocument = (sectionId: string, documentId: string, db: Db = pool) =>
  exists(db, `SELECT 1 AS x FROM document_sections WHERE id = $1 AND project_document_id = $2`, [sectionId, documentId]);

/** 요구사항이 이 프로젝트의 것인지 */
export const requirementInProject = (requirementId: string, projectId: string, db: Db = pool) =>
  exists(db, `SELECT 1 AS x FROM requirement_items WHERE id = $1 AND project_id = $2`, [requirementId, projectId]);

/** CSC가 이 CSCI의 것인지(CSU의 상위로 걸 수 있는지) */
export const cscInDevice = (unitId: string, deviceId: string, db: Db = pool) =>
  exists(db, `SELECT 1 AS x FROM software_units WHERE id = $1 AND device_id = $2 AND level = 'CSC'`, [unitId, deviceId]);
