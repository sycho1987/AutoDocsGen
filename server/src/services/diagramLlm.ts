import { DIAGRAM_TYPES } from "./diagram";
import { renderMermaid } from "./diagramRender";
import { isSpecType, SPEC_JSON_SCHEMAS, SpecType, specToMermaid } from "./diagramSpec";

// 설명(프롬프트) → 로컬 LLM이 "구조(JSON)"를 만들고 → 서버가 Mermaid 코드로 바꿔 검증·렌더링한다(docs/design/diagrams-guide.md 4.2).
//  - 로컬 Ollama만 쓴다(기본 127.0.0.1). 외부 주소는 OLLAMA_ALLOW_REMOTE=1을 명시해야 하며 문서 내용이 그곳으로 나가므로 권하지 않는다.
//  - LLM의 출력은 구조 JSON 스키마(Ollama 구조화 출력)와 zod로 검증하고, 라벨은 서버가 이스케이프한다. 코드를 LLM이 직접 쓰지 않는다.

export const MAX_ATTEMPTS = 3;

export interface DiagramLlmConfig {
  url: string;
  model: string;
  timeoutMs: number;
}

export function llmConfig(env: NodeJS.ProcessEnv = process.env): DiagramLlmConfig {
  const url = (env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
  const host = new URL(url).hostname;
  const local = host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  if (!local && env.OLLAMA_ALLOW_REMOTE !== "1") {
    throw new Error("OLLAMA_URL은 이 컴퓨터(127.0.0.1)여야 합니다. 다른 컴퓨터를 쓰려면 OLLAMA_ALLOW_REMOTE=1을 설정하세요(문서 내용이 그 컴퓨터로 전송됩니다).");
  }
  return { url, model: env.DIAGRAM_LLM_MODEL ?? "gemma4:26b-mlx", timeoutMs: Number(env.DIAGRAM_LLM_TIMEOUT_MS ?? 180_000) };
}

const TYPE_RULES: Record<SpecType, string> = {
  flowchart: `순서도·절차도. nodes(id,label,shape)와 edges(from,to,label). 시작·종료는 shape "terminal", 판단은 "decision"(분기선 label에 예/아니오), 처리는 "box". 위에서 아래(TD) 흐름.`,
  activity: `구성요소별 스윔레인 액티비티. groups에 구성요소(레인)마다 그 레인에 속한 node id를 넣는다. nodes와 edges로 흐름을 그린다. 좌→우(LR).`,
  tree: `구성도·트리. 상위(체계/CSCI)에서 하위(CSC/CSU)로 edges를 만든다(부모 → 자식). 모든 노드는 하나의 부모를 가진다.`,
  usecase: `유스케이스. 행위자는 shape "actor", 유스케이스는 shape "usecase". 행위자 → 유스케이스로 edges.`,
  sequence: `시퀀스. participants(id,label)를 호출 순서대로, messages(from,to,text)를 시간 순서대로. 응답 메시지는 reply:true.`,
  class: `클래스. classes에 name과 members(예: "+Run()", "-count: int"). relations의 kind는 inherit(from이 자식), compose(from이 부분), aggregate, assoc, dep.`,
  state: `상태·모드. states(id,label)와 transitions(from,to,label=전이 조건). 시작/종료는 from 또는 to를 "[*]"로 쓴다.`,
  er: `ERD. entities(name, attributes[type,name,key]). 기본키는 key "PK", 외래키는 "FK". relations의 cardinality는 one-one, one-many(from이 1, to가 다수), many-many.`,
  gantt: `일정. sections(name)마다 tasks(name, start="YYYY-MM-DD" 또는 afterPrevious:true, days).`,
};

const EXAMPLES: Record<SpecType, unknown> = {
  flowchart: { direction: "TD", nodes: [{ id: "s", label: "시작", shape: "terminal" }, { id: "p", label: "자료 수신" }, { id: "d", label: "정상?", shape: "decision" }, { id: "e", label: "종료", shape: "terminal" }], edges: [{ from: "s", to: "p" }, { from: "p", to: "d" }, { from: "d", to: "e", label: "예" }, { from: "d", to: "p", label: "아니오" }] },
  activity: { nodes: [{ id: "a1", label: "요청 접수" }, { id: "b1", label: "자료 생성" }], edges: [{ from: "a1", to: "b1" }], groups: [{ id: "A", label: "구성요소 A", nodes: ["a1"] }, { id: "B", label: "구성요소 B", nodes: ["b1"] }] },
  tree: { nodes: [{ id: "r", label: "체계" }, { id: "c1", label: "CSCI 01" }, { id: "s1", label: "CSC A1" }], edges: [{ from: "r", to: "c1" }, { from: "c1", to: "s1" }] },
  usecase: { nodes: [{ id: "u", label: "운용자", shape: "actor" }, { id: "c", label: "상태 조회", shape: "usecase" }], edges: [{ from: "u", to: "c" }] },
  sequence: { participants: [{ id: "A", label: "EA CSC01" }, { id: "B", label: "A11 CSU" }], messages: [{ from: "A", to: "B", text: "데이터 생성 요청" }, { from: "B", to: "A", text: "결과", reply: true }] },
  class: { classes: [{ name: "Controller", members: ["+Run()"] }, { name: "Encoder", members: ["+Encode()"] }], relations: [{ from: "Controller", to: "Encoder", kind: "assoc" }] },
  state: { states: [{ id: "idle", label: "대기" }, { id: "run", label: "운용" }], transitions: [{ from: "[*]", to: "idle" }, { from: "idle", to: "run", label: "시작 명령" }] },
  er: { entities: [{ name: "USER", attributes: [{ type: "string", name: "id", key: "PK" }] }, { name: "RANK", attributes: [{ type: "string", name: "code", key: "PK" }] }], relations: [{ from: "RANK", to: "USER", cardinality: "one-many", label: "보유" }] },
  gantt: { title: "시험일정", sections: [{ name: "준비", tasks: [{ name: "시험 준비", start: "2026-04-28", days: 2 }, { name: "시험 수행", afterPrevious: true, days: 14 }] }] },
};

export interface LlmContext {
  projectName?: string;
  /** 사용자가 다시 타이핑하지 않아도 되게 자동으로 주입하는 이름·식별자(CSCI/CSC/CSU 등) */
  names?: string[];
}

function systemPrompt(type: SpecType, ctx: LlmContext): string {
  const info = DIAGRAM_TYPES.find((t) => t.id === type);
  return [
    `당신은 국방 소프트웨어 기술문서에 들어가는 "${info?.label ?? type}" 다이어그램의 구조를 정하는 도우미다.`,
    `설명을 읽고 아래 규칙에 맞는 JSON 구조만 출력한다. 설명·마크다운·코드펜스는 쓰지 않는다. 라벨은 한국어로 짧게(20자 안팎), 노드는 25개 이하로 한다.`,
    `규칙: ${TYPE_RULES[type]}`,
    `출력 예시: ${JSON.stringify(EXAMPLES[type])}`,
    ctx.names?.length ? `아래 이름·식별자가 설명에 나오면 그 표기를 그대로 사용한다(임의로 바꾸거나 만들지 않는다): ${ctx.names.slice(0, 60).join(", ")}` : "",
    "설명에 없는 내용은 만들지 않는다.",
  ]
    .filter(Boolean)
    .join("\n");
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type ChatFn = (messages: ChatMessage[], format: unknown) => Promise<string>;

/** Ollama /api/chat(구조화 출력). 테스트에서는 가짜 ChatFn으로 바꾼다. */
export function ollamaChat(cfg: DiagramLlmConfig): ChatFn {
  return async (messages, format) => {
    const res = await fetch(`${cfg.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.model, messages, stream: false, think: false, format, options: { temperature: 0.2, num_predict: 3000 } }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    if (!res.ok) throw new Error(`로컬 LLM 응답 오류(${res.status})`);
    const json = (await res.json()) as { message?: { content?: string } };
    return json.message?.content ?? "";
  };
}

export interface DiagramDraft {
  diagramType: string;
  mermaidSource: string;
  spec: unknown;
  model: string;
  attempts: number;
  /** 컨텍스트로 준 이름 중 설명에 나왔는데 결과에 빠진 것 */
  missingNames: string[];
  generatedAt: string;
  durationMs: number;
}

export class DiagramLlmError extends Error {
  constructor(
    message: string,
    readonly status: 422 | 502 | 503 = 422
  ) {
    super(message);
  }
}

/** 설명 → 도식 초안. 구조 검증·Mermaid 변환·렌더링에 실패하면 이유를 알려 주고 최대 MAX_ATTEMPTS회 다시 요청한다. */
export async function generateDiagramDraft(
  diagramType: string,
  prompt: string,
  ctx: LlmContext,
  chat: ChatFn,
  model: string,
  render: (source: string) => Promise<unknown> = renderMermaid
): Promise<DiagramDraft> {
  if (!isSpecType(diagramType)) throw new DiagramLlmError(`지원하지 않는 도식 유형입니다: ${diagramType}`);
  const t0 = Date.now();
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(diagramType, ctx) },
    { role: "user", content: prompt.trim() },
  ];
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let raw: string;
    try {
      raw = await chat(messages, SPEC_JSON_SCHEMAS[diagramType]);
    } catch (err) {
      throw new DiagramLlmError(`로컬 LLM에 연결하지 못했습니다. Ollama가 실행 중이고 모델(${model})이 설치되어 있는지 확인하세요. (${err instanceof Error ? err.message : String(err)})`, 503);
    }
    try {
      const spec: unknown = JSON.parse(raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim());
      const mermaidSource = specToMermaid(diagramType, spec);
      await render(mermaidSource);
      const text = mermaidSource;
      const wanted = (ctx.names ?? []).filter((n) => prompt.includes(n));
      return {
        diagramType,
        mermaidSource,
        spec,
        model,
        attempts: attempt,
        missingNames: wanted.filter((n) => !text.includes(n)),
        generatedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message.split("\n")[0].slice(0, 300) : String(err);
      messages.push({ role: "assistant", content: raw }, { role: "user", content: `구조에 문제가 있다: ${lastError}\n규칙에 맞게 고친 JSON만 다시 출력하라.` });
    }
  }
  throw new DiagramLlmError(`도식 구조를 만들지 못했습니다(${MAX_ATTEMPTS}회 시도). 설명을 더 구체적으로 쓰거나 유형을 바꿔 보세요. 마지막 오류: ${lastError}`);
}
