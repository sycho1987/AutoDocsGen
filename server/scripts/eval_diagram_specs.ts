// 로컬 LLM의 "구조(JSON) 생성 → Mermaid" 성공률을 잰다(Ollama 실행 필요).
// OpenAI 호환 서버는 EVAL_LLM_BASE_URL(예: http://127.0.0.1:11434/v1)과 EVAL_LLM_API_KEY(있으면)로 지정한다. 설명은 아래의 가상 예시만 보낸다.
//   cd server && npx ts-node --transpile-only scripts/eval_diagram_specs.ts "qwen3-coder:30b,gemma4:26b-mlx" [유형,...]
import { DiagramLlmError, generateDiagramDraft } from "../src/services/diagramLlm";
import { llmConfig, ollamaChat, openAiChat } from "../src/services/llmClient";
import { closeDiagramRenderer } from "../src/services/diagramRender";

const TASKS: { type: string; prompt: string; names: string[] }[] = [
  { type: "sequence", prompt: "EA CSC01이 A11 CSU에 데이터 생성을 요청하고, A11 CSU가 A12 CSU에 인코딩을 요청한 뒤 결과를 순서대로 돌려주는 장비 실행 개념도", names: ["EA CSC01", "A11 CSU", "A12 CSU"] },
  { type: "activity", prompt: "B1 CSC, A2 CSC, A3 CSC 세 구성요소가 협업한다. B1이 요청을 받고 → A2가 데이터를 생성하고 → 오류가 있으면 A3가 오류 처리, 없으면 인코딩 후 B1이 응답한다.", names: ["B1 CSC", "A2 CSC", "A3 CSC"] },
  { type: "class", prompt: "A1 CSC 상세 클래스 다이어그램: AAController(Init, Run), AADataEncoder(Encode), AADataStore(Save, Load). AAController가 나머지 둘을 사용한다", names: ["AAController", "AADataEncoder", "AADataStore"] },
  { type: "er", prompt: "사용자(USER: 식별자, 이름)와 계급코드(RANK: 코드, 명칭)와 시험결과(TEST_RESULT: 시험ID, 결과). 사용자는 하나의 계급을 가지며 여러 시험결과를 남긴다", names: ["USER", "RANK", "TEST_RESULT"] },
  { type: "tree", prompt: "EA 체계 아래에 CSCI 2개(EA CSCI01, EA CSCI02)가 있고 CSCI01 아래 CSC A1, A2, CSCI02 아래 CSC B1이 있는 소프트웨어 형상항목 구성도", names: ["EA CSCI01", "EA CSCI02", "A1", "A2", "B1"] },
  { type: "gantt", prompt: "시험일정: 소프트웨어통합시험 준비 2012-04-28부터 2일, 통합시험 수행 2012-04-30부터 14일, 결과보고서 2012-05-21부터 4일", names: [] },
  { type: "state", prompt: "장비 모드: 전원이 켜지면 초기화 모드, 자체점검이 끝나면 대기 모드, 운용 명령을 받으면 운용 모드, 오류가 나면 고장 모드, 고장 모드에서 복구되면 대기 모드로 돌아간다", names: [] },
  { type: "usecase", prompt: "운용자가 상태를 조회하고 설정을 변경하며, 정비사가 로그를 내려받고 시험 모드를 실행한다", names: [] },
  { type: "flowchart", prompt: "소프트웨어 설치 절차: 설치 매체 확인 → 기존 버전 백업 → 설치 실행 → 설치 성공 여부 확인(실패하면 백업 복구) → 시험 실행 → 종료", names: [] },
];

(async () => {
  const models = (process.argv[2] ?? "qwen3-coder:30b").split(",");
  const only = (process.argv[3] ?? "").split(",").filter(Boolean);
  for (const model of models) {
    const baseUrl = process.env.EVAL_LLM_BASE_URL;
    const chat = baseUrl ? openAiChat({ baseUrl, model, apiKey: process.env.EVAL_LLM_API_KEY ?? null, timeoutMs: 180_000 }) : ollamaChat({ ...llmConfig(), model });
    let first = 0, ok = 0, ms = 0, n = 0;
    for (const t of TASKS.filter((x) => !only.length || only.includes(x.type))) {
      n++;
      const t0 = Date.now();
      try {
        const d = await generateDiagramDraft(t.type, t.prompt, { names: t.names }, chat, model);
        ok++;
        if (d.attempts === 1) first++;
        console.log(`${model.padEnd(18)} ${t.type.padEnd(9)} OK  attempts=${d.attempts} missing=${JSON.stringify(d.missingNames)} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      } catch (e) {
        console.log(`${model.padEnd(18)} ${t.type.padEnd(9)} NO  ${(e instanceof DiagramLlmError ? e.message : String(e)).slice(0, 160)} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      }
      ms += Date.now() - t0;
    }
    console.log(`>>> ${model}: 1회차 ${first}/${n}, 최대 ${3}회 이내 ${ok}/${n}, 평균 ${(ms / n / 1000).toFixed(1)}s\n`);
  }
  await closeDiagramRenderer();
})();
