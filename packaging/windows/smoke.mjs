// 설치한(또는 스테이징한) AutoDocsGen을 실제로 띄워 핵심 기능을 확인한다. GitHub Actions에서 설치 직후 실행한다.
//   node packaging/windows/smoke.mjs <앱 폴더>   예) %LOCALAPPDATA%\Programs\AutoDocsGen, packaging/windows/out/stage/app
// 확인: 런처 시작 → 데모 프로젝트 → 한글·Word·PDF 내보내기 → 검토회의 발표자료 → 한글 문서 가져오기(rhwp) → 도식 PNG·zip → 런처 종료 → 데모 되돌리기.
// 데이터 폴더는 AUTODOCSGEN_DATA(없으면 임시 폴더)를 써서 실제 사용자 데이터를 건드리지 않는다.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const appDir = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !fs.existsSync(path.join(appDir, "launcher", "launcher.js"))) {
  console.error("사용법: node smoke.mjs <앱 폴더(launcher\\launcher.js가 있는 곳)>");
  process.exit(2);
}
const nodeExe = process.platform === "win32" ? path.join(appDir, "node", "node.exe") : process.execPath;
const dataDir = process.env.AUTODOCSGEN_DATA ?? fs.mkdtempSync(path.join(os.tmpdir(), "autodocsgen-smoke-"));
const env = { ...process.env, AUTODOCSGEN_DATA: dataDir };
const launcher = (cmd, ...extra) => {
  const r = spawnSync(nodeExe, [path.join(appDir, "launcher", "launcher.js"), cmd, ...extra], { env, encoding: "utf-8", timeout: 120_000 });
  process.stdout.write(r.stdout ?? "");
  process.stderr.write(r.stderr ?? "");
  if (r.status !== 0) throw new Error(`launcher ${cmd} 실패(${r.status})`);
  return r.stdout ?? "";
};

const cfgOf = () => JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf-8"));
let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.log(`  ✗ ${name}: ${err instanceof Error ? err.message : err}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

console.log(`[smoke] 앱 ${appDir}\n[smoke] 데이터 ${dataDir}`);
launcher("start", "--no-browser");
const base = `http://127.0.0.1:${cfgOf().port}`;
const login = await (await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "dev@autodocsgen.local", password: "dev1234" }) })).json();
const H = { authorization: `Bearer ${login.accessToken}` };
const get = (p) => fetch(`${base}/api/v1${p}`, { headers: H });
const json = async (p) => {
  const r = await get(p);
  assert(r.ok, `${p} → ${r.status}`);
  return r.json();
};
const isZip = (buf) => buf[0] === 0x50 && buf[1] === 0x4b;

try {
  await check("바로 가기 아이콘(국방과학연구소 엠블럼)이 들어 있다", async () => assert(fs.existsSync(path.join(appDir, "AutoDocsGen.ico")), "AutoDocsGen.ico 없음"));
  await check("SQLite 스키마 자동 보강용 스키마 파일이 들어 있다", async () => assert(fs.existsSync(path.join(appDir, "db", "schema.sqlite.sql")), "db/schema.sqlite.sql 없음"));
  await check("운영 모드로 뜨고 설치마다 다른 JWT 비밀키를 쓴다", async () => assert(cfgOf().jwtSecret.length >= 64, "비밀키가 없음"));
  await check("서버는 이 PC(127.0.0.1)에서만 받는다", async () => {
    const log = fs.readFileSync(path.join(dataDir, "logs", "server.log"), "utf-8");
    assert(/listening on 127\.0\.0\.1:/.test(log), "HOST가 127.0.0.1이 아님");
  });
  // 데모는 적용 규정마다 하나씩 들어 있다(server/src/demo/demoProject.ts의 demoProjectName). 아래 기능 확인은 2024-6호 데모로 한다.
  const projects = await json("/projects");
  const demo = projects.find((p) => p.name === "해안감시체계 시연(2024-6호)");
  await check("데모 프로젝트(해안감시체계 시연, 2024-6호·2022-6호)가 들어 있다", async () => {
    const names = projects.map((p) => p.name);
    for (const n of ["해안감시체계 시연(2024-6호)", "해안감시체계 시연(2022-6호)"]) assert(names.includes(n), `${n} 없음 — 프로젝트 목록: ${names.join(", ")}`);
  });
  // 설치판에는 관리자가 한 명뿐이라, 자기 비밀번호를 초기화해 임시 비밀번호를 잃으면 되살릴 길이 없다. 서버가 막는지 본다(409).
  await check("관리자가 자기 비밀번호를 초기화하지 못하게 막는다", async () => {
    const r = await fetch(`${base}/api/v1/users/${login.user.id}/reset-password`, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: "{}" });
    assert(r.status === 409, `${r.status}`);
  });
  if (demo) {
    const docs = await json(`/projects/${demo.id}/documents`);
    const sdd = docs.find((d) => d.documentTypeCode === "SDD" && !d.deviceId);
    await check("화면(웹)을 함께 서빙한다", async () => {
      const r = await fetch(`${base}/`);
      assert(r.ok && (await r.text()).includes("<div id=\"root\""), "index.html 아님");
    });
    await check("일반보고서 서식(내부 자료)이 설치 파일에 들어 있지 않다", async () => {
      assert(!fs.existsSync(path.join(appDir, "server", "report-form")) && !fs.existsSync(path.join(appDir, "server", "assets", "report-form")), "서식이 들어 있음");
    });
    let hwpx = null;
    for (const ext of ["hwpx", "docx"]) {
      await check(`작성 중 문서 내보내기: ${ext}`, async () => {
        const r = await get(`/documents/${sdd.id}/${ext}`);
        assert(r.ok, `${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        assert(isZip(buf), "zip 형식이 아님");
        if (ext === "hwpx") hwpx = buf;
      });
    }
    await check("검토회의 발표자료(PDR) 초안", async () => {
      const r = await get(`/projects/${demo.id}/milestones/PDR/slides`);
      assert(r.ok, `${r.status}`);
      assert(isZip(Buffer.from(await r.arrayBuffer())), "pptx(zip) 형식이 아님");
    });
    // 한글 문서 가져오기: 설치판에 rhwp.exe가 들어 있어야 한다(미리보기만, 저장하지 않는다). 다른 OS의 스테이징 점검은 rhwp가 없을 수 있다.
    const rhwp = await json(`/projects/${demo.id}/hwp-import/status`);
    if (!rhwp.available && process.platform !== "win32") console.log("  - 한글 문서 가져오기: 이 OS의 rhwp가 없어 건너뜀");
    else
      await check("한글 문서 가져오기(rhwp) 미리보기", async () => {
        assert(rhwp.available, rhwp.message ?? "rhwp 없음");
        assert(hwpx, "내보낸 HWPX가 없음");
        const fd = new FormData();
        fd.append("file", new Blob([hwpx]), "SDD.hwpx");
        const r = await fetch(`${base}/api/v1/projects/${demo.id}/hwp-import/preview`, { method: "POST", headers: H, body: fd });
        const body = await r.json().catch(() => ({}));
        assert(r.ok, `${r.status} ${body.detail ?? ""}`);
        assert(body.tablesScanned > 0, "표를 읽지 못함");
      });
    let pdf = null;
    await check("PDF 내보내기(Edge/Chrome 사용)", async () => {
      const job = await (await fetch(`${base}/api/v1/documents/${sdd.id}/exports`, { method: "POST", headers: H })).json();
      let st = job;
      for (let i = 0; i < 240 && (st.status === "QUEUED" || st.status === "RENDERING"); i++) {
        await new Promise((r) => setTimeout(r, 500));
        st = await json(`/exports/${job.id}`);
      }
      assert(st.status === "DONE", `상태 ${st.status} ${st.error ?? ""}`);
      pdf = Buffer.from(await (await get(st.downloadUrl)).arrayBuffer());
      assert(pdf.subarray(0, 4).toString() === "%PDF", "PDF가 아님");
    });
    // 원문 읽기(요구사항 뽑기의 입력): PDF는 server/scripts/pdf_text.mjs를 따로 실행해 읽는다 — 설치 폴더에 그 스크립트가 있어야 한다.
    await check("원문 읽기(PDF → 문장 목록)", async () => {
      assert(pdf, "내보낸 PDF가 없음");
      const fd = new FormData();
      fd.append("file", new Blob([pdf]), "SDD.pdf");
      const r = await fetch(`${base}/api/v1/projects/${demo.id}/source-text`, { method: "POST", headers: H, body: fd });
      const body = await r.json().catch(() => ({}));
      assert(r.ok, `${r.status} ${body.detail ?? ""}`);
      assert(body.format === "pdf" && body.lines?.length > 0, "문장을 읽지 못함");
    });
    // 소스 코드 읽기(SDD 함수설명 표의 입력): 시간·메모리를 제한한 별도 스레드(services/readerThread.ts)가 설치 폴더의 dist 코드를 불러 읽는다.
    await check("소스 코드 읽기(함수 목록, 별도 스레드)", async () => {
      const fd = new FormData();
      fd.append("files", new Blob(["/* 표적 정보를 갱신한다 */\nint update_track(int id, double range) {\n  return id;\n}\n"]), "track.c");
      const r = await fetch(`${base}/api/v1/projects/${demo.id}/code-functions`, { method: "POST", headers: H, body: fd });
      const body = await r.json().catch(() => ({}));
      assert(r.ok, `${r.status} ${body.detail ?? ""}`);
      assert(body.items?.some((i) => i.name === "update_track()"), "함수를 찾지 못함");
    });
    const diagrams = await json(`/projects/${demo.id}/diagrams`);
    const auto = diagrams.find((d) => d.status === "AUTO");
    await check("도식 PNG(300dpi) 내려받기", async () => {
      assert(auto, "자동 생성 도식이 없음");
      const r = await get(`/blocks/${auto.blockId}/diagram-image?format=png`);
      assert(r.ok, `${r.status}`);
      const png = Buffer.from(await r.arrayBuffer());
      assert(png.includes(Buffer.from("pHYs")), "해상도 기록 없음");
    });
    await check("도식 zip 일괄 내보내기(한 문서)", async () => {
      const r = await get(`/projects/${demo.id}/diagrams/export?documentId=${auto.documentId}`);
      assert(r.ok, `${r.status}`);
      assert(isZip(Buffer.from(await r.arrayBuffer())), "zip 형식이 아님");
    });
  }
} finally {
  launcher("stop");
}
await check("종료하면 서버가 내려간다", async () => {
  const up = await fetch(`${base}/health`).then((r) => r.ok).catch(() => false);
  assert(!up, "아직 응답함");
});
await check("데모 데이터로 되돌리면 지금 데이터는 backup 폴더로 옮긴다", async () => {
  launcher("reset-demo");
  assert(fs.readdirSync(dataDir).some((n) => n.startsWith("backup-")), "backup 폴더 없음");
  assert(fs.existsSync(path.join(dataDir, "autodocsgen.sqlite3")), "DB가 없음");
});

if (!process.env.AUTODOCSGEN_DATA) fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failures ? `[smoke] 실패 ${failures}건` : "[smoke] 모두 통과");
process.exit(failures ? 1 : 0);
