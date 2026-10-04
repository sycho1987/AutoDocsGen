import { Router } from "express";
import { pool } from "../db";
import { asyncHandler, notFound } from "../http";
import { readAsset } from "../services/uploads";
import { accessOf } from "../access";

// 업로드한 이미지를 내려준다. 로그인이 필요하고, 그 이미지가 쓰인 프로젝트의 참여자(또는 전체 관리자)만 받을 수 있다.
// 이미지는 무작위 이름이라 이름 하나로 그 이미지가 쓰인 블록 → 프로젝트를 찾아 참여 여부를 확인한다.
export const assetsRouter = Router();

assetsRouter.get("/assets/:name", asyncHandler(async (req, res) => {
  const asset = readAsset(req.params.name);
  if (!asset) throw notFound();
  const user = req.user!;
  if (user.role !== "ADMIN") {
    const rows = (
      await pool.query(
        `SELECT DISTINCT COALESCE(cb.owner_project_id, pd.project_id) AS p
         FROM content_block_revisions r
         JOIN content_blocks cb ON cb.id = r.block_id
         LEFT JOIN document_sections ds ON ds.id = cb.owner_section_id
         LEFT JOIN project_documents pd ON pd.id = ds.project_document_id
         WHERE CAST(r.payload AS TEXT) LIKE $1`,
        [`%${req.params.name}%`]
      )
    ).rows as { p: string | null }[];
    let allowed = false;
    for (const { p } of rows) {
      if (p && (await accessOf(user.id, user.role, p))) {
        allowed = true;
        break;
      }
    }
    if (!allowed) throw notFound(); // 존재 여부를 알리지 않는다
  }
  res.setHeader("Content-Type", asset.type.mime);
  res.setHeader("Cache-Control", "private, max-age=300");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Disposition", "inline");
  res.send(asset.data);
}));
