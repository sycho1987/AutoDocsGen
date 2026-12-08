import http from "http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer } from "../src/services/diagramRender";
import { DiagramLlmError, generateDiagramDraft, MAX_ATTEMPTS } from "../src/services/diagramLlm";
import { ChatFn, llmConfig } from "../src/services/llmClient";
import { SPEC_SCHEMAS, specToMermaid, SpecType } from "../src/services/diagramSpec";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";

afterAll(async () => {
  await closeDiagramRenderer();
});

const SPECS: Record<SpecType, unknown> = {
  flowchart: { nodes: [{ id: "s", label: "시작", shape: "terminal" }, { id: "d", label: "정상?", shape: "decision" }], edges: [{ from: "s", to: "d" }, { from: "d", to: "x", label: "없는 노드" }] },
  activity: { nodes: [{ id: "a", label: "접수" }, { id: "b", label: "생성" }], edges: [{ from: "a", to: "b" }], groups: [{ id: "A", label: "구성요소 A", nodes: ["a"] }, { id: "B", label: "구성요소 B", nodes: ["b"] }] },
  tree: { nodes: [{ id: "r", label: "체계" }, { id: "c", label: "CSCI 01" }], edges: [{ from: "r", to: "c" }] },
  usecase: { nodes: [{ id: "u", label: "운용자", shape: "actor" }, { id: "c", label: "조회", shape: "usecase" }], edges: [{ from: "u", to: "c" }] },
  sequence: { participants: [{ id: "A", label: "EA CSC01" }, { id: "B", label: "A11 CSU" }], messages: [{ from: "A", to: "B", text: "요청" }, { from: "B", to: "A", text: "응답", reply: true }] },
  class: { classes: [{ name: "Ctrl", members: ["+Run()"] }, { name: "Enc", members: ["+Encode()"] }], relations: [{ from: "Ctrl", to: "Enc", kind: "assoc" }, { from: "Enc", to: "Ctrl", kind: "inherit" }] },
  state: { states: [{ id: "i", label: "대기" }, { id: "r", label: "운용" }], transitions: [{ from: "[*]", to: "i" }, { from: "i", to: "r", label: "시작" }] },
  er: { entities: [{ name: "USER", attributes: [{ type: "string", name: "id", key: "PK" }] }, { name: "RANK", attributes: [{ type: "string", name: "code", key: "PK" }] }], relations: [{ from: "RANK", to: "USER", cardinality: "one-many", label: "보유" }] },
  gantt: { title: "시험", sections: [{ name: "준비", tasks: [{ name: "준비", start: "2026-04-28", days: 2 }, { name: "수행", afterPrevious: true, days: 14 }] }] },
};

describe("구조(JSON) → Mermaid 변환", () => {
  it.each(Object.keys(SPECS) as SpecType[])("%s: 변환되고 첫 줄이 맞는 Mermaid 유형이다", (type) => {
    const src = specToMermaid(type, SPECS[type]);
    expect(src.split("\n")[0]).toMatch(/^(flowchart (TD|LR)|sequenceDiagram|classDiagram|stateDiagram-v2|erDiagram|gantt)$/);
  });

  it("라벨의 따옴표·꺾쇠·줄바꿈은 정리되고, 없는 노드를 가리키는 선은 버린다", () => {
    const src = specToMermaid("flowchart", { nodes: [{ id: "a", label: 'A"] --> X["<script>alert(1)</script>\n끝' }], edges: [{ from: "a", to: "없음" }] });
    expect(src).not.toContain("<script>");
    expect(src.split("\n").filter((l) => l.includes("-->")).length).toBe(0);
    expect(src.match(/"/g)!.length % 2).toBe(0);
  });

  it("클래스의 상속은 부모 <|-- 자식 방향으로 쓴다", () => {
    expect(specToMermaid("class", SPECS.class)).toMatch(/C1 <\|-- C2/);
  });

  it("스키마에 맞지 않는 구조는 거절한다", () => {
    expect(() => SPEC_SCHEMAS.sequence.parse({ participants: [{ id: "A", label: "하나" }], messages: [] })).toThrow();
    expect(() => specToMermaid("er", { entities: [], relations: [] })).toThrow();
  });
});

describe("LLM 초안 생성 루프(가짜 모델)", () => {
  const ok = async () => {};
  const scripted = (...replies: (string | Error)[]): ChatFn & { calls: number } => {
    const fn = (async () => {
      const r = replies[Math.min(fn.calls++, replies.length - 1)];
      if (r instanceof Error) throw r;
      return r;
    }) as ChatFn & { calls: number };
    fn.calls = 0;
    return fn;
  };

  it("처음부터 맞으면 1회 시도, 컨텍스트 이름이 빠지면 알려 준다", async () => {
    const chat = scripted(JSON.stringify(SPECS.sequence));
    const d = await generateDiagramDraft("sequence", "EA CSC01이 A11 CSU와 B9 CSU에 요청한다", { names: ["EA CSC01", "B9 CSU", "무관 CSU"] }, chat, "m", ok);
    expect(d.attempts).toBe(1);
    expect(d.mermaidSource).toContain("sequenceDiagram");
    expect(d.missingNames).toEqual(["B9 CSU"]);
  });

  it("구조가 틀리면 이유를 알려 주고 다시 요청한다", async () => {
    const chat = scripted("이건 JSON이 아님", JSON.stringify({ participants: [] }), JSON.stringify(SPECS.sequence));
    const d = await generateDiagramDraft("sequence", "설명 설명", {}, chat, "m", ok);
    expect(d.attempts).toBe(3);
    expect(chat.calls).toBe(3);
  });

  it(`계속 틀리면 ${MAX_ATTEMPTS}회에서 멈추고 422`, async () => {
    const chat = scripted("{}");
    await expect(generateDiagramDraft("er", "설명 설명", {}, chat, "m", ok)).rejects.toMatchObject({ status: 422 });
    expect(chat.calls).toBe(MAX_ATTEMPTS);
  });

  it("렌더링에 실패하면 그 이유로 다시 요청한다", async () => {
    let n = 0;
    const render = async () => {
      if (n++ === 0) throw new Error("Parse error on line 2");
    };
    const d = await generateDiagramDraft("tree", "설명 설명", {}, scripted(JSON.stringify(SPECS.tree)), "m", render);
    expect(d.attempts).toBe(2);
  });

  it("LLM에 연결하지 못하면 503", async () => {
    const err = await generateDiagramDraft("tree", "설명 설명", {}, scripted(new Error("ECONNREFUSED")), "m", ok).catch((e) => e);
    expect(err).toBeInstanceOf(DiagramLlmError);
    expect(err.status).toBe(503);
  });

  it("지원하지 않는 유형은 거절", async () => {
    await expect(generateDiagramDraft("pie", "설명 설명", {}, scripted("{}"), "m", ok)).rejects.toBeInstanceOf(DiagramLlmError);
  });
});

describe("로컬 LLM 주소 제한", () => {
  it("기본은 127.0.0.1이고, 다른 컴퓨터는 명시하지 않으면 거절한다", () => {
    expect(llmConfig({}).url).toBe("http://127.0.0.1:11434");
    expect(llmConfig({ OLLAMA_URL: "http://localhost:11434/" }).url).toBe("http://localhost:11434");
    expect(() => llmConfig({ OLLAMA_URL: "http://10.0.0.5:11434" })).toThrow(/127\.0\.0\.1/);
    expect(llmConfig({ OLLAMA_URL: "http://10.0.0.5:11434", OLLAMA_ALLOW_REMOTE: "1" }).url).toBe("http://10.0.0.5:11434");
  });
});

describe.skipIf(!CHROME_PATH)("도식 초안 API (가짜 Ollama)", () => {
  let api: Api;
  let blockId: string;
  let ids: { projectId: string; docId: string };
  let fake: http.Server;
  let lastRequest: { model?: string; format?: unknown; messages?: { role: string; content: string }[] } = {};
  let mode: "ok" | "bad" = "ok";
  let savedUrl: string | undefined;

  beforeAll(async () => {
    fake = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        lastRequest = JSON.parse(body || "{}");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ message: { content: mode === "ok" ? JSON.stringify(SPECS.sequence) : "깨진 응답" } }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    savedUrl = process.env.OLLAMA_URL;
    process.env.OLLAMA_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

    api = await loginClient();
    const { project, doc } = await createProjectWithDoc(api, "SDD", { name: "AI초안체계" });
    await api.post(`/projects/${project.id}/devices`, { name: "AI초안 CSCI" }).catch(() => undefined);
    ids = { projectId: project.id, docId: doc.id };
    const detail = await getDocumentDetail(api, project.id, doc.id);
    const sec = detail.sections.find((s) => s.chapterNo === "3.2")!;
    blockId = (await api.post(`/sections/${sec.id}/blocks`, { blockType: "DIAGRAM", scope: "LOCAL", orderIndex: 99 }).expect(201)).body.id;
  });

  afterAll(async () => {
    fake.close();
    if (savedUrl === undefined) delete process.env.OLLAMA_URL;
    else process.env.OLLAMA_URL = savedUrl;
  });

  it("설명으로 초안을 만들고(저장하지 않음), 구조화 출력 형식으로 요청한다", async () => {
    const r = await api.post(`/blocks/${blockId}/diagram-generate`, { diagramType: "sequence", prompt: "EA CSC01이 A11 CSU에 요청한다" }).expect(200);
    expect(r.body.mermaidSource).toContain("sequenceDiagram");
    expect(r.body.attempts).toBe(1);
    expect(lastRequest.format).toBeTruthy(); // 구조화 출력(JSON 스키마)을 요청했다
    expect(lastRequest.messages?.[0].content).toContain("시퀀스");
    const revs = (await api.get(`/blocks/${blockId}/revisions`).expect(200)).body as unknown[];
    expect(revs.length).toBe(0); // 초안은 저장되지 않는다
  }, 60_000);

  it("짧은 설명은 422, 로그인 없이는 401", async () => {
    await api.post(`/blocks/${blockId}/diagram-generate`, { diagramType: "sequence", prompt: "짧" }).expect(422);
    const { default: request } = await import("supertest");
    const { testServer } = await import("./server");
    await request(testServer).post(`/api/v1/blocks/${blockId}/diagram-generate`).send({ diagramType: "sequence", prompt: "충분히 긴 설명입니다" }).expect(401);
  });

  it("모델이 계속 엉뚱하게 답하면 422", async () => {
    mode = "bad";
    try {
      await api.post(`/blocks/${blockId}/diagram-generate`, { diagramType: "er", prompt: "충분히 긴 설명입니다" }).expect(422);
    } finally {
      mode = "ok";
    }
  }, 60_000);

  it("AI 초안 표시는 정해진 모양만 저장되고, 확인 전에는 점검이 경고한다", async () => {
    await api
      .post(`/blocks/${blockId}/revisions`, {
        payload: { diagramType: "sequence", mermaidSource: "sequenceDiagram\n  A->>B: x", caption: "초안", ai: { model: "m", generatedAt: "2026-10-08T10:00:00Z", reviewed: false, evil: "<script>" } },
      })
      .expect(201);
    const revs = (await api.get(`/blocks/${blockId}/revisions`).expect(200)).body as { payload: { ai?: Record<string, unknown> } }[];
    const ai = revs[0].payload.ai!;
    expect(Object.keys(ai).sort()).toEqual(["generatedAt", "model", "reviewed"]);
    const codes = () => api.get(`/projects/${ids.projectId}/documents/${ids.docId}/checks`).expect(200).then((r) => (r.body.findings as { code: string }[]).map((f) => f.code));
    expect(await codes()).toContain("AI_DRAFT_UNREVIEWED");
    await api.post(`/blocks/${blockId}/revisions`, { payload: { diagramType: "sequence", mermaidSource: "sequenceDiagram\n  A->>B: x", caption: "초안", ai: { model: "m", generatedAt: "2026-10-08T10:00:00Z", reviewed: true } } }).expect(201);
    expect(await codes()).not.toContain("AI_DRAFT_UNREVIEWED");
  }, 60_000);
});
