import { QueryableClient } from "../../db";
import { unprocessable } from "../../http";
import { DEFAULT_CATEGORY, deviceToken, Kind, loadRules, nextUnitDesignId, renameItem, TABLES } from "../identifiers";
import { FoundItem, FoundLink, FoundUnit, Recognition } from "./recognize";

// 알아낸 구성·식별자·추적 연결을 프로젝트에 넣는다. 같은 것이 있으면 파일 내용으로 덮어쓴다(사용자 결정, 2026-10-23).
//  - 구성(CSC/CSU): 고른 CSCI 안에서 설계식별자가 같으면(없으면 같은 수준·이름·상위) 같은 항목으로 보고 이름·설계식별자를 바꾼다.
//    파일에 없는 기존 CSC/CSU는 지우지 않는다. 새 항목에 설계식별자가 없으면 화면에서 등록할 때처럼 규칙대로 붙인다.
//  - 식별자: 같은 식별자가 이 프로젝트에 있으면 이름(파일에 있을 때만)·기능구분·담당 CSCI를 바꾼다.
//    다른 프로젝트가 쓰는 식별자는 건너뛴다(식별자는 서버 전체에서 유일하다).
//  - 추적 연결: 파일의 추적표에 나온 요구사항은 기존 연결을 지우고 파일의 연결로 바꾼다. 나오지 않은 요구사항의 연결은 그대로.

type Db = Pick<QueryableClient, "query">;
export type Action = "new" | "update" | "skip";

export interface ImportOptions {
  /** 구성표를 넣을 CSCI. 없으면 설계식별자의 장비명으로 짐작한다. */
  deviceId?: string | null;
  structure: boolean;
  items: boolean;
  trace: boolean;
}

export interface ImportPlan {
  tables: Recognition["tables"];
  structure: {
    deviceId: string | null;
    deviceName: string | null;
    /** 짐작한 CSCI인지(사용자가 고르지 않았다) */
    guessed: boolean;
    units: (FoundUnit & { action: Action; existingId: string | null; existingDesignId: string | null })[];
  };
  items: (FoundItem & { action: Action; reason?: string; deviceId: string | null })[];
  links: FoundLink[];
  /** 연결을 바꿀 요구사항과 지울 기존 연결 수 */
  replacedLinks: { requirements: number; removed: number };
  notes: string[];
}

interface DeviceRow {
  id: string;
  name: string;
  idCode: string | null;
}
interface ExistingUnit {
  id: string;
  parentUnitId: string | null;
  level: "CSC" | "CSU";
  name: string;
  designIdentifier: string | null;
}

const rowsOf = async <T>(db: Db, sql: string, params: unknown[]) => (await db.query(sql, params)).rows as T[];

async function loadDevices(db: Db, projectId: string): Promise<DeviceRow[]> {
  return rowsOf<DeviceRow>(db, `SELECT id, name, id_code AS "idCode" FROM devices WHERE project_id = $1 ORDER BY id`, [projectId]);
}

/** 식별자의 장비명 → 이 프로젝트의 CSCI. 체계 수준 장비명이거나 맞는 CSCI가 없으면 null. */
function deviceByToken(devices: DeviceRow[], system: string): (token: string) => string | null {
  const map = new Map<string, string>();
  for (const d of devices) {
    const t = deviceToken(d);
    if (t !== system && !map.has(t)) map.set(t, d.id);
  }
  return (token) => map.get(token) ?? null;
}

/** 구성 항목 짝짓기: 설계식별자가 같거나, (설계식별자가 없을 때) 같은 수준·이름·상위. */
function matchUnits(found: FoundUnit[], existing: ExistingUnit[]): (string | null)[] {
  const used = new Set<string>();
  const out: (string | null)[] = [];
  found.forEach((u) => {
    const parentId = u.parent === null ? null : out[u.parent];
    const hit =
      (u.designIdentifier && existing.find((e) => !used.has(e.id) && e.level === u.level && e.designIdentifier === u.designIdentifier)) ||
      existing.find((e) => !used.has(e.id) && e.level === u.level && e.name === u.name && (u.level === "CSC" || (parentId !== null && e.parentUnitId === parentId)));
    if (hit) used.add(hit.id);
    out.push(hit ? hit.id : null);
  });
  return out;
}

export async function planImport(db: Db, projectId: string, rec: Recognition, opts: ImportOptions): Promise<ImportPlan> {
  const { system } = await loadRules(db, projectId);
  const devices = await loadDevices(db, projectId);
  const tokenToDevice = deviceByToken(devices, system);
  const notes = [...rec.notes];

  // 구성표를 넣을 CSCI: 고른 것 → 설계식별자 장비명이 가장 많이 맞는 CSCI.
  let deviceId: string | null = null;
  let guessed = false;
  if (opts.structure && rec.units.length) {
    if (opts.deviceId) {
      if (!devices.some((d) => d.id === opts.deviceId)) throw unprocessable("고른 CSCI가 이 프로젝트의 것이 아닙니다.");
      deviceId = opts.deviceId;
    } else {
      const votes = new Map<string, number>();
      const unitDesignIds = new Set(rec.units.map((u) => u.designIdentifier));
      for (const it of rec.items) if (it.kind === "design" && unitDesignIds.has(it.id)) {
        const d = tokenToDevice(it.token);
        if (d) votes.set(d, (votes.get(d) ?? 0) + 1);
      }
      deviceId = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      guessed = deviceId !== null;
      if (!deviceId) notes.push("구성(CSC/CSU)을 넣을 CSCI를 알 수 없습니다. CSCI를 고르면 함께 가져옵니다.");
    }
  }
  // 이 파일의 식별자가 어느 프로젝트의 것인지(식별자는 서버 전체에서 유일). 다른 프로젝트 것은 건너뛴다.
  const owner = new Map<string, string>();
  for (const kind of ["requirement", "design", "test"] as Kind[]) {
    const ids = rec.items.filter((it) => it.kind === kind).map((it) => it.id);
    if (ids.length) for (const r of await rowsOf<{ id: string; p: string }>(db, `SELECT id, project_id AS p FROM ${TABLES[kind]} WHERE id = ANY($1)`, [ids])) owner.set(r.id, r.p);
  }
  const foreign = new Set([...owner.entries()].filter(([, p]) => p !== projectId).map(([id]) => id));

  const existingUnits = deviceId
    ? await rowsOf<ExistingUnit>(db, `SELECT id, parent_unit_id AS "parentUnitId", level, name, design_identifier AS "designIdentifier" FROM software_units WHERE device_id = $1`, [deviceId])
    : [];
  // 다른 프로젝트가 쓰는 설계식별자는 CSC/CSU에 쓰지 않는다(새 항목이면 규칙대로 새로 붙인다).
  const found = rec.units.map((u) => (u.designIdentifier && foreign.has(u.designIdentifier) ? { ...u, designIdentifier: null } : u));
  const unitMatches = matchUnits(found, existingUnits);
  const units = deviceId
    ? found.map((u, i) => {
        const e = existingUnits.find((x) => x.id === unitMatches[i]);
        const parentId = u.parent === null ? null : unitMatches[u.parent];
        const same = e && e.name === u.name && (u.designIdentifier === null || e.designIdentifier === u.designIdentifier) && (u.level === "CSC" || (parentId !== null && e.parentUnitId === parentId));
        return { ...u, existingId: e?.id ?? null, existingDesignId: e?.designIdentifier ?? null, action: (!e ? "new" : same ? "skip" : "update") as Action };
      })
    : [];

  // 식별자: 이 프로젝트에 있으면 덮어쓰고(식별자 표를 골랐을 때만), 다른 프로젝트 것이면 건너뛴다.
  // 추적표만 고르면 연결에 필요한 새 식별자만 만들고 이미 있는 것은 그대로 둔다.
  const linked = new Set(rec.links.flatMap((l) => [l.requirementId, l.designId, l.testId]));
  const wanted = opts.items || opts.trace ? rec.items.filter((it) => opts.items || linked.has(it.id)) : [];
  const items = wanted.map((it) => {
    const p = owner.get(it.id);
    const base = { ...it, deviceId: tokenToDevice(it.token) };
    if (p && p !== projectId) return { ...base, action: "skip" as Action, reason: "다른 프로젝트가 쓰는 식별자" };
    if (p && !opts.items) return { ...base, action: "skip" as Action, reason: "식별자 표를 고르지 않아 그대로 둠" };
    return { ...base, action: (p ? "update" : "new") as Action };
  });
  const skipped = new Set(items.filter((i) => foreign.has(i.id)).map((i) => i.id));
  if (skipped.size) notes.push(`다른 프로젝트가 이미 쓰는 식별자 ${skipped.size}개는 건너뜁니다(식별자는 서버 전체에서 유일).`);

  const links = opts.trace ? rec.links.filter((l) => !skipped.has(l.requirementId) && !(l.designId && skipped.has(l.designId)) && !(l.testId && skipped.has(l.testId))) : [];
  const linkReqs = [...new Set(links.map((l) => l.requirementId))];
  const removed = linkReqs.length
    ? Number((await rowsOf<{ n: number }>(db, `SELECT count(*) AS n FROM traceability_links WHERE requirement_id = ANY($1)`, [linkReqs]))[0].n)
    : 0;

  return {
    tables: rec.tables,
    structure: { deviceId, deviceName: devices.find((d) => d.id === deviceId)?.name ?? null, guessed, units },
    items,
    links,
    replacedLinks: { requirements: linkReqs.length, removed },
    notes,
  };
}

const DESIGN_TYPE = (heading: string) => (/인터페이스/.test(heading) ? "INTERFACE" : /데이터베이스|테이블|DB/.test(heading) ? "DATABASE" : "STRUCTURE");

/** 계획대로 넣는다(호출하는 쪽이 트랜잭션을 연다). 바꾼 수를 돌려준다. */
export async function applyImport(db: Db, projectId: string, plan: ImportPlan) {
  const counts = { unitsAdded: 0, unitsUpdated: 0, itemsAdded: 0, itemsUpdated: 0, linksAdded: 0, linksRemoved: 0 };
  const { deviceId } = plan.structure;

  // 1) 구성: 위에서부터 차례로(CSC가 먼저 있어야 CSU의 상위를 안다).
  const unitIds: string[] = [];
  const unnumbered: { id: string; level: "CSC" | "CSU"; name: string; parentUnitId: string | null }[] = [];
  for (const [i, u] of plan.structure.units.entries()) {
    const parentId = u.parent === null ? null : unitIds[u.parent];
    if (u.existingId) {
      unitIds.push(u.existingId);
      if (u.action === "update") {
        // 설계식별자가 바뀌면 같은 식별자의 설계 항목도 연결과 함께 새 식별자로 옮긴다(renameItem).
        const newDesign = u.designIdentifier && u.designIdentifier !== u.existingDesignId ? u.designIdentifier : null;
        if (newDesign && u.existingDesignId) {
          const oldOwned = (await db.query(`SELECT 1 AS x FROM design_items WHERE id = $1 AND project_id = $2`, [u.existingDesignId, projectId])).rows[0];
          const taken = (await db.query(`SELECT 1 AS x FROM design_items WHERE id = $1`, [newDesign])).rows[0];
          if (oldOwned && !taken) await renameItem(db, "design", projectId, u.existingDesignId, newDesign);
        }
        await db.query(
          `UPDATE software_units SET name = $1, design_identifier = COALESCE($2::text, design_identifier), order_index = $3, parent_unit_id = CASE WHEN level = 'CSU' THEN COALESCE($4::uuid, parent_unit_id) ELSE parent_unit_id END WHERE id = $5`,
          [u.name, u.designIdentifier, i, parentId, u.existingId]
        );
        counts.unitsUpdated++;
      }
      continue;
    }
    const row = (await db.query(
      `INSERT INTO software_units (device_id, parent_unit_id, level, name, design_identifier, order_index) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [deviceId, parentId, u.level, u.name, u.designIdentifier, i]
    )).rows[0] as { id: string };
    unitIds.push(row.id);
    counts.unitsAdded++;
    if (!u.designIdentifier) unnumbered.push({ id: row.id, level: u.level, name: u.name, parentUnitId: parentId });
  }

  // 2) 식별자. 설계 항목은 같은 설계식별자의 CSC/CSU가 있으면 그것을 담당 구성으로 둔다.
  const unitOfDesign = new Map(
    ((await db.query(`SELECT su.id, su.device_id AS "deviceId", su.design_identifier AS d FROM software_units su JOIN devices dv ON dv.id = su.device_id WHERE dv.project_id = $1 AND su.design_identifier IS NOT NULL`, [projectId])).rows as { id: string; deviceId: string; d: string }[]).map((r) => [r.d, r])
  );
  for (const it of plan.items) {
    if (it.action === "skip") continue;
    const unit = it.kind === "design" ? unitOfDesign.get(it.id) : undefined;
    const dev = unit?.deviceId ?? it.deviceId;
    // CSC/CSU의 설계식별자를 바꾸며 옮긴 설계 항목은 이미 있으므로 덮어쓰기로 처리한다.
    const exists = it.action === "new" && (await db.query(`SELECT 1 AS x FROM ${TABLES[it.kind]} WHERE id = $1 AND project_id = $2`, [it.id, projectId])).rows[0];
    if (it.action === "new" && !exists) {
      if (it.kind === "requirement") await db.query(`INSERT INTO requirement_items (id, project_id, category, description, device_id) VALUES ($1,$2,$3,$4,$5)`, [it.id, projectId, it.category, it.name, dev]);
      else if (it.kind === "design") await db.query(`INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [it.id, projectId, DESIGN_TYPE(it.heading), it.name, it.category, dev, unit?.id ?? null]);
      else await db.query(`INSERT INTO test_cases (id, project_id, description, category, device_id) VALUES ($1,$2,$3,$4,$5)`, [it.id, projectId, it.name, it.category, dev]);
      counts.itemsAdded++;
      continue;
    }
    // 덮어쓰기: 이름은 파일에 있을 때만, 담당 CSCI는 식별자의 장비명으로 찾았을 때만 바꾼다(못 찾으면 기존 지정 유지).
    // CSCI가 바뀌어 기존 CSC/CSU가 다른 CSCI의 것이 되면 그 지정은 푼다.
    const table = TABLES[it.kind];
    await db.query(
      `UPDATE ${table} SET description = COALESCE($1::text, description), category = $2, device_id = COALESCE($3::text, device_id),
         software_unit_id = CASE WHEN $4::uuid IS NOT NULL THEN $4::uuid WHEN software_unit_id IN (SELECT id FROM software_units WHERE device_id = COALESCE($3::text, ${table}.device_id)) THEN software_unit_id ELSE NULL END
       WHERE id = $5 AND project_id = $6`,
      [it.name, it.category, dev, unit?.id ?? null, it.id, projectId]
    );
    counts.itemsUpdated++;
  }

  // 2-1) 설계식별자가 없던 새 CSC/CSU: 파일의 식별자를 다 넣은 뒤에 화면에서 등록할 때처럼 규칙대로 붙이고(번호가 겹치지 않게)
  //      같은 식별자의 설계 항목(구조)을 만든다. CSC가 먼저 번호를 받아야 그 CSU가 같은 백자리를 쓴다.
  for (const u of unnumbered) {
    const designIdentifier = await nextUnitDesignId(db, projectId, { deviceId: deviceId!, level: u.level, parentUnitId: u.parentUnitId });
    await db.query(`UPDATE software_units SET design_identifier = $1 WHERE id = $2`, [designIdentifier, u.id]);
    await db.query(`INSERT INTO design_items (id, project_id, type, description, category, device_id, software_unit_id) VALUES ($1,$2,'STRUCTURE',$3,$4,$5,$6)`, [designIdentifier, projectId, u.name, DEFAULT_CATEGORY, deviceId, u.id]);
  }

  // 3) 추적 연결: 추적표에 나온 요구사항의 연결을 파일 것으로 바꾼다.
  // 지우기·넣기 모두 이 프로젝트의 식별자인지 SQL에서 한 번 더 확인한다(계획과 적용 사이에 식별자가 바뀌어도 다른 프로젝트 연결을 건드리지 않게).
  const asked = [...new Set(plan.links.map((l) => l.requirementId))];
  const own = asked.length ? new Set(((await db.query(`SELECT id, project_id AS p FROM requirement_items WHERE id = ANY($1)`, [asked])).rows as { id: string; p: string }[]).filter((r) => r.p === projectId).map((r) => r.id)) : new Set<string>();
  if (own.size) counts.linksRemoved = (await db.query(`DELETE FROM traceability_links WHERE requirement_id = ANY($1)`, [[...own]])).rowCount ?? 0;
  const deviceOf = new Map<string, string | null>(plan.items.map((it) => [it.id, it.deviceId]));
  for (const l of plan.links) {
    const unit = l.designId ? unitOfDesign.get(l.designId) : undefined;
    const dev = unit?.deviceId ?? (l.designId && deviceOf.get(l.designId)) ?? deviceOf.get(l.requirementId) ?? null;
    const added = await db.query(
      `INSERT INTO traceability_links (requirement_id, design_id, test_id, device_id, software_unit_id)
       SELECT $1::text, $2::text, $3::text, $4::text, $5::uuid WHERE EXISTS (SELECT 1 FROM requirement_items WHERE id = $1 AND project_id = $6)
         AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM design_items WHERE id = $2::text AND project_id = $6))
         AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM test_cases WHERE id = $3::text AND project_id = $6))`,
      [l.requirementId, l.designId, l.testId, dev, unit?.id ?? null, projectId]
    );
    counts.linksAdded += added.rowCount ?? 0;
  }
  return counts;
}

/** 화면·감사 기록용 건수(미리보기 응답의 목록은 앞부분만 싣으므로 건수는 여기서 센다) */
export function summarize(plan: ImportPlan) {
  const count = (list: { action: Action }[], a: Action) => list.filter((x) => x.action === a).length;
  const ofKind = (k: Kind) => {
    const list = plan.items.filter((i) => i.kind === k);
    return { new: count(list, "new"), update: count(list, "update"), skip: count(list, "skip") };
  };
  return {
    unitsNew: count(plan.structure.units, "new"),
    unitsUpdate: count(plan.structure.units, "update"),
    unitsSame: count(plan.structure.units, "skip"),
    itemsNew: count(plan.items, "new"),
    itemsUpdate: count(plan.items, "update"),
    itemsSkip: count(plan.items, "skip"),
    byKind: { requirement: ofKind("requirement"), design: ofKind("design"), test: ofKind("test") },
    links: plan.links.length,
  };
}
