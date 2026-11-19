import { GeneratorDef, Queryable } from "./generatedBlocks";
import { DEFAULT_CATEGORY, deviceToken, formatId, FUNCTION_CODES, IdRules, Kind, loadRules } from "./identifiers";

// SRS 1.2.3.1(요구사항)·SDD 1.2.3.1(설계)·STD 1.2.3.1(시험)의 "식별자 형식"과 기능구분 표를 프로젝트의 식별자 규칙(services/identifiers.ts)에서 만든다.
// 규칙·CSCI 약어가 바뀌면 다시 만들고, 사용자가 표를 직접 고치면(첨삭 허용 절) 자동 갱신은 멈춘다(공통 규칙).

const KIND_OF: Record<string, Kind> = { SRS: "requirement", SDD: "design", STD: "test" };
export const ID_RULE_KIND = "id-rule-format";
export const ID_FUNCTION_KIND = "id-rule-functions";

async function formatTable(db: Queryable, projectId: string, rules: IdRules, system: string, kind: Kind) {
  const devices = (await db.query(`SELECT id, id_code AS "idCode", name FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as { id: string; idCode: string | null; name: string }[];
  const sep = rules.separator;
  const example = (token: string, n: number) => formatId(rules, kind, token, DEFAULT_CATEGORY, n);
  const first = devices[0] ? deviceToken(devices[0]) : system;
  const rows: string[][] = [
    ["식별자 형식", `${rules.prefixes[kind]}${sep}장비명${sep}기능구분${sep}일련번호(3자리)`],
    ["식별자 사례", [example(first, 101), example(first, 102), devices[0] ? example(system, 1) : ""].filter(Boolean).join(", ")],
    ["종류 접두어", `요구사항 ${rules.prefixes.requirement} · 설계 ${rules.prefixes.design} · 시험 ${rules.prefixes.test}`],
    ["장비명", devices.length ? `CSCI 약어 — ${devices.map((d) => `${deviceToken(d)}(${d.name})`).join(", ")}. CSCI를 지정하지 않은 체계 수준 항목은 ${system}` : `체계 약어 ${system}(CSCI를 등록하면 CSCI 약어를 씁니다)`],
    ["일련번호", "CSCI별 세 자리. 백자리는 CSC 순번(1~9, CSCI 직속·체계 수준은 0), 십·일자리는 그 안의 일련(01~99). 구조 설계는 CSC가 100·200…, 그 CSU가 101·102…"],
  ];
  return { caption: "식별자 형식", columns: ["구분", "내용"], rows };
}

const functionTable = () => ({ caption: "식별자 기능구분", columns: ["기능", "기능구분", "비고"], rows: FUNCTION_CODES.map((f) => [f.label, f.code, f.note]) });

const def = (docType: string, chapterNo: string, kind: string, caption: string, build: GeneratorDef["build"]): GeneratorDef => ({ kind, docType, chapterNo, blockType: "TABLE", caption, trigger: "idrules", build });

export const idRuleGenerators: GeneratorDef[] = [
  ["SRS", "소프트웨어 요구사항 식별자 부여 형식"],
  ["SDD", "설계식별자 형식"],
  ["STD", "시험 식별자 형식"],
].flatMap(([docType, caption]) => [
  def(docType, "1.2.3.1", ID_RULE_KIND, caption, async (db, doc) => {
    const { rules, system } = await loadRules(db, doc.projectId);
    return { payload: await formatTable(db, doc.projectId, rules, system, KIND_OF[docType]) };
  }),
  def(docType, "1.2.3.1.1", ID_FUNCTION_KIND, "식별자 기능구분", async () => ({ payload: functionTable() })),
]);
