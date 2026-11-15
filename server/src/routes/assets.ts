import { Router } from "express";
import { asyncHandler, notFound } from "../http";
import { projectsUsingAsset } from "../services/blocks";
import { readAsset } from "../services/uploads";
import { accessOf } from "../access";

// 업로드한 이미지를 내려준다. 로그인이 필요하고, 그 이미지가 쓰인 프로젝트의 참여자(또는 전체 관리자)만 받을 수 있다.
// 이미지는 무작위 이름이라 이름 하나로 그 이미지가 쓰인 블록 → 프로젝트를 찾아 참여 여부를 확인한다.
export const assetsRouter = Router({ caseSensitive: true });

assetsRouter.get("/assets/:name", asyncHandler(async (req, res) => {
  const asset = readAsset(req.params.name);
  if (!asset) throw notFound();
  const user = req.user!;
  if (user.role !== "ADMIN") {
    const rows = (await projectsUsingAsset(req.params.name)).map((p) => ({ p }));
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
