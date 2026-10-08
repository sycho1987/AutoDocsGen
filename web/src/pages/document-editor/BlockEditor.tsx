import { useEffect, useState } from "react";
import { downloadFile } from "../../api/client";
import { AuthImage } from "../../components/AuthImage";
import { EditFooter } from "../../components/EditCard";
import type { AiDiagramDraft, AiDraftMeta, ContentBlock, DiagramPayload, DiagramTypeInfo } from "../../api/types";
import { FileUploadButton } from "../../components/FileUploadButton";
import { MermaidDiagram } from "../../components/MermaidDiagram";

/** 자동 생성 표시(payload.generator.kind)에 따른 안내 문구 */
const GENERATOR_SOURCE: Record<string, string> = {
  "csci-structure": "CSCI/CSC/CSU 구성 기반",
  "csci-structure-table": "CSCI/CSC/CSU 구성 기반",
  "hw-family": "장비 계층 기반",
  "hw-sw-link": "장비·CSC 구성 기반",
  "interface-diagram": "인터페이스 목록 표 기반",
  "organization-chart": "참가조직 표 기반",
  "schedule-gantt": "시험 세부 일정 표 기반",
};
const sourceOf = (kind: string) => GENERATOR_SOURCE[kind] ?? "다른 데이터 기반";

interface BlockActions {
  onSaveText: (markdown: string) => void;
  onUploadTable: (file: File, caption: string) => void;
  onUploadImage: (file: File, caption: string) => void;
  onSaveDiagram: (payload: DiagramPayload) => void;
  onRequestSkeleton: (diagramType: string, prompt: string) => Promise<string | null>;
  onGenerateDiagram: (diagramType: string, prompt: string) => Promise<AiDiagramDraft | null>;
  onRegenerateDiagram: () => void;
  onSaveCaption: (caption: string) => void;
  onSaveTable: (columns: string[], rows: string[][]) => void;
  onDeleteBlock: () => void;
}

export function BlockEditor({
  block,
  busy,
  diagramTypes,
  ...actions
}: { block: ContentBlock; busy: boolean; diagramTypes: DiagramTypeInfo[] } & BlockActions) {
  // 처음엔 읽기 화면, [편집]으로 편집 상태. 내용이 없는 새 블록은 바로 편집 상태로 시작하고, 저장되어 새 리비전이 생기면 읽기 화면으로 돌아간다.
  const revisionId = block.latestRevision?.id;
  const [editing, setEditing] = useState(!revisionId);
  useEffect(() => {
    if (revisionId) setEditing(false);
  }, [revisionId]);

  return (
    <div className={`block-card${editing ? " is-editing" : ""}`}>
      <div className="block-type row between">
        <span>
          {block.blockType}
          {block.scope === "SHARED" ? " · 공유" : ""}
        </span>
        <span className="row">
          {editing ? (
            <>
              <span className="badge badge-info">편집 중</span>
              <button className="btn btn-ghost text-danger" disabled={busy} aria-label={`${block.blockType} 블록 삭제`} onClick={actions.onDeleteBlock}>
                블록 삭제
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-secondary" aria-label={`${block.blockType} 블록 편집`} onClick={() => setEditing(true)}>
              편집
            </button>
          )}
        </span>
      </div>

      {block.scope === "SHARED" && (
        <div className="shared-warning">
          이 블록은 {block.sharedByCount ?? 1}개 섹션에서 공유됩니다. 수정하면 전체에 반영됩니다.
        </div>
      )}

      {!editing && <BlockView block={block} />}

      {editing && block.blockType === "TEXT" && <TextBlockBody block={block} busy={busy} onSave={actions.onSaveText} />}
      {editing && block.blockType === "TABLE" && (
        <TableBlockBody
          block={block}
          busy={busy}
          onSaveTable={actions.onSaveTable}
          onSaveCaption={actions.onSaveCaption}
          onUpload={actions.onUploadTable}
          onRegenerate={actions.onRegenerateDiagram}
        />
      )}
      {editing && block.blockType === "IMAGE" && (
        <ImageBlockBody block={block} busy={busy} onSaveCaption={actions.onSaveCaption} onUpload={actions.onUploadImage} />
      )}
      {editing && block.blockType === "DIAGRAM" && (
        <DiagramBlockBody
          // 저장·다시 생성 등으로 새 리비전이 생기면 입력 상태(코드·캡션)를 저장된 값으로 새로 시작한다.
          key={block.latestRevision?.id ?? "new"}
          block={block}
          busy={busy}
          diagramTypes={diagramTypes}
          onSave={actions.onSaveDiagram}
          onRequestSkeleton={actions.onRequestSkeleton}
          onGenerate={actions.onGenerateDiagram}
          onRegenerate={actions.onRegenerateDiagram}
        />
      )}
      {editing && revisionId && <EditFooter cancelLabel="편집 닫기" onCancel={() => setEditing(false)} />}
      {editing && revisionId && <span className="hint">저장하지 않고 닫으면 고친 내용이 사라집니다.</span>}
    </div>
  );
}

/** 읽기 화면: 저장된 내용을 그대로 보여 준다(문서에 들어가는 모양에 가깝게). */
function BlockView({ block }: { block: ContentBlock }) {
  const p = (block.latestRevision?.payload ?? {}) as Record<string, unknown>;
  const caption = typeof p.caption === "string" && p.caption ? p.caption : "";
  if (block.blockType === "TEXT") {
    const md = typeof p.markdown === "string" ? p.markdown : "";
    return <div className="block-view mt-2 text-pre">{md.trim() ? md : <span className="hint">(내용 없음)</span>}</div>;
  }
  if (block.blockType === "TABLE") {
    const columns = Array.isArray(p.columns) ? (p.columns as string[]) : [];
    const rows = Array.isArray(p.rows) ? (p.rows as string[][]) : [];
    const generator = p.generator as { kind: string } | undefined;
    return (
      <div className="stack mt-2">
        {generator && <span className="badge badge-info">자동 생성 · {sourceOf(generator.kind)}</span>}
        {caption && <strong className="block-caption">표 · {caption}</strong>}
        {columns.length === 0 ? (
          <span className="hint">(표 내용 없음)</span>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {columns.map((c, i) => (
                    <th key={i} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }
  if (block.blockType === "IMAGE") {
    const assetUrl = typeof p.assetUrl === "string" ? p.assetUrl : "";
    return (
      <div className="stack mt-2">
        {assetUrl ? (
          <div className="image-frame">
            <AuthImage assetUrl={assetUrl} alt={caption} />
          </div>
        ) : (
          <span className="hint">(이미지 없음)</span>
        )}
        {caption && <strong className="block-caption">그림 · {caption}</strong>}
      </div>
    );
  }
  const svg = typeof p.svg === "string" ? p.svg : "";
  const ai = p.ai as AiDraftMeta | undefined;
  const generator = p.generator as { kind: string } | undefined;
  return (
    <div className="stack mt-2">
      <div className="row gap-1">
        {generator && <span className="badge badge-info">자동 생성 · {sourceOf(generator.kind)}</span>}
        {ai && <span className={`badge ${ai.reviewed ? "badge-info" : "badge-warning"}`}>{ai.reviewed ? "AI 초안 · 확인함" : "AI 초안 · 확인 필요"}</span>}
      </div>
      {svg ? <div className="diagram-view" dangerouslySetInnerHTML={{ __html: svg }} /> : <span className="hint">(저장된 도식 없음)</span>}
      {caption && <strong className="block-caption">그림 · {caption}</strong>}
    </div>
  );
}

function TextBlockBody({
  block,
  busy,
  onSave,
}: {
  block: ContentBlock;
  busy: boolean;
  onSave: (markdown: string) => void;
}) {
  const [markdown, setMarkdown] = useState((block.latestRevision?.payload as { markdown?: string })?.markdown ?? "");
  return (
    <div className="stack mt-2">
      <textarea className="textarea" value={markdown} onChange={(e) => setMarkdown(e.target.value)} />
      <div>
        <button className="btn btn-primary" disabled={busy} onClick={() => onSave(markdown)}>
          저장
        </button>
      </div>
    </div>
  );
}

function CaptionRow({
  placeholder,
  caption,
  busy,
  onChange,
  onSave,
}: {
  placeholder: string;
  caption: string;
  busy: boolean;
  onChange: (caption: string) => void;
  onSave: (caption: string) => void;
}) {
  return (
    <div className="row">
      <input
        className="input flex-1"
        placeholder={placeholder}
        value={caption}
        onChange={(e) => onChange(e.target.value)}
 />
      <button className="btn btn-secondary" disabled={busy} onClick={() => onSave(caption)}>
        캡션 저장
      </button>
    </div>
  );
}

function TableBlockBody({
  block,
  busy,
  onSaveTable,
  onSaveCaption,
  onUpload,
  onRegenerate,
}: {
  block: ContentBlock;
  busy: boolean;
  onSaveTable: (columns: string[], rows: string[][]) => void;
  onSaveCaption: (caption: string) => void;
  onUpload: (file: File, caption: string) => void;
  onRegenerate: () => void;
}) {
  const payload = (block.latestRevision?.payload ?? {}) as {
    columns?: string[];
    rows?: string[][];
    caption?: string;
    generator?: { kind: string };
  };
  const [caption, setCaption] = useState(payload.caption ?? "");
  const [tableColumns, setTableColumns] = useState<string[]>(payload.columns ?? []);
  const [tableRows, setTableRows] = useState<string[][]>(payload.rows ?? []);
  const [tableDirty, setTableDirty] = useState(false);

  useEffect(() => {
    setTableColumns(payload.columns ?? []);
    setTableRows(payload.rows ?? []);
    setTableDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.latestRevision?.id]);

  function updateHeader(index: number, value: string) {
    setTableColumns((prev) => prev.map((c, i) => (i === index ? value : c)));
    setTableDirty(true);
  }
  function updateCell(rowIndex: number, colIndex: number, value: string) {
    setTableRows((prev) =>
      prev.map((row, i) => (i === rowIndex ? row.map((c, j) => (j === colIndex ? value : c)) : row))
    );
    setTableDirty(true);
  }
  function addColumn() {
    setTableColumns((prev) => [...prev, `열${prev.length + 1}`]);
    setTableRows((prev) => prev.map((row) => [...row, ""]));
    setTableDirty(true);
  }
  function removeColumn(index: number) {
    setTableColumns((prev) => prev.filter((_, i) => i !== index));
    setTableRows((prev) => prev.map((row) => row.filter((_, i) => i !== index)));
    setTableDirty(true);
  }
  function addTableRow() {
    setTableRows((prev) => [...prev, tableColumns.map(() => "")]);
    setTableDirty(true);
  }
  function removeTableRow(index: number) {
    setTableRows((prev) => prev.filter((_, i) => i !== index));
    setTableDirty(true);
  }

  return (
    <div className="stack mt-2">
      {payload.generator && (
        <div className="row gap-1">
          <span className="badge badge-info">자동 생성 · {sourceOf(payload.generator.kind)}</span>
          <span className="hint">구성이 바뀌면 자동으로 갱신됩니다. 표를 직접 고쳐 저장하면 자동 갱신이 멈춥니다.</span>
        </div>
      )}
      {!payload.generator && block.regenerable && <span className="hint">직접 수정한 표입니다(구성이 바뀌어도 자동으로 바뀌지 않음).</span>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {tableColumns.map((c, i) => (
                <th key={i}>
                  <div className="row gap-1">
                    <input
                      className="input flex-1"
                      value={c}
                      onChange={(e) => updateHeader(i, e.target.value)}
 />
                    <button className="btn btn-ghost" disabled={busy} onClick={() => removeColumn(i)}>
                      ×
                    </button>
                  </div>
                </th>
              ))}
              <th className="w-1pct"></th>
            </tr>
          </thead>
          <tbody>
            {tableRows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>
                    <input className="input" value={cell} onChange={(e) => updateCell(i, j, e.target.value)} />
                  </td>
                ))}
                <td>
                  <button className="btn btn-ghost" disabled={busy} onClick={() => removeTableRow(i)}>
                    삭제
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tableColumns.length === 0 && <div className="empty-state">아직 열이 없습니다. "열 추가"로 시작하세요.</div>}
      <div className="row">
        <button className="btn btn-secondary" disabled={busy} onClick={addColumn}>
          + 열 추가
        </button>
        <button className="btn btn-secondary" disabled={busy || tableColumns.length === 0} onClick={addTableRow}>
          + 행 추가
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !tableDirty}
          onClick={() => {
            onSaveTable(tableColumns, tableRows);
            setTableDirty(false);
          }}
        >
          표 내용 저장
        </button>
        {block.regenerable && (
          <button
            className="btn btn-secondary"
            disabled={busy}
            title="구성 데이터에서 표를 다시 만듭니다"
            onClick={() => {
              if (!payload.generator && !window.confirm("직접 수정한 내용이 구성에서 만든 표로 대체됩니다(이전 리비전은 남습니다). 계속할까요?")) return;
              onRegenerate();
            }}
          >
            구성에서 다시 생성
          </button>
        )}
      </div>
      <CaptionRow
        placeholder="표 캡션 (예: 소프트웨어 형상항목 목록)"
        caption={caption}
        busy={busy}
        onChange={setCaption}
        onSave={onSaveCaption}
      />
      <span className="hint">캡션은 "표 N. ○○○" 형태로 표 위에 자동 번호와 함께 표시됩니다.</span>
      <div className="file-upload-row">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={tableColumns.length === 0}
          onClick={() =>
            downloadFile(
              `/excel-template?columns=${encodeURIComponent(JSON.stringify(tableColumns))}&filename=${encodeURIComponent("표_샘플.xlsx")}`,
              "표_샘플.xlsx"
            )
          }
        >
          샘플 엑셀 다운로드
        </button>
        <FileUploadButton
          accept=".xlsx"
          disabled={busy}
          label="엑셀로 업로드"
          onFile={(file) => onUpload(file, caption)}
        />
      </div>
      <span className="hint">샘플 엑셀을 다운로드해 작업한 뒤 업로드하세요. 첫 행을 컬럼명으로 사용하며, 위 표 내용 전체를 대체합니다.</span>
    </div>
  );
}

function ImageBlockBody({
  block,
  busy,
  onSaveCaption,
  onUpload,
}: {
  block: ContentBlock;
  busy: boolean;
  onSaveCaption: (caption: string) => void;
  onUpload: (file: File, caption: string) => void;
}) {
  const payload = (block.latestRevision?.payload ?? {}) as { assetUrl?: string; caption?: string };
  const [caption, setCaption] = useState(payload.caption ?? "");
  return (
    <div className="stack mt-2">
      {payload.assetUrl && (
        <div className="image-frame">
          <AuthImage assetUrl={payload.assetUrl} alt={payload.caption ?? ""} />
        </div>
      )}
      <CaptionRow
        placeholder="그림 캡션 (예: 하드웨어/소프트웨어 연계 구조도)"
        caption={caption}
        busy={busy}
        onChange={setCaption}
        onSave={onSaveCaption}
      />
      <span className="hint">캡션은 "그림 N. ○○○" 형태로 그림 아래에 자동 번호와 함께 표시됩니다.</span>
      <FileUploadButton accept="image/*" disabled={busy} label="이미지 선택" onFile={(file) => onUpload(file, caption)} />
    </div>
  );
}

/** 입력이 멈춘 뒤에 값을 반영한다(코드를 칠 때마다 다이어그램을 다시 그리지 않도록). */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

function DiagramBlockBody({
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
  // 로컬 LLM이 만든 초안이면 출처와 사람의 확인 여부를 함께 저장한다.
  const [ai, setAi] = useState<AiDraftMeta | undefined>(saved.ai);
  const [generating, setGenerating] = useState(false);
  const [aiNote, setAiNote] = useState("");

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
        <button className="btn btn-secondary" disabled={busy || generating} onClick={makeSkeleton}>
          시작 코드 생성
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || generating || prompt.trim().length < 5}
          title="이 컴퓨터의 로컬 LLM이 설명으로 도식 초안을 만듭니다(외부로 전송하지 않음)"
          onClick={generate}
        >
          {generating ? "AI가 만드는 중…" : "AI 초안 생성"}
        </button>
      </div>
      {generating && <span className="hint" role="status">로컬 LLM이 도식을 만들고 있습니다. 모델에 따라 수십 초에서 몇 분 걸립니다.</span>}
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
            className="btn btn-secondary"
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
      <span className="hint">코드(Mermaid)가 낯설면 오른쪽 아래 <strong>도움말</strong>의 "도식 만들기"를 보세요(유형별 예시는 사용자 매뉴얼 부록 D).</span>
      <span className="hint">캡션은 "그림 N. ○○○" 형태로 그림 아래에 자동 번호와 함께 표시됩니다. "AI 초안 생성"은 이 컴퓨터의 로컬 LLM이 설명으로 도식 구조를 만들고 서버가 검증해 코드로 바꿉니다. 초안은 반드시 직접 확인하세요.</span>
    </div>
  );
}
