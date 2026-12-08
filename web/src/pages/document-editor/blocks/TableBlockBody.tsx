import { useEffect, useState } from "react";
import { downloadFile } from "../../../api/client";
import type { ContentBlock } from "../../../api/types";
import { FileUploadButton } from "../../../components/FileUploadButton";
import { useParams } from "react-router-dom";
import { isFunctionTable, mergeFunctionRows } from "../../../lib/functionTable";
import { CaptionAi } from "./CaptionAi";
import { CaptionRow } from "./CaptionRow";
import { CodeFunctions } from "./CodeFunctions";
import { sourceOf } from "./generatorSource";
import { useUnsavedChanges } from "../../../lib/unsavedChanges";

export function TableBlockBody({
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
  const { projectId } = useParams();
  const [caption, setCaption] = useState(payload.caption ?? "");
  const [tableColumns, setTableColumns] = useState<string[]>(payload.columns ?? []);
  const [tableRows, setTableRows] = useState<string[][]>(payload.rows ?? []);
  const [tableDirty, setTableDirty] = useState(false);
  useUnsavedChanges(tableDirty || caption !== (payload.caption ?? ""));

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
        <button className="btn btn-tertiary" disabled={busy} onClick={addColumn}>
          + 열 추가
        </button>
        <button className="btn btn-tertiary" disabled={busy || tableColumns.length === 0} onClick={addTableRow}>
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
            className="btn btn-tertiary"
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
      {projectId && isFunctionTable(tableColumns) && (
        <CodeFunctions
          projectId={projectId}
          onInsert={(found) => {
            setTableRows((prev) => mergeFunctionRows(prev, found));
            setTableDirty(true);
          }}
        />
      )}
      <CaptionRow
        placeholder="표 캡션 (예: 소프트웨어 형상항목 목록)"
        caption={caption}
        busy={busy}
        onChange={setCaption}
        onSave={onSaveCaption}
      />
      <span className="hint">캡션은 "표 N. ○○○" 형태로 표 위에 자동 번호와 함께 표시됩니다.</span>
      <CaptionAi blockId={block.id} content={{ columns: tableColumns, rows: tableRows.slice(0, 15) }} disabled={busy || tableRows.length === 0} onPick={setCaption} />
      <div className="file-upload-row">
        <button
          type="button"
          className="btn btn-tertiary"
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
