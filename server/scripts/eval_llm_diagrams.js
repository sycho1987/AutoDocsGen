const http = require("http"), fs = require("fs"), path = require("path");
const puppeteer = require("puppeteer-core");
const root = path.join(__dirname, "..", "..", "web", "node_modules", "mermaid", "dist");
const MODELS = (process.argv[2] || "exaone3.5:7.8b,qwen3-coder:30b").split(",");
const ONLY = (process.argv[3] || "").split(",").filter(Boolean);
const TASKS = [
  { kind: "sequence", prompt: "EA CSC01이 A11 CSU에 데이터 생성을 요청하고, A11 CSU가 A12 CSU에 인코딩을 요청한 뒤 결과를 순서대로 돌려주는 장비 실행 개념도(시퀀스 다이어그램)" },
  { kind: "swimlane", prompt: "B1 CSC, A2 CSC, A3 CSC 세 구성요소가 협업하는 액티비티: B1이 요청을 받고 → A2가 데이터를 생성하고 → 오류가 있으면 A3가 오류 처리, 없으면 인코딩 후 B1이 응답한다. 구성요소별 스윔레인으로 표현" },
  { kind: "class", prompt: "A1 CSC 상세 클래스 다이어그램: 클래스 AAController(Init, Run), AADataEncoder(Encode), AADataStore(Save, Load). AAController가 나머지 둘을 사용한다" },
  { kind: "er", prompt: "사용자(USER: 식별자, 이름)와 계급코드(RANK: 코드, 명칭)와 시험결과(TEST_RESULT: 시험ID, 결과) 사이의 ERD. 사용자는 하나의 계급을 가지며 여러 시험결과를 남긴다" },
  { kind: "tree", prompt: "EA 체계 아래에 CSCI 2개(EA CSCI01, EA CSCI02)가 있고 CSCI01 아래 CSC A1, A2, CSCI02 아래 CSC B1이 있는 소프트웨어 형상항목 구성도" },
  { kind: "gantt", prompt: "시험일정: 소프트웨어통합시험 준비 2012-04-28부터 2일, 통합시험 수행 2012-04-30부터 14일, 결과보고서 2012-05-21부터 4일" },
];
const SYSTEM = `당신은 문서용 다이어그램을 그리는 도우미다. 사용자의 설명을 Mermaid 코드로만 답한다. 설명·주석·마크다운 코드펜스 없이 코드만 출력한다.
규칙: 노드 텍스트는 한글 그대로 쓰되 따옴표로 감싼다(예: A["EA CSC01"]). 화살표/키워드는 Mermaid 문법을 정확히 지킨다. 노드는 25개를 넘기지 않는다.
종류별 첫 줄: 시퀀스=sequenceDiagram, 액티비티/스윔레인/구성도/순서도=flowchart TD 또는 LR(스윔레인은 subgraph), 클래스=classDiagram, ERD=erDiagram, 일정=gantt.`;
const strip = (s) => s.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^```(?:mermaid)?\s*/i, "").replace(/```\s*$/, "").trim();
async function chat(model, messages) {
  const r = await fetch("http://localhost:11434/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, messages, stream: false, options: { temperature: 0.2, num_predict: 900 } }) });
  const j = await r.json(); return strip(j.message?.content || "");
}
const srv = http.createServer((req, res) => {
  if (req.url === "/") { res.setHeader("content-type", "text/html"); return res.end(`<html><body><script type="module">import mermaid from "/mermaid.esm.min.mjs"; mermaid.initialize({startOnLoad:false}); window.check = async (c)=>{try{await mermaid.parse(c);return "OK"}catch(e){return String(e.message||e).split("\\n")[0].slice(0,120)}}; window.ready=true;</script></body></html>`); }
  const f = path.join(root, req.url.split("?")[0]);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.setHeader("content-type", "text/javascript"); return fs.createReadStream(f).pipe(res); }
  res.statusCode = 404; res.end();
}).listen(0, async () => {
  const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const pg = await b.newPage(); await pg.goto(`http://localhost:${srv.address().port}/`); await pg.waitForFunction("window.ready===true");
  for (const model of MODELS) {
    let first = 0, repaired = 0, totalMs = 0;
    const tasks = TASKS.filter((x) => !ONLY.length || ONLY.includes(x.kind));
    for (const t of tasks) {
      const t0 = Date.now();
      const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: t.prompt }];
      let code = await chat(model, messages), res = await pg.evaluate((c) => window.check(c), code), tries = 1;
      const firstOk = res === "OK"; if (firstOk) first++;
      while (res !== "OK" && tries < 3) { // 오류를 알려 주고 고치게 한다(검증·복구 루프)
        messages.push({ role: "assistant", content: code }, { role: "user", content: `Mermaid 파서 오류: ${res}\n코드만 다시 출력하라.` });
        code = await chat(model, messages); res = await pg.evaluate((c) => window.check(c), code); tries++;
      }
      if (res === "OK") repaired++; const ms = Date.now() - t0; totalMs += ms;
      if (res !== "OK") console.log("----- 마지막 출력 -----\n" + code.slice(0, 500) + "\n-----");
      console.log(`${model.padEnd(18)} ${t.kind.padEnd(9)} first=${firstOk ? "OK " : "NO "} final=${res === "OK" ? "OK" : "NO"} tries=${tries} ${(ms / 1000).toFixed(1)}s ${res === "OK" ? "" : "| " + res}`);
    }
    console.log(`>>> ${model}: 1회차 성공 ${first}/${tasks.length}, 복구 루프(최대 3회) 후 성공 ${repaired}/${tasks.length}, 평균 ${(totalMs / tasks.length / 1000).toFixed(1)}s\n`);
  }
  await b.close(); srv.close();
});
