import type { RequirementMeta } from "../../api/traceability-types";

/** 이 요구사항이 들어가는 절 안내("SRS 2.8"). 체계 요구사항(담당 CSCI 없음)은 SSRS의 절. */
export function sectionLabel(meta: RequirementMeta | null, r: { category: string; subcategory: string | null; deviceId: string | null }, subcategory = r.subcategory): string {
  const list = meta?.subcategories.filter((s) => s.category === r.category) ?? [];
  const sub = list.find((s) => s.code === subcategory) ?? list[0];
  if (!sub) return "";
  return r.deviceId ? `SRS ${sub.srs ?? "-"}` : `SSRS ${sub.ssrs}`;
}
