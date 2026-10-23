import { useId, useState } from "react";
import { api, ApiError } from "../api/client";
import type { Device, HwpImportAction, HwpImportPreview, HwpImportResult } from "../api/types";
import { FileUploadButton } from "./FileUploadButton";
import { HwpPreview } from "./HwpPreview";
import { Modal } from "./Modal";

// 기존 한글 산출물(HWP·HWPX)의 표에서 구성(CSC/CSU)·요구사항·설계·시험 식별자·추적 연결을 읽어 이 프로젝트에 넣는다.
// [미리보기]로 무엇을 읽었는지 확인한 뒤 [가져오기]를 누른다. 같은 식별자·CSC/CSU가 있으면 파일 내용으로 덮어쓴다.
const KIND_LABELS = { requirement: "요구사항", design: "설계", test: "시험" } as const;
const ACTION_LABELS: Record<HwpImportAction, string> = { new: "추가", update: "덮어씀", skip: "건너뜀" };
const TABLE_KIND_LABELS = { structure: "구성표", trace: "추적표", items: "식별자표", other: "해당 없음" } as const;
const MAX_ROWS = 200;

export function HwpImportDialog({ projectId, devices, onClose, onDone }: { projectId: string; devices: Device[]; onClose: () => void; onDone: (result: HwpImportResult) => void }) {
  const uid = useId();
  const [file, setFile] = useState<File | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [parts, setParts] = useState({ structure: true, items: true, trace: true });
  const [preview, setPreview] = useState<HwpImportPreview | null>(null);
  const [viewing, setViewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setPreview(null);
    setError(null);
  };
  const form = (f: File) => {
    const fd = new FormData();
    fd.append("file", f);
    if (deviceId) fd.append("deviceId", deviceId);
    for (const [k, v] of Object.entries(parts)) fd.append(k, String(v));
    return fd;
  };
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.detail ?? err.message : "요청에 실패했습니다.");

  async function runPreview() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.postForm<HwpImportPreview>(`/projects/${projectId}/hwp-imports/preview`, form(file)));
    } catch (err) {
      setPreview(null);
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await api.postForm<HwpImportResult>(`/projects/${projectId}/hwp-imports`, form(file)));
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }

  const s = preview?.summary;
  const changes = s ? s.unitsNew + s.unitsUpdate + s.itemsNew + s.itemsUpdate + s.links : 0;
  const itemTotal = s ? s.itemsNew + s.itemsUpdate + s.itemsSkip : 0;

  return (
    <Modal title="한글 문서에서 가져오기" onClose={onClose} panelStyle={{ width: "min(900px, 92vw)", maxHeight: "90vh", overflowY: "auto" }}>
      <p className="hint mb-3">
        이미 한글로 작성한 SRS·SDD·STD 등에서 표를 읽어 구성(CSC/CSU), 요구사항·설계·시험 식별자, 추적 연결을 가져옵니다.
        같은 식별자나 같은 CSC/CSU가 있으면 파일 내용으로 덮어쓰고, 파일에 없는 기존 항목은 그대로 둡니다.
      </p>

      <div className="field mb-3">
        <span className="krds-form-label" id={`${uid}-file`}>한글 파일(.hwp·.hwpx, 30MB 이하)</span>
        <div className="row gap-3">
          <FileUploadButton
            accept=".hwp,.hwpx,application/x-hwp,application/hwp+zip"
            disabled={busy}
            label="파일 선택"
            onFile={(f) => {
              setFile(f);
              reset();
            }}
          />
          <button type="button" className="btn btn-ghost" disabled={!file} onClick={() => setViewing(true)}>
            원본 보기
          </button>
        </div>
      </div>

      <div className="field mb-3">
        <label htmlFor={`${uid}-device`}>구성(CSC/CSU)을 넣을 CSCI</label>
        <select id={`${uid}-device`} className="select" value={deviceId} aria-describedby={`${uid}-device-hint`} onChange={(e) => { setDeviceId(e.target.value); reset(); }}>
          <option value="">자동(설계식별자의 장비명으로 찾기)</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>{d.name} ({d.id})</option>
          ))}
        </select>
        <span className="hint" id={`${uid}-device-hint`}>CSCI별 SDD의 구성표에는 CSCI 이름이 없어서, 고르지 않으면 설계식별자(예: D-SRV-SFR-100의 SRV)와 약어가 같은 CSCI에 넣습니다.</span>
      </div>

      <fieldset className="field mb-3">
        <legend className="krds-form-label">가져올 것</legend>
        {(
          [
            ["structure", "구성(CSC/CSU)"],
            ["items", "식별자 표(요구사항·설계·시험)"],
            ["trace", "추적표(그 요구사항의 기존 연결은 파일 것으로 바뀜)"],
          ] as const
        ).map(([key, text]) => (
          <label key={key} className="row gap-2">
            <input type="checkbox" checked={parts[key]} onChange={(e) => { setParts((p) => ({ ...p, [key]: e.target.checked })); reset(); }} />
            {text}
          </label>
        ))}
      </fieldset>

      {error && <div role="alert" className="banner banner-danger mb-3">{error}</div>}

      {preview && s && (
        <div role="status" className="mb-3">
          <div className="banner banner-info mb-3">
            <span>
              미리보기입니다(아직 저장하지 않았습니다). {preview.fileName} · {preview.format} · {preview.pageCount}쪽 · 표 {preview.tables.length}개 중{" "}
              {preview.tables.filter((t) => t.kind !== "other").length}개를 읽었습니다.
              {preview.structure.deviceName && <> 구성은 <strong>{preview.structure.deviceName}</strong>{preview.structure.guessed ? "(자동으로 찾음)" : ""}에 넣습니다.</>}
            </span>
          </div>
          {preview.notes.length > 0 && (
            <div className="banner banner-warning mb-3">
              <ul>{preview.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}

          <div className="table-wrap mb-3">
            <table>
              <caption className="sr-only">가져올 항목 수</caption>
              <thead>
                <tr>
                  <th scope="col">항목</th>
                  <th scope="col">추가</th>
                  <th scope="col">덮어씀</th>
                  <th scope="col">건너뜀</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>CSC/CSU</td>
                  <td>{s.unitsNew}</td>
                  <td>{s.unitsUpdate}</td>
                  <td>{s.unitsSame} (같음)</td>
                </tr>
                {(["requirement", "design", "test"] as const).map((k) => (
                  <tr key={k}>
                    <td>{KIND_LABELS[k]} 식별자</td>
                    <td>{s.byKind[k].new}</td>
                    <td>{s.byKind[k].update}</td>
                    <td>{s.byKind[k].skip}</td>
                  </tr>
                ))}
                <tr>
                  <td>추적 연결</td>
                  <td>{s.links}</td>
                  <td colSpan={2}>{preview.replacedLinks.requirements > 0 ? `요구사항 ${preview.replacedLinks.requirements}개의 기존 연결 ${preview.replacedLinks.removed}건을 바꿈` : "-"}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <details className="mb-3">
            <summary>읽은 표 {preview.tables.length}개</summary>
            <ul className="hint">
              {preview.tables.map((t, i) => (
                <li key={i}>{TABLE_KIND_LABELS[t.kind]} · {t.heading || "(제목 없음)"} · {t.rows}행</li>
              ))}
            </ul>
          </details>

          {preview.items.length > 0 && (
            <details className="mb-3">
              <summary>식별자 {itemTotal}개{itemTotal > MAX_ROWS ? ` (앞의 ${MAX_ROWS}개만 표시)` : ""}</summary>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">종류</th>
                      <th scope="col">식별자</th>
                      <th scope="col">이름</th>
                      <th scope="col">처리</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.items.slice(0, MAX_ROWS).map((it) => (
                      <tr key={it.id}>
                        <td>{KIND_LABELS[it.kind]}</td>
                        <td>{it.id}</td>
                        <td>{it.name ?? "-"}</td>
                        <td>{ACTION_LABELS[it.action]}{it.reason ? ` (${it.reason})` : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}

      <div className="row gap-3">
        <button type="button" className="btn btn-secondary" disabled={!file || busy} onClick={runPreview}>
          {busy && !preview ? "읽는 중…" : "미리보기"}
        </button>
        <button type="button" className="btn btn-primary" disabled={!preview || busy || changes === 0} onClick={execute}>
          {busy && preview ? "가져오는 중…" : "가져오기(덮어쓰기)"}
        </button>
        <button type="button" className="btn btn-tertiary" onClick={onClose}>
          닫기
        </button>
      </div>

      {viewing && file && <HwpPreview title={`원본 — ${file.name}`} load={async () => new Uint8Array(await file.arrayBuffer())} onClose={() => setViewing(false)} />}
    </Modal>
  );
}
