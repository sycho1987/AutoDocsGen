// 시험 전용 rhwp 명령: 내보낸 한글 파일의 기대 조건 대조(verify)와 쪽 배치 검사(layout-anomaly).
// 서버 기능은 rhwp로 읽기만 하므로(services/rhwp.ts) 시험에만 쓰는 명령은 여기에 둔다.
import { findRhwp } from "../src/services/rhwp";
import { runTool } from "../src/services/toolProcess";

const LIMITS = { timeout: 90_000, maxBuffer: 64 * 1024 * 1024 };

/** rhwp는 조건이 어긋나면 종료 코드 3과 함께 같은 JSON을 내보내므로, 실패해도 표준 출력을 읽는다. */
async function runJson(args: string[]): Promise<unknown> {
  const bin = findRhwp();
  if (!bin) throw new Error("rhwp가 없습니다.");
  const out = await runTool(bin, args, LIMITS).catch((e: { stdout?: string }) => e.stdout ?? "");
  return JSON.parse(out || "{}");
}

export interface RhwpExpect {
  format?: "hwp5" | "hwpx";
  minPages?: number;
  contains?: string[];
  notContains?: string[];
}
/** `rhwp verify`로 기대 조건을 대조한다. 통과하면 빈 목록, 아니면 어긋난 항목 설명. */
export async function verify(file: string, expect: RhwpExpect): Promise<string[]> {
  const args = ["verify", file, "--json"];
  if (expect.format) args.push("--expect-format", expect.format);
  if (expect.minPages !== undefined) args.push("--expect-min-pages", String(expect.minPages));
  for (const s of expect.contains ?? []) args.push("--expect-contains", s);
  for (const s of expect.notContains ?? []) args.push("--expect-not-contains", s);
  const parsed = (await runJson(args)) as { expectations?: { kind: string; pass: boolean; expected: unknown; actual: unknown; subject?: string }[] };
  return (parsed.expectations ?? []).filter((x) => !x.pass).map((x) => `${x.kind}${x.subject ? `(${x.subject})` : ""}: 기대 ${String(x.expected)}, 실제 ${String(x.actual)}`);
}

interface Overflow {
  nodeType: string;
  overRight: number;
  overLeft: number;
}
/** 표·그림·글줄이 본문 좌우 여백 밖으로 나간 곳("쪽 번호: 종류 넘친 px"). 아래로 넘치는 것은 rhwp가 표 행 높이를 늘리지 않아 생기므로 보지 않는다. */
export async function sideOverflows(file: string, tolerancePx = 1): Promise<string[]> {
  const parsed = (await runJson(["layout-anomaly", file, "--json"])) as { pages?: { page: number; overflow?: Overflow[] }[] };
  return (parsed.pages ?? []).flatMap((p) =>
    (p.overflow ?? [])
      .filter((o) => Math.max(o.overRight, o.overLeft) > tolerancePx)
      .map((o) => `${p.page + 1}쪽: ${o.nodeType} ${Math.max(o.overRight, o.overLeft).toFixed(1)}px`)
  );
}
