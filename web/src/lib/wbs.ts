import type { SoftwareUnit } from "../api/types";

function safeLabel(s: string): string {
  return s.replace(/"/g, "'");
}

function safeId(rawId: string): string {
  return `n_${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
}

// CSCI(장비) 아래 CSC/CSU 구조를 WBS 형태(위→아래 트리)의 mermaid flowchart 소스로 변환한다.
// SCS 3장 자동생성(server/src/routes/documents.ts의 autoPopulateStructureSection)과 같은 문법을 쓰되,
// 여기서는 문서 인스턴스가 없어도(즉 SCS를 아직 안 만들었어도) 프로젝트 홈에서 바로 미리 볼 수 있게 별도로 만든다.
export function buildWbsMermaidSource(deviceId: string, deviceName: string, units: SoftwareUnit[]): string {
  const lines = ["flowchart TD", `  ${safeId(deviceId)}["${safeLabel(deviceName)}"]`];
  const cscs = units.filter((u) => u.level === "CSC");
  for (const csc of cscs) {
    const cscNodeId = safeId(csc.id);
    lines.push(`  ${cscNodeId}["CSC · ${safeLabel(csc.name)}"]`);
    lines.push(`  ${safeId(deviceId)} --> ${cscNodeId}`);
    for (const csu of units.filter((u) => u.level === "CSU" && u.parentUnitId === csc.id)) {
      const csuNodeId = safeId(csu.id);
      lines.push(`  ${csuNodeId}["CSU · ${safeLabel(csu.name)}"]`);
      lines.push(`  ${cscNodeId} --> ${csuNodeId}`);
    }
  }
  return lines.join("\n");
}
