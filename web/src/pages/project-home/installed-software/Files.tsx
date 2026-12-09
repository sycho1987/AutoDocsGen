import { useEffect, useId, useState, type ChangeEvent } from "react";
import { api, downloadFile } from "../../../api/client";
import type { Device } from "../../../api/types";
import { Modal } from "../../../components/Modal";

type FileKind = "EXECUTABLE" | "PROJECT" | "SOURCE" | "OTHER";
interface FileRow {
  id: string;
  deviceId: string;
  kind: FileKind;
  seq: number | null;
  filename: string;
  version: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  fileDate: string | null;
  loc: number | null;
  swPartNo: string | null;
  description: string | null;
  swCategory: string | null;
  notes: string | null;
}

const FILE_KIND_LABEL: Record<FileKind, string> = { EXECUTABLE: "실행 파일(SPS 2.1)", PROJECT: "프로젝트 파일(SPS 2.2)", SOURCE: "원본(소스) 파일(SPS 2.2)", OTHER: "기타 파일(SPS 2.3)" };
// 화면 표에 보일 칸(엑셀·SPS 표는 종류별 양식 열 전부)
const FILE_FIELDS: [keyof FileRow, string][] = [["seq", "순번"], ["filename", "파일명"], ["version", "버전"], ["sizeBytes", "크기(Byte)"], ["checksum", "첵섬"], ["fileDate", "수정·생성일"], ["loc", "라인수"], ["swPartNo", "SW부품번호"], ["description", "기능 설명"], ["swCategory", "SW 구분"], ["notes", "비고"]];

/** 디바이스·종류별 산출 파일 목록: 엑셀로 통째로 올리기·내려받기, 화면에서 한 줄씩 추가·고치기·삭제. */
export function Files({ projectId, devices, canEdit, onError }: { projectId: string; devices: Device[]; canEdit: boolean; onError: (err: unknown) => void }) {
  const uid = useId();
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? "");
  const [kind, setKind] = useState<FileKind>("EXECUTABLE");
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [editing, setEditing] = useState<FileRow | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const current = deviceId || devices[0]?.id || "";
  const load = () => {
    if (!current) return;
    api.get<FileRow[]>(`/projects/${projectId}/artifact-files?deviceId=${encodeURIComponent(current)}&kind=${kind}`).then(setFiles).catch(onError);
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, current, kind]);
  if (!current) return null;

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!window.confirm(`${current}의 ${FILE_KIND_LABEL[kind]} 목록을 이 엑셀로 통째로 바꿉니다. 계속할까요?`)) return;
    const form = new FormData();
    form.append("deviceId", current);
    form.append("kind", kind);
    form.append("file", file);
    try {
      const r = await api.postForm<{ importedCount: number; skippedRows: { row: number; reason: string }[] }>(`/projects/${projectId}/artifact-files/import`, form);
      setNotice(`${r.importedCount}개를 올렸습니다.${r.skippedRows.length ? ` 건너뛴 행: ${r.skippedRows.slice(0, 5).map((x) => `${x.row}행(${x.reason})`).join(", ")}${r.skippedRows.length > 5 ? " …" : ""}` : ""}`);
      load();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <>
      <h3>산출 파일 목록</h3>
      <div className="row items-end gap-2">
        <div className="field">
          <label htmlFor={`${uid}-dev`}>디바이스</label>
          <select id={`${uid}-dev`} className="select" value={current} onChange={(e) => setDeviceId(e.target.value)}>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}({d.id})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${uid}-kind`}>종류</label>
          <select id={`${uid}-kind`} className="select" value={kind} onChange={(e) => setKind(e.target.value as FileKind)}>
            {(Object.keys(FILE_KIND_LABEL) as FileKind[]).map((k) => (
              <option key={k} value={k}>
                {FILE_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => downloadFile(`/projects/${projectId}/artifact-files/export?deviceId=${encodeURIComponent(current)}&kind=${kind}`, `${current}_${kind}.xlsx`).catch(onError)}>
          엑셀 내려받기
        </button>
        <label htmlFor={`${uid}-file`} className="btn btn-secondary mb-0">
          엑셀 올리기(통째로 바꿈)
        </label>
        <input id={`${uid}-file`} type="file" accept=".xlsx" className="sr-only" disabled={!canEdit} onChange={importFile} />
        <button type="button" className="btn btn-tertiary" disabled={!canEdit} onClick={() => setEditing("new")}>
          + 파일
        </button>
      </div>
      <p className="hint">엑셀 내려받기는 SPS 표와 같은 열의 양식입니다(목록이 비면 빈 양식). 빌드 도구가 만든 목록을 이 양식에 붙여 올리면 됩니다.</p>
      {notice && (
        <p role="status" className="hint">
          {notice}
        </p>
      )}
      {files && files.length === 0 && <p className="hint">이 디바이스·종류의 파일이 없습니다.</p>}
      {files && files.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {FILE_FIELDS.map(([, h]) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
                <th scope="col">고치기</th>
              </tr>
            </thead>
            <tbody>
              {files.slice(0, 500).map((f) => (
                <tr key={f.id}>
                  {FILE_FIELDS.map(([k]) => (
                    <td key={k}>{f[k] == null ? "" : k === "sizeBytes" ? Number(f[k]).toLocaleString("en-US") : String(f[k])}</td>
                  ))}
                  <td>
                    <button type="button" className="btn btn-ghost" disabled={!canEdit} aria-label={`${f.filename} 고치기`} onClick={() => setEditing(f)}>
                      고치기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {files.length > 500 && <p className="hint">앞의 500개만 보입니다(전체 {files.length}개, 엑셀로 내려받아 확인하세요).</p>}
        </div>
      )}
      {editing && (
        <FileDialog
          projectId={projectId}
          deviceId={current}
          kind={kind}
          file={editing === "new" ? null : editing}
          onError={onError}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </>
  );
}

function FileDialog({ projectId, deviceId, kind, file, onError, onClose, onSaved }: {
  projectId: string;
  deviceId: string;
  kind: FileKind;
  file: FileRow | null;
  onError: (err: unknown) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const uid = useId();
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(FILE_FIELDS.map(([k]) => [k, file?.[k] == null ? "" : String(file[k])])));
  const numeric = new Set(["seq", "sizeBytes", "loc"]);
  const invalid = !f.filename?.trim() || [...numeric].some((k) => f[k] && !/^\d+$/.test(f[k].trim()));

  async function save() {
    const body = Object.fromEntries(FILE_FIELDS.map(([k]) => [k, f[k]?.trim() ? (numeric.has(k) ? Number(f[k]) : f[k].trim()) : null]));
    try {
      if (file) await api.patch(`/artifact-files/${file.id}`, body);
      else await api.post(`/projects/${projectId}/artifact-files`, { ...body, deviceId, kind });
      onSaved();
    } catch (err) {
      onError(err);
    }
  }
  async function remove() {
    if (!file || !window.confirm(`${file.filename}을(를) 목록에서 지울까요?`)) return;
    try {
      await api.delete(`/artifact-files/${file.id}`);
      onSaved();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <Modal title={file ? "파일 고치기" : "파일 추가"} onClose={onClose} panelStyle={{ width: "min(48rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}>
      <div className="stack">
        <p className="hint mb-0">
          {deviceId} · {FILE_KIND_LABEL[kind]}
        </p>
        <div className="row">
          {FILE_FIELDS.map(([k, label]) => (
            <div key={k} className="field">
              <label htmlFor={`${uid}-${k}`}>
                {label}
                {k === "filename" ? " (필수)" : ""}
              </label>
              <input id={`${uid}-${k}`} className="input" inputMode={numeric.has(k) ? "numeric" : undefined} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="row justify-between">
          {file ? (
            <button type="button" className="btn btn-danger" onClick={remove}>
              삭제
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn btn-primary" disabled={invalid} onClick={save}>
            저장
          </button>
        </div>
      </div>
    </Modal>
  );
}
