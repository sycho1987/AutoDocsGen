// 요구사항 AI 검토의 품질을 잰다(가상의 데모 자료만 쓴다, DB 없음).
//   cd server && EVAL_LLM_BASE_URL=http://127.0.0.1:11434/v1 npx ts-node --transpile-only scripts/eval_requirement_ai.ts "모델1,모델2"
//   추적: 데모의 연결(상위 요구사항·CSU·시험)을 가리고 다시 찾게 해 맞힌 것·틀린 것을 센다.
//   문장: 일부러 모호하게 쓴 문장을 찾는지, 데모의 정상 문장을 잘못 지적하는지 본다.
import { DEMO_CSCIS, SW_REQUIREMENTS, SYSTEM_REQUIREMENTS } from "../src/demo/demoProject";
import { openAiChat } from "../src/services/llmClient";
import { ReviewInput, reviewQuality, reviewTrace } from "../src/services/requirementAi";

const BAD = [
  "표적 정보를 신속하게 화면에 표시하여야 한다.",
  "충분한 저장 공간을 확보하여야 한다.",
  "사용하기 편리한 화면을 제공하여야 한다.",
  "표적을 탐지하고, 운용자 계정을 관리하며, 장비 고장 이력을 인쇄하여야 한다.",
  "필요한 경우 적절한 조치를 하여야 한다.",
];
const parents = SYSTEM_REQUIREMENTS.map(([id, , , title, text]) => ({ id, text: `${title} — ${text}` }));
const tests = SW_REQUIREMENTS.filter((r) => r.test).map((r) => ({ id: r.test!, text: r.test! }));
const input = (r: (typeof SW_REQUIREMENTS)[number]): ReviewInput => {
  const csci = DEMO_CSCIS.find((c) => c.cscs.some(([n]) => n === r.csc))!;
  const units = csci.cscs.flatMap(([csc, csus]) => csus.map((u) => ({ id: u as string, text: `CSU ${u} (${csc} 아래)` })));
  return { id: r.key, title: r.title, description: r.text, category: r.category, subcategory: null, methods: r.methods, system: false, peers: SW_REQUIREMENTS.filter((x) => x !== r).map((x) => ({ id: x.key, text: `${x.title} — ${x.text}` })), parents, units, tests };
};

(async () => {
  const baseUrl = process.env.EVAL_LLM_BASE_URL ?? "http://127.0.0.1:11434/v1";
  for (const model of (process.argv[2] ?? "").split(",").filter(Boolean)) {
    const chat = openAiChat({ baseUrl, model, apiKey: process.env.EVAL_LLM_API_KEY ?? null, timeoutMs: 300_000 });
    const n = { parents: [0, 0, 0], units: [0, 0, 0], tests: [0, 0, 0] }; // [정답 수, 맞힌 것, 틀린 제안]
    let failed = 0, ms = 0, calls = 0, falseIssues = 0, falseDup = 0, found = 0;
    const timed = async <T>(f: () => Promise<T>): Promise<T | null> => {
      const t = Date.now();
      calls++;
      try {
        return await f();
      } catch (e) {
        failed++;
        console.log("  실패:", e instanceof Error ? e.message.slice(0, 120) : e);
        return null;
      } finally {
        ms += Date.now() - t;
      }
    };
    for (const r of SW_REQUIREMENTS) {
      const truth = { parents: r.parents, units: r.csus ?? [], tests: r.test ? [r.test] : [] };
      const t = await timed(() => reviewTrace(input(r), chat));
      for (const k of ["parents", "units", "tests"] as const) {
        n[k][0] += truth[k].length;
        const got = (t?.[k] ?? []).map((x) => x.id);
        n[k][1] += got.filter((g) => truth[k].includes(g)).length;
        const wrong = got.filter((g) => !truth[k].includes(g));
        n[k][2] += wrong.length;
        if (wrong.length) console.log(`  ${r.key} ${r.title}: 정답에 없는 ${k} ${wrong.join(", ")}`);
      }
      const q = await timed(() => reviewQuality(input(r), chat));
      falseIssues += q?.issues.length ? 1 : 0;
      falseDup += q?.duplicates.length ? 1 : 0;
      for (const i of q?.issues ?? []) console.log(`  정상 문장 지적 ${r.key}: [${i.label}] "${i.quote}" ${i.reason} → ${i.replacement}`);
    }
    for (const text of BAD) {
      const q = await timed(() => reviewQuality({ ...input(SW_REQUIREMENTS[0]), title: "", description: text, category: "SFR" }, chat));
      if (q?.issues.length) found++;
      console.log(`  모호한 문장 "${text}" → ${q?.issues.map((i) => `[${i.label}] "${i.quote}" → ${i.replacement}`).join(" / ") || "지적 없음"}`);
    }
    for (const [k, [total, hit, wrong]] of Object.entries(n)) console.log(`>>> ${model} ${k}: 정답 ${total} 중 ${hit} 찾음, 정답에 없는 제안 ${wrong}`);
    console.log(`>>> ${model}: 모호한 문장 ${found}/${BAD.length} 찾음, 데모 문장 ${SW_REQUIREMENTS.length}개 중 지적 ${falseIssues}·중복 ${falseDup}, 형식 실패 ${failed}/${calls}, 평균 ${(ms / calls / 1000).toFixed(1)}초\n`);
  }
  process.exit(0);
})();
