import { afterAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";

// 쉬는 브라우저를 닫는 타이머가 새 렌더링과 겹쳐도 그리는 중에 닫지 않는다(예전에는 "Target closed"로 도식 저장이 500).
process.env.DIAGRAM_RENDER_IDLE_MS = "400";
const render = import("../src/services/diagramRender");

afterAll(async () => {
  await (await render).closeDiagramRenderer();
});

describe.skipIf(!CHROME_PATH)("도식 렌더러의 쉬는 브라우저 닫기", () => {
  it("닫기 직전에 시작한 렌더링도 끝까지 그린다", async () => {
    const { renderMermaid } = await render;
    await renderMermaid("flowchart LR\n  A --> B");
    for (const wait of [330, 370, 390]) {
      await new Promise((r) => setTimeout(r, wait));
      const big = `flowchart TD\n${Array.from({ length: 40 }, (_, i) => `  N${i} --> N${i + 1}`).join("\n")}`;
      await expect(renderMermaid(big)).resolves.toMatchObject({ svg: expect.stringContaining("<svg") });
    }
    // 그 뒤 쉬면 닫혔다가 다음 요청에 다시 뜬다
    await new Promise((r) => setTimeout(r, 700));
    await expect(renderMermaid("flowchart LR\n  X --> Y")).resolves.toMatchObject({ svg: expect.stringContaining("<svg") });
  }, 60_000);
});
