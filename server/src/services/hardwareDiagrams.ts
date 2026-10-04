import { GeneratedDoc, GeneratorDef, Queryable } from "./generatedBlocks";
import { MAX_BREADTH_TD } from "./structureDiagrams";

// 장비 계층(devices.parent_device_id)과 CSC 구성으로 하드웨어 관점의 도식을 자동으로 그린다(색 구분 없이 구조만).
//  - SCS 3.1  하드웨어 패밀리 트리도       (체계 → 최상위 장비 → 하위 장비 …)
//  - SCS 3.3  하드웨어/소프트웨어 연계 구조도 (장비 -포함→ 탑재 SW(CSCI))
//  - SDD 3    소프트웨어 형상항목의 구조설계  (CSCI별 문서: 상위 장비 → 장비 → 최상위 CSC들)
// 자동 생성한 도식에는 payload.generator 표시를 남기고, 사용자가 직접 고친 도식은 덮어쓰지 않는다(generatedBlocks.ts).

export const HW_FAMILY_KIND = "hw-family";
export const HW_SW_LINK_KIND = "hw-sw-link";

export interface HardwareDevice {
  id: string;
  name: string;
  parentDeviceId: string | null;
  /** 이 장비에 탑재되는 소프트웨어(CSCI)의 CSC 수. 0이면 탑재 SW 없음 */
  cscCount: number;
  cscs: { name: string; designIdentifier: string | null }[];
}

const esc = (s: string) => s.replace(/"/g, "'").replace(/</g, "＜").replace(/>/g, "＞").replace(/[\r\n]+/g, " ").trim();
const label = (name: string, extra?: string | null) => `"${esc(name)}${extra ? `<br/>${esc(extra)}` : ""}"`;

/** 상위 장비가 목록에 없거나 순환하면 최상위로 취급한다. */
function childrenMap(devices: HardwareDevice[]): { roots: HardwareDevice[]; children: Map<string, HardwareDevice[]> } {
  const ids = new Set(devices.map((d) => d.id));
  const children = new Map<string, HardwareDevice[]>();
  const roots: HardwareDevice[] = [];
  for (const d of devices) {
    if (d.parentDeviceId && ids.has(d.parentDeviceId) && d.parentDeviceId !== d.id) {
      children.set(d.parentDeviceId, [...(children.get(d.parentDeviceId) ?? []), d]);
    } else roots.push(d);
  }
  return { roots, children };
}

/** 하드웨어 패밀리 트리: 체계 → 장비 계층. 장비가 없으면 null. 순수 함수. */
export function buildHardwareFamilyTree(input: { rootLabel: string; devices: HardwareDevice[] }): { source: string; nodeCount: number } | null {
  const { rootLabel, devices } = input;
  if (devices.length === 0) return null;
  const { roots, children } = childrenMap(devices);
  // 순환으로 어느 것도 최상위가 아닌 경우를 막기 위해, 방문하지 못한 장비는 최상위 뒤에 붙인다.
  const visited = new Set<string>();
  const lines: string[] = [];
  let nodeCount = 1;
  let maxBreadth = roots.length;
  lines.push(`  R[${label(rootLabel)}]`);
  const walk = (d: HardwareDevice, parentNode: string, path: string) => {
    if (visited.has(d.id)) return;
    visited.add(d.id);
    const node = `D${nodeCount}`;
    nodeCount += 1;
    lines.push(`  ${node}[${label(d.name, d.id)}]`, `  ${parentNode} --> ${node}`);
    const kids = children.get(d.id) ?? [];
    maxBreadth = Math.max(maxBreadth, kids.length);
    kids.forEach((k) => walk(k, node, `${path}/${d.id}`));
  };
  roots.forEach((d) => walk(d, "R", ""));
  devices.filter((d) => !visited.has(d.id)).forEach((d) => walk(d, "R", ""));
  return { source: [`flowchart ${maxBreadth > MAX_BREADTH_TD ? "LR" : "TD"}`, ...lines].join("\n"), nodeCount };
}

/** 하드웨어/소프트웨어 연계: 장비 -포함→ 탑재 SW. 탑재 SW(CSC가 있는 장비)가 하나도 없으면 null. 순수 함수. */
export function buildHardwareSoftwareLink(input: { devices: HardwareDevice[] }): { source: string; nodeCount: number } | null {
  const withSw = input.devices.filter((d) => d.cscCount > 0);
  if (withSw.length === 0) return null;
  const lines = ["flowchart LR"];
  let nodeCount = 0;
  withSw.forEach((d, i) => {
    lines.push(`  H${i}[${label(d.name, d.id)}] -->|포함| S${i}[${label(`${d.name} SW`, `CSC ${d.cscCount}개`)}]`);
    nodeCount += 2;
  });
  return { source: lines.join("\n"), nodeCount };
}

/** SDD 3(CSCI별 문서): 상위 장비들 → 이 장비 → 최상위 CSC들. CSC가 없으면 null. 순수 함수. */
export function buildDeviceSoftwareBreakdown(input: { devices: HardwareDevice[]; deviceId: string }): { source: string; nodeCount: number } | null {
  const byId = new Map(input.devices.map((d) => [d.id, d]));
  const device = byId.get(input.deviceId);
  if (!device || device.cscs.length === 0) return null;
  const chain: HardwareDevice[] = [];
  const seen = new Set<string>();
  for (let cur: HardwareDevice | undefined = device; cur && !seen.has(cur.id); cur = cur.parentDeviceId ? byId.get(cur.parentDeviceId) : undefined) {
    seen.add(cur.id);
    chain.unshift(cur);
  }
  const lines = [`flowchart ${device.cscs.length > MAX_BREADTH_TD ? "LR" : "TD"}`];
  let nodeCount = 0;
  chain.forEach((d, i) => {
    lines.push(`  H${i}[${label(d.name, d.id)}]`);
    if (i > 0) lines.push(`  H${i - 1} --> H${i}`);
    nodeCount += 1;
  });
  const last = `H${chain.length - 1}`;
  device.cscs.forEach((c, i) => {
    lines.push(`  C${i}[${label(c.name, c.designIdentifier)}]`, `  ${last} --> C${i}`);
    nodeCount += 1;
  });
  return { source: lines.join("\n"), nodeCount };
}

async function loadHardware(db: Queryable, projectId: string): Promise<{ rootLabel: string; devices: HardwareDevice[] }> {
  const project = (await db.query(`SELECT name FROM projects WHERE id = $1`, [projectId])).rows[0];
  const devs = (await db.query(`SELECT id, name, parent_device_id AS "parentDeviceId" FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as {
    id: string;
    name: string;
    parentDeviceId: string | null;
  }[];
  const units = (
    await db.query(
      `SELECT su.device_id AS "deviceId", su.name, su.design_identifier AS "designIdentifier"
       FROM software_units su JOIN devices d ON d.id = su.device_id
       WHERE d.project_id = $1 AND su.level = 'CSC' ORDER BY su.order_index, su.name`,
      [projectId]
    )
  ).rows as { deviceId: string; name: string; designIdentifier: string | null }[];
  return {
    rootLabel: String(project?.name ?? "체계"),
    devices: devs.map((d) => {
      const cscs = units.filter((u) => u.deviceId === d.id).map(({ name, designIdentifier }) => ({ name, designIdentifier }));
      return { ...d, parentDeviceId: d.parentDeviceId ?? null, cscs, cscCount: cscs.length };
    }),
  };
}

const gen = (
  kind: string,
  docType: string,
  chapterNo: string,
  caption: string,
  make: (hw: { rootLabel: string; devices: HardwareDevice[] }, doc: GeneratedDoc) => { source: string; nodeCount: number } | null
): GeneratorDef => ({
  kind,
  docType,
  chapterNo,
  blockType: "DIAGRAM",
  caption,
  trigger: "structure",
  async build(db, doc) {
    const diagram = make(await loadHardware(db, doc.projectId), doc);
    if (!diagram) return null;
    return { payload: { diagramType: "tree", mermaidSource: diagram.source }, info: { nodeCount: diagram.nodeCount, deviceId: doc.deviceId } };
  },
});

export const hardwareGenerators: GeneratorDef[] = [
  gen(HW_FAMILY_KIND, "SCS", "3.1", "하드웨어 패밀리 트리도", (hw) => buildHardwareFamilyTree(hw)),
  gen(HW_SW_LINK_KIND, "SCS", "3.3", "하드웨어/소프트웨어 연계 구조도", (hw) => buildHardwareSoftwareLink(hw)),
  gen(HW_SW_LINK_KIND, "SDD", "3", "소프트웨어 형상항목의 구조설계", (hw, doc) => (doc.deviceId ? buildDeviceSoftwareBreakdown({ devices: hw.devices, deviceId: doc.deviceId }) : null)),
];
