import { GeneratedDoc, GeneratorDef, Queryable } from "./generatedBlocks";

// CSCI → CSC → CSU 구성(software_units)에서 구조도를 자동으로 그린다(색 구분 없이 구조만).
//  - SDD 3.1  소프트웨어 형상항목      (CSCI별 문서: 그 CSCI의 트리 / 프로젝트 공통 문서: 체계 → 모든 CSCI)
//  - SPS 2    산출물 목록의 CSCI 형상항목 구성
//  - SCS 3.2  소프트웨어 개발 형상항목 구조도 (체계 → 모든 CSCI → CSC → CSU)
// 자동 생성한 도식에는 payload.generator 표시를 남긴다. 사용자가 직접 고친 도식(표시 없음)은 자동 갱신이 덮어쓰지 않는다.

export const STRUCTURE_KIND = "csci-structure";
export const STRUCTURE_TABLE_KIND = "csci-structure-table";
/** 노드가 이 수를 넘으면 CSU를 개별 노드로 그리지 않고 CSC 노드에 개수로 접는다(한 그림에 읽을 수 있는 분량 유지). */
export const MAX_FULL_NODES = 40;
/** 같은 층에 노드가 이 수를 넘으면 위→아래(TD) 대신 왼→오른(LR)으로 그려 글자가 작아지지 않게 한다(본문 폭에 맞춰 축소되기 때문). */
export const MAX_BREADTH_TD = 6;

export interface StructureUnit {
  id: string;
  parentUnitId: string | null;
  level: "CSC" | "CSU";
  name: string;
  designIdentifier: string | null;
}
export interface StructureDevice {
  id: string;
  name: string;
  units: StructureUnit[];
}
export interface StructureDiagram {
  source: string;
  nodeCount: number;
  detail: "full" | "csc";
}

// Mermaid 따옴표 라벨 안에서 문법을 깨거나 HTML로 해석될 수 있는 문자를 안전한 문자로 바꾼다.
const esc = (s: string) => s.replace(/"/g, "'").replace(/</g, "＜").replace(/>/g, "＞").replace(/[\r\n]+/g, " ").trim();
const label = (name: string, extra?: string | null) => `"${esc(name)}${extra ? `<br/>${esc(extra)}` : ""}"`;

/**
 * 구성 데이터를 Mermaid flowchart로 만든다. 순수 함수(입력이 같으면 항상 같은 결과).
 * singleDevice면 그 CSCI가 뿌리, 아니면 rootLabel(체계/프로젝트)이 뿌리이고 CSCI들이 그 아래에 놓인다.
 * 그릴 것이 없으면(CSCI 한 개인데 CSC가 없거나, 프로젝트에 CSCI가 없음) null.
 */
export function buildStructureDiagram(input: { rootLabel: string; devices: StructureDevice[]; singleDevice: boolean }): StructureDiagram | null {
  const { rootLabel, devices, singleDevice } = input;
  if (devices.length === 0) return null;
  if (singleDevice && devices[0].units.length === 0) return null;

  const total = devices.reduce((n, d) => n + d.units.length, 0) + devices.length + (singleDevice ? 0 : 1);
  const detail: "full" | "csc" = total > MAX_FULL_NODES ? "csc" : "full";

  const cscCount = devices.reduce((n, d) => n + d.units.filter((u) => u.level === "CSC").length, 0);
  const csuCount = detail === "full" ? devices.reduce((n, d) => n + d.units.filter((u) => u.level === "CSU").length, 0) : 0;
  const breadth = Math.max(devices.length, cscCount, csuCount);
  const lines: string[] = [`flowchart ${breadth > MAX_BREADTH_TD ? "LR" : "TD"}`];
  let nodeCount = 0;
  const node = (id: string, text: string) => {
    lines.push(`  ${id}[${text}]`);
    nodeCount += 1;
  };

  let rootId = "R";
  if (!singleDevice) node(rootId, label(rootLabel));

  devices.forEach((device, di) => {
    const deviceId = `D${di}`;
    node(deviceId, label(device.name, device.id));
    if (singleDevice) rootId = deviceId;
    else lines.push(`  ${rootId} --> ${deviceId}`);

    const cscs = device.units.filter((u) => u.level === "CSC");
    cscs.forEach((csc, ci) => {
      const cscId = `${deviceId}C${ci}`;
      const csus = device.units.filter((u) => u.level === "CSU" && u.parentUnitId === csc.id);
      const collapsed = detail === "csc" && csus.length > 0 ? `CSU ${csus.length}개` : csc.designIdentifier;
      node(cscId, label(csc.name, collapsed));
      lines.push(`  ${deviceId} --> ${cscId}`);
      if (detail === "full") {
        csus.forEach((csu, ui) => {
          const csuId = `${cscId}U${ui}`;
          node(csuId, label(csu.name, csu.designIdentifier));
          lines.push(`  ${cscId} --> ${csuId}`);
        });
      }
    });
  });

  return { source: lines.join("\n"), nodeCount, detail };
}

export async function loadStructure(db: Queryable, projectId: string, deviceId: string | null) {
  const project = (await db.query(`SELECT name FROM projects WHERE id = $1`, [projectId])).rows[0];
  const deviceRows = (
    await db.query(
      `SELECT id, name FROM devices WHERE project_id = $1 ${deviceId ? "AND id = $2" : ""} ORDER BY id`,
      deviceId ? [projectId, deviceId] : [projectId]
    )
  ).rows as { id: string; name: string }[];
  const unitRows = (
    await db.query(
      `SELECT su.device_id AS "deviceId", su.id, su.parent_unit_id AS "parentUnitId", su.level, su.name,
              su.design_identifier AS "designIdentifier"
       FROM software_units su JOIN devices d ON d.id = su.device_id
       WHERE d.project_id = $1 ${deviceId ? "AND su.device_id = $2" : ""}
       ORDER BY su.level, su.order_index, su.name`,
      deviceId ? [projectId, deviceId] : [projectId]
    )
  ).rows as (StructureUnit & { deviceId: string })[];
  const devices: StructureDevice[] = deviceRows.map((d) => ({ ...d, units: unitRows.filter((u) => u.deviceId === d.id) }));
  return { rootLabel: String(project?.name ?? "체계"), devices };
}

/** SDD 3.1의 "소프트웨어 형상항목 구성" 표 행(구분/명칭/설계식별자). CSC 아래에 그 CSU가 들여쓰기로 이어진다. */
export function buildStructureTableRows(units: StructureUnit[]): string[][] {
  const rows: string[][] = [];
  for (const csc of units.filter((u) => u.level === "CSC")) {
    rows.push(["CSC", csc.name, csc.designIdentifier ?? ""]);
    for (const csu of units.filter((u) => u.level === "CSU" && u.parentUnitId === csc.id)) rows.push(["CSU", `　└ ${csu.name}`, csu.designIdentifier ?? ""]);
  }
  return rows;
}

// SDD/SPS 문서는 CSCI(장비)별로 만들면 그 CSCI만, 프로젝트 공통이면 체계 전체를 그린다. SCS는 항상 체계 전체.
const singleDeviceOf = (doc: GeneratedDoc) => doc.documentTypeCode !== "SCS" && doc.deviceId !== null;

async function buildDiagram(db: Queryable, doc: GeneratedDoc) {
  const singleDevice = singleDeviceOf(doc);
  const structure = await loadStructure(db, doc.projectId, singleDevice ? doc.deviceId : null);
  const diagram = buildStructureDiagram({ ...structure, singleDevice });
  if (!diagram) return null;
  return {
    payload: { diagramType: "tree", mermaidSource: diagram.source },
    info: { scope: singleDevice ? "device" : "project", deviceId: singleDevice ? doc.deviceId : null, nodeCount: diagram.nodeCount, detail: diagram.detail },
  };
}

const structureDiagram = (docType: string, chapterNo: string, caption: string): GeneratorDef => ({
  kind: STRUCTURE_KIND,
  docType,
  chapterNo,
  blockType: "DIAGRAM",
  caption,
  trigger: "structure",
  build: buildDiagram,
});

export const structureGenerators: GeneratorDef[] = [
  structureDiagram("SDD", "3.1", "소프트웨어 형상항목 구성"),
  structureDiagram("SPS", "2", "CSCI 형상항목 구성"),
  structureDiagram("SCS", "3.2", "소프트웨어 개발 형상항목 구조도"),
  {
    // SDD 3.1의 구조 표(CSCI별 문서만). 도식과 같은 보호 규칙을 따른다.
    kind: STRUCTURE_TABLE_KIND,
    docType: "SDD",
    chapterNo: "3.1",
    blockType: "TABLE",
    caption: "소프트웨어 형상항목 구성",
    trigger: "structure",
    async build(db, doc) {
      if (!doc.deviceId) return null;
      const { devices } = await loadStructure(db, doc.projectId, doc.deviceId);
      const units = devices[0]?.units ?? [];
      if (units.length === 0) return null;
      return { payload: { columns: ["구분", "명칭", "설계식별자"], rows: buildStructureTableRows(units) } };
    },
  },
];
