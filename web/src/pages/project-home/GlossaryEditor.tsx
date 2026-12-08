import { useEffect, useState } from "react";
import { api, downloadFile } from "../../api/client";
import type { ContentBlock } from "../../api/types";
import { EditFooter } from "../../components/EditCard";
import { FileUploadButton } from "../../components/FileUploadButton";
import { GlossaryAi } from "./GlossaryAi";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

interface TablePayload {
  columns?: string[];
  rows?: string[][];
}

export function GlossaryEditor({
  projectId,
  block,
  busy,
  setBusy,
  ensureBlock,
  onSaved,
  onError,
  editing,
  onClose,
}: {
  projectId: string;
  editing: boolean;
  onClose: () => void;
  block: ContentBlock | null;
  busy: boolean;
  setBusy: (b: boolean) => void;
  ensureBlock: () => Promise<string>;
  onSaved: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const payload = (block?.latestRevision?.payload as TablePayload) ?? {};
  const [columns, setColumns] = useState<string[]>(payload.columns ?? ["용어/약어", "설명"]);
  const [rows, setRows] = useState<string[][]>(payload.rows ?? []);
  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(editing && dirty);

  useEffect(() => {
    setColumns(payload.columns ?? ["용어/약어", "설명"]);
    setRows(payload.rows ?? []);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block?.latestRevision?.id]);

  const named = columns.findIndex((c, i) => i > 0 && /설명|의미|뜻|정의|내용/.test(c));
  const descriptionAt = named > 0 ? named : 1;

  function updateCell(rowIndex: number, colIndex: number, value: string) {
    setRows((prev) => prev.map((row, i) => (i === rowIndex ? row.map((c, j) => (j === colIndex ? value : c)) : row)));
    setDirty(true);
  }

  function addRow() {
    setRows((prev) => [...prev, columns.map(() => "")]);
    setDirty(true);
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index));
    setDirty(true);
  }

  function cancel() {
    setColumns(payload.columns ?? ["용어/약어", "설명"]);
    setRows(payload.rows ?? []);
    setDirty(false);
    onClose();
  }

  async function save() {
    setBusy(true);
    try {
      const blockId = await ensureBlock();
      await api.post(`/blocks/${blockId}/revisions`, { payload: { columns, rows } });
      setDirty(false);
      await onSaved();
      onClose();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function uploadExcel(file: File) {
    setBusy(true);
    try {
      const blockId = await ensureBlock();
      const form = new FormData();
      form.append("file", file);
      await api.postForm(`/blocks/${blockId}/revisions/table-import`, form);
      await onSaved();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <div className="table-wrap">
        {rows.length === 0 ? (
          <div className="empty-state">등록된 용어가 없습니다. 오른쪽 위 [편집]에서 추가하세요.</div>
        ) : (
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
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>
                    <input className="input" value={cell} onChange={(e) => updateCell(i, j, e.target.value)} />
                  </td>
                ))}
                <td>
                  <button className="btn btn-ghost" onClick={() => removeRow(i)}>
                    삭제
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <div className="empty-state">등록된 용어가 없습니다.</div>}
      </div>
      <div className="row between">
        <div className="row">
          <button className="btn btn-tertiary" disabled={busy} onClick={addRow}>
            + 행 추가
          </button>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-tertiary"
            onClick={() =>
              downloadFile(
                `/excel-template?columns=${encodeURIComponent(JSON.stringify(columns))}&filename=${encodeURIComponent("용어_약어_샘플.xlsx")}`,
                "용어_약어_샘플.xlsx"
              )
            }
          >
            샘플 엑셀 다운로드
          </button>
          <FileUploadButton accept=".xlsx" disabled={busy} label="엑셀로 업로드(교체)" onFile={uploadExcel} />
        </div>
      </div>
      <span className="hint">샘플 엑셀을 다운로드해 작업한 뒤 업로드하세요. 첫 행을 컬럼명으로 사용하며, 기존 표 전체를 대체합니다. 엑셀 업로드는 바로 저장됩니다.</span>
      {columns.length > 1 && (
        <GlossaryAi
          projectId={projectId}
          empty={[...new Set(rows.filter((r) => r[0]?.trim() && r[0].trim().length <= 100 && !r[descriptionAt]?.trim()).map((r) => r[0].trim()))]}
          onFill={(found) => {
            setRows((prev) => prev.map((r) => (found.has(r[0]?.trim()) && !r[descriptionAt]?.trim() ? columns.map((_, j) => (j === descriptionAt ? found.get(r[0].trim())! : r[j] ?? "")) : r)));
            setDirty(true);
          }}
        />
      )}
      <EditFooter busy={busy} saveDisabled={!dirty} onSave={save} onCancel={cancel} />
    </div>
  );
}
