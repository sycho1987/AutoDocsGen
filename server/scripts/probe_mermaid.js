const http = require("http"), fs = require("fs"), path = require("path");
const puppeteer = require("puppeteer-core");
const root = path.join(__dirname, "..", "..", "web", "node_modules", "mermaid", "dist");
const srv = http.createServer((req, res) => {
  if (req.url === "/") { res.setHeader("content-type", "text/html"); return res.end(`<html><body><script type="module">import mermaid from "/mermaid.esm.min.mjs"; mermaid.initialize({startOnLoad:false}); window.mermaid = mermaid; window.ready = true;</script></body></html>`); }
  const f = path.join(root, req.url.split("?")[0]);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.setHeader("content-type", f.endsWith(".mjs") || f.endsWith(".js") ? "text/javascript" : "application/octet-stream"); return fs.createReadStream(f).pipe(res); }
  res.statusCode = 404; res.end();
}).listen(0, async () => {
  const port = srv.address().port;
  const b = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const pg = await b.newPage(); await pg.goto(`http://localhost:${port}/`); await pg.waitForFunction("window.ready === true", { timeout: 20000 });
  const cases = {
    "flowchart(구성도/순서도/DFD/트리)": `flowchart TD\n EA[EA 체계] --> CSCI1[EA CSCI]\n CSCI1 --> CSC1[A1 CSC]\n CSC1 --> CSU1[A11 CSU]`,
    "flowchart+subgraph(스윔레인 액티비티)": `flowchart LR\n subgraph B1[B1 CSC]\n a1[요청 수신]\n end\n subgraph A2[A2 CSC]\n a2[데이터 생성]\n end\n a1 --> a2`,
    "sequenceDiagram": `sequenceDiagram\n participant A as EA CSC01\n participant B as A11 CSU\n A->>B: AAData Request\n B-->>A: response`,
    "classDiagram": `classDiagram\n class ACSC {\n +Init()\n +Encode(data)\n }\n ACSC --> A11CSU`,
    "stateDiagram-v2(상태 및 모드)": `stateDiagram-v2\n [*] --> 준비\n 준비 --> 작전 : 모드선택\n 작전 --> 정비\n 정비 --> 준비`,
    "erDiagram(ERD)": `erDiagram\n USER ||--o{ ORDER : places\n USER { string id PK }`,
    "gantt(시험 일정)": `gantt\n dateFormat YYYY-MM-DD\n title 시험일정\n section SW통합시험\n 준비 :a1, 2012-04-28, 2d`,
    "block-beta(블록 다이어그램)": `block-beta\n columns 3\n a["EA CSCI"] b["EA CSC02"] c["EA CSC03"]`,
    "usecase(유스케이스)": `usecase\n actor "사용자" as U\n usecase "모드 선택" as UC1\n U --> UC1`,
    "architecture-beta(배치/컴포넌트)": `architecture-beta\n group api(cloud)[API]\n service db(database)[DB] in api`,
    "C4Component": `C4Component\n title 인터페이스\n Component(a, "AAC-601K", "CSCI")`,
    "mindmap(트리)": `mindmap\n root((EA))\n  CSCI1\n  CSCI2`,
    "timeline": `timeline\n title t\n 2012 : a`,
  };
  const out = await pg.evaluate(async (cases) => {
    const r = {};
    for (const [name, code] of Object.entries(cases)) {
      try { await window.mermaid.parse(code); const { svg } = await window.mermaid.render("d" + Math.random().toString(36).slice(2), code); r[name] = svg.includes("Syntax error") ? "render:syntax-error-svg" : "OK"; }
      catch (e) { r[name] = "FAIL: " + String(e.message || e).split("\n")[0].slice(0, 70); }
    }
    return r;
  }, cases);
  for (const [k, v] of Object.entries(out)) console.log(v.startsWith("OK") ? "OK  " : "NO  ", k, v === "OK" ? "" : v);
  await b.close(); srv.close();
});
