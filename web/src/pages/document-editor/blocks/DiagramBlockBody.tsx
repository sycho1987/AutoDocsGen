import { useEffect, useState } from "react";
import type { AiDiagramDraft, AiDraftMeta, ContentBlock, DiagramPayload, DiagramTypeInfo } from "../../../api/types";
import { AiFeature, AiProgress } from "../../../components/AiFeature";
import { MermaidDiagram } from "../../../components/MermaidDiagram";
import { CaptionAi } from "./CaptionAi";
import { sourceOf } from "./generatorSource";
import { useUnsavedChanges } from "../../../lib/unsavedChanges";

/** 입력이 멈춘 뒤에 값을 반영한다(코드를 칠 때마다 다이어그램을 다시 그리지 않도록). */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function DiagramBlockBody({
  block,
  busy,
  diagramTypes,
  onSave,
  onRequestSkeleton,
  onGenerate,
  onRegenerate,
}: {
  block: ContentBlock;
  busy: boolean;
  diagramTypes: DiagramTypeInfo[];
  onSave: (payload: DiagramPayload) => void;
  onRequestSkeleton: (diagramType: string, prompt: string) => Promise<string | null>;
  onGenerate: (diagramType: string, prompt: string) => Promise<AiDiagramDraft | null>;
  onRegenerate: () => void;
}) {
  const saved = (block.latestRevision?.payload ?? {}) as DiagramPayload;
  const [diagramType, setDiagramType] = useState(saved.diagramType ?? "flowchart");
  const [prompt, setPrompt] = useState(saved.prompt ?? "");
  const [source, setSource] = useState(saved.mermaidSource ?? "");
  const [caption, setCaption] = useState(saved.caption ?? "");
  const draft = useDebounced(source, 500);
  // LLM이 만든 초안이면 출처와 사람의 확인 여부를 함께 저장한다.
  const [ai, setAi] = useState<AiDraftMeta | undefined>(saved.ai);
  const [generating, setGenerating] = useState(false);
  const [aiNote, setAiNote] = useState("");
  useUnsavedChanges(
    source !== (saved.mermaidSource ?? "") ||
      caption !== (saved.caption ?? "") ||
      prompt !== (saved.prompt ?? "") ||
      diagramType !== (saved.diagramType ?? "flowchart") ||
      (ai?.reviewed ?? false) !== (saved.ai?.reviewed ?? false)
  );

  const info = diagramTypes.find((t) => t.id === diagramType);
  const unchanged = !!saved.svg && source === saved.mermaidSource;

  async function makeSkeleton() {
    if (source.trim() && !window.confirm("입력한 코드를 시작 코드로 바꿀까요?")) return;
    const next = await onRequestSkeleton(diagramType, prompt);
    if (next) setSource(next);
  }

  async function generate() {
    if (source.trim() && source !== saved.mermaidSource && !window.confirm("입력한 코드가 AI 초안으로 바뀝니다. 계속할까요?")) return;
    setGenerating(true);
    setAiNote("");
    try {
      const d = await onGenerate(diagramType, prompt);
      if (!d) return;
      setSource(d.mermaidSource);
      setAi({ model: d.model, generatedAt: d.generatedAt, reviewed: false });
      const parts = [`${d.model} · ${(d.durationMs / 1000).toFixed(0)}초${d.attempts > 1 ? ` · ${d.attempts}회 시도` : ""}`];
      if (d.missingNames.length) parts.push(`설명에 나온 이름이 도식에 없음: ${d.missingNames.join(", ")}`);
      setAiNote(parts.join(" — "));
    } finally {
      setGenerating(false);
    }
  }

  const auto = saved.generator;

  return (
    <div className="stack mt-2">
      {auto && (
        <div className="row gap-1">
          <span className="badge badge-info">자동 생성 · {sourceOf(auto.kind)}</span>
          <span className="hint">
            원천 데이터를 바꾸면 자동으로 갱신됩니다. 코드를 직접 고쳐 저장하면 자동 갱신이 멈춥니다.
            {auto.detail === "csc" && " 노드가 많아 CSU는 CSC 안의 개수로 접어서 그렸습니다."}
          </span>
        </div>
      )}
      {!auto && block.regenerable && (
        <span className="hint">직접 수정한 도식입니다(구성이 바뀌어도 자동으로 바뀌지 않음).</span>
      )}
      {unchanged ? (
        // 저장된 도식: 서버가 렌더링해 저장한 SVG(인쇄본과 같은 결과)를 그대로 보여 준다.
        <div className="diagram-view" dangerouslySetInnerHTML={{ __html: saved.svg! }} />
      ) : (
        draft.trim() && <MermaidDiagram source={draft} />
      )}
      <span className="hint">
        {unchanged ? "저장된 도식입니다(인쇄·PDF와 같은 결과)." : "미리보기입니다. 저장하면 서버가 문법을 검증하고 인쇄용 이미지(SVG)로 저장합니다."}
      </span>

      <div className="row">
        <select className="select" aria-label="도식 유형" value={diagramType} onChange={(e) => setDiagramType(e.target.value)}>
          {diagramTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <input
          className="input flex-1"
          aria-label="다이어그램으로 표현할 내용을 설명하세요" placeholder="다이어그램으로 표현할 내용을 설명하세요"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button className="btn btn-tertiary" disabled={busy || generating} onClick={makeSkeleton}>
          시작 코드 생성
        </button>
      </div>
      <AiFeature feature="diagram" label="AI 도식 초안" sends="위에 쓴 설명과 프로젝트의 구성 이름">
        <div>
          <button type="button" className="btn btn-tertiary" disabled={busy || generating || prompt.trim().length < 5} onClick={generate}>
            {generating ? "AI가 만드는 중…" : "AI 초안 생성"}
          </button>
        </div>
        <AiProgress running={generating} error={null} />
      </AiFeature>
      {ai && (
        <div className="ai-draft stack" role="status">
          <div className="row gap-1">
            <span className="badge badge-warning">AI 생성 초안</span>
            <span className="hint">{ai.model} · {ai.generatedAt.slice(0, 16).replace("T", " ")}</span>
          </div>
          {aiNote && <span className="hint">{aiNote}</span>}
          <label className="row gap-1">
            <input type="checkbox" checked={ai.reviewed} onChange={(e) => setAi({ ...ai, reviewed: e.target.checked })} />
            <span>내용(이름·관계·순서)을 직접 확인했습니다. 확인하지 않으면 작성 규칙 점검이 경고합니다.</span>
          </label>
        </div>
      )}
      {info && <span className="hint">양식에서 쓰이는 곳: {info.usedIn}</span>}
      {info?.approximation && <span className="hint text-danger">{info.approximation}</span>}

      <textarea
        className="textarea diagram-code"
        aria-label="다이어그램 코드"
        placeholder="코드를 몰라도 됩니다 — 위에서 'AI 초안 생성' 또는 '시작 코드 생성'을 누르고, 필요하면 따옴표 안의 글자만 고치세요"
        spellCheck={false}
        value={source}
        onChange={(e) => setSource(e.target.value)}
      />
      <div className="row">
        <input
          className="input flex-1"
          aria-label="그림 캡션 (예: 장비 실행 개념도)" placeholder="그림 캡션 (예: 장비 실행 개념도)"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
        />
        {block.regenerable && (
          <button
            className="btn btn-tertiary"
            disabled={busy}
            title="원천 데이터(구성·장비 계층·원천 표)에서 도식을 다시 만듭니다"
            onClick={() => {
              if (!auto && !window.confirm("직접 수정한 내용이 구성에서 만든 도식으로 대체됩니다(이전 리비전은 남습니다). 계속할까요?")) return;
              onRegenerate();
            }}
          >
            구성에서 다시 생성
          </button>
        )}
        <button
          className="btn btn-primary"
          disabled={busy || !source.trim()}
          onClick={() =>
            onSave({
              diagramType,
              prompt,
              mermaidSource: source,
              caption,
              // 코드를 그대로 두고 캡션만 바꾼 경우에는 자동 생성 표시를 유지한다(직접 수정하면 표시가 사라져 자동 갱신이 멈춘다).
              ...(auto && source === saved.mermaidSource ? { generator: auto } : {}),
              ...(ai ? { ai } : {}),
            })
          }
        >
          도식 저장
        </button>
      </div>
      <CaptionAi blockId={block.id} content={{ source }} disabled={busy || !source.trim()} onPick={setCaption} />
      <span className="hint">코드(Mermaid)가 낯설면 오른쪽 아래 <strong>도움말</strong>의 "도식 만들기"를 보세요(유형별 예시는 사용자 매뉴얼 부록 D).</span>
      <span className="hint">캡션은 "그림 N. ○○○" 형태로 그림 아래에 자동 번호와 함께 표시됩니다. "AI 초안 생성"은 LLM이 설명으로 도식 구조를 만들고 서버가 검증해 코드로 바꿉니다. 초안은 반드시 직접 확인하세요.</span>
    </div>
  );
}
