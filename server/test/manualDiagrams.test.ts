import fs from "fs";
import path from "path";
import { afterAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer, renderMermaid } from "../src/services/diagramRender";

// 매뉴얼 부록 D의 복사해 쓰는 예시는 실제로 그려져야 한다(문법 오류가 있는 예시가 안내에 남아 있지 않게).
afterAll(async () => {
  await closeDiagramRenderer();
});

const manual = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "manual", "manual.md"), "utf8");
// Windows 체크아웃은 core.autocrlf로 줄바꿈이 CRLF가 되므로, "```mermaid" 바로 뒤의 개행도 \r\n일 수 있다.
const examples = [...manual.matchAll(/```mermaid\r?\n([\s\S]*?)```/g)].map((m) => m[1].trim());

describe.skipIf(!CHROME_PATH)("매뉴얼의 Mermaid 예시", () => {
  it("예시가 9개 이상 있다", () => {
    expect(examples.length).toBeGreaterThanOrEqual(9);
  });
  it.each(examples.map((e, i) => [`${i + 1}. ${e.split("\n")[0]}`, e]))("%s", async (_name, source) => {
    const r = await renderMermaid(source as string);
    expect(r.svg).toContain("<svg");
  }, 30_000);
});
