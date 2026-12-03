import { useEffect, useId, useState, type ChangeEvent } from "react";
import { api, downloadFile } from "../../api/client";
import type { Device } from "../../api/types";
import { Modal } from "../../components/Modal";
import { useUnsavedChanges } from "../../lib/unsavedChanges";

// 구성·요구사항 탭 "탑재 SW 목록": 디바이스 정보(SPS 디바이스 목록), 외부 라이브러리(여러 디바이스에 적용), 디바이스별 산출 파일 목록,
// 별첨1-17 체계 탑재 SW 목록 엑셀. 여기서 고치면 SPS 2·2.1~2.3장과 SCS 4장 표가 자동으로 맞춰진다(서버 services/installedSoftware.ts).

type LibraryType = "COMMERCIAL" | "OPEN_SOURCE" | "REUSE_SPEC" | "REUSE_ASSET" | "GOVERNMENT_FURNISHED" | "OTHER";
type FileKind = "EXECUTABLE" | "PROJECT" | "SOURCE" | "OTHER";
interface Library {
  id: string;
  code: string | null;
  name: string;
  version: string | null;
  libraryType: LibraryType;
  manufacturer: string | null;
  origin: "DOMESTIC" | "FOREIGN" | null;
  swKind: string | null;
  language: string | null;
  loc: number | null;
  supplier: string | null;
  supplyForm: string | null;
  license: string | null;
  notes: string | null;
  deviceIds: string[];
}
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

const LIBRARY_TYPE_LABEL: Record<LibraryType, string> = { COMMERCIAL: "상용", OPEN_SOURCE: "공개", REUSE_SPEC: "기규격(재사용)", REUSE_ASSET: "기규격(재활용)", GOVERNMENT_FURNISHED: "관급", OTHER: "기타" };
const SW_KIND_LABEL: Record<string, string> = { OS: "운영체제", MIDDLEWARE: "미들웨어", DBMS: "DBMS", LIBRARY: "라이브러리", APPLICATION: "응용SW", OTHER: "기타" };
const FILE_KIND_LABEL: Record<FileKind, string> = { EXECUTABLE: "실행 파일(SPS 2.1)", PROJECT: "프로젝트 파일(SPS 2.2)", SOURCE: "원본(소스) 파일(SPS 2.2)", OTHER: "기타 파일(SPS 2.3)" };
// 화면 표에 보일 칸(엑셀·SPS 표는 종류별 양식 열 전부)
const FILE_FIELDS: [keyof FileRow, string][] = [["seq", "순번"], ["filename", "파일명"], ["version", "버전"], ["sizeBytes", "크기(Byte)"], ["checksum", "첵섬"], ["fileDate", "수정·생성일"], ["loc", "라인수"], ["swPartNo", "SW부품번호"], ["description", "기능 설명"], ["swCategory", "SW 구분"], ["notes", "비고"]];

export function InstalledSoftwareCard({ projectId, devices, canEdit, onError, onDevicesChanged }: {
  projectId: string;
  devices: Device[];
  canEdit: boolean;
  onError: (err: unknown) => void;
  /** 디바이스 정보(도면번호·부품번호·용도)를 바꾼 뒤 장비 목록을 다시 읽는다 */
  onDevicesChanged: () => void;
}) {
  const uid = useId();
  const [libs, setLibs] = useState<Library[] | null>(null);
  const [editingLib, setEditingLib] = useState<Library | "new" | null>(null);
  const loadLibs = () => api.get<Library[]>(`/projects/${projectId}/external-libraries`).then(setLibs).catch(onError);
  useEffect(() => {
    loadLibs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  return (
    <section className="card mb-0" aria-labelledby={`${uid}-title`}>
      <div className="row items-center justify-between">
        <h2 id={`${uid}-title`} className="mb-0">
          탑재 SW 목록
        </h2>
        <button type="button" className="btn btn-secondary" onClick={() => downloadFile(`/projects/${projectId}/installed-software.xlsx`, "체계_탑재_SW_목록.xlsx").catch(onError)}>
          체계 탑재 SW 목록(별첨1-17) 엑셀
        </button>
      </div>
      <p className="hint">
        디바이스 정보·외부 라이브러리·산출 파일 목록을 적으면 SPS 2장(디바이스·외부 라이브러리 목록)·2.1~2.3(파일 목록)과 SCS 4장(장치별 탑재 SW 요약) 표가 자동으로 만들어집니다. 표를 문서에서 직접 고치면 그 표의 자동 갱신은 멈춥니다.
      </p>

      <DeviceInfo projectId={projectId} devices={devices} canEdit={canEdit} onError={onError} onChanged={onDevicesChanged} />

      <h3>외부 라이브러리</h3>
      <p className="hint">직접 개발하지 않은 SW(상용·공개·기규격 재사용/재활용·관급·기타). 하나를 여러 디바이스에 적용할 수 있습니다. 식별자를 비우면 lib-001처럼 붙습니다.</p>
      {libs && libs.length === 0 && <p className="hint">등록한 외부 라이브러리가 없습니다.</p>}
      {libs && libs.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">식별자</th>
                <th scope="col">구분</th>
                <th scope="col">소프트웨어명</th>
                <th scope="col">버전</th>
                <th scope="col">SW종류</th>
                <th scope="col">외산구분</th>
                <th scope="col">적용 디바이스</th>
                <th scope="col">고치기</th>
              </tr>
            </thead>
            <tbody>
              {libs.map((l) => (
                <tr key={l.id}>
                  <td>{l.code}</td>
                  <td>{LIBRARY_TYPE_LABEL[l.libraryType]}</td>
                  <td>{l.name}</td>
                  <td>{l.version ?? ""}</td>
                  <td>{l.swKind ? SW_KIND_LABEL[l.swKind] : ""}</td>
                  <td>{l.origin === "DOMESTIC" ? "국산" : l.origin === "FOREIGN" ? "국외" : ""}</td>
                  <td>{l.deviceIds.join(", ")}</td>
                  <td>
                    <button type="button" className="btn btn-ghost" disabled={!canEdit} aria-label={`${l.name} 고치기`} onClick={() => setEditingLib(l)}>
                      고치기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" className="btn btn-tertiary mt-2" disabled={!canEdit} onClick={() => setEditingLib("new")}>
        + 외부 라이브러리
      </button>
      {editingLib && (
        <LibraryDialog
          projectId={projectId}
          devices={devices}
          library={editingLib === "new" ? null : editingLib}
          onError={onError}
          onClose={() => setEditingLib(null)}
          onSaved={() => {
            setEditingLib(null);
            loadLibs();
          }}
        />
      )}

      <Files projectId={projectId} devices={devices} canEdit={canEdit} onError={onError} />
    </section>
  );
}

/** 디바이스 정보: SPS 디바이스 목록의 용도·도면번호·SW탑재 부품번호(별첨1-17에도 쓰인다). 엑셀로 한 번에 올릴 수 있다. */
function DeviceInfo({ projectId, devices, canEdit, onError, onChanged }: { projectId: string; devices: Device[]; canEdit: boolean; onError: (err: unknown) => void; onChanged: () => void }) {
  const uid = useId();
  const [drafts, setDrafts] = useState<Record<string, { drawingNo: string; partNo: string; purpose: string }>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const draftOf = (d: Device) => drafts[d.id] ?? { drawingNo: d.drawingNo ?? "", partNo: d.partNo ?? "", purpose: d.purpose ?? "" };
  const set = (d: Device, patch: Partial<{ drawingNo: string; partNo: string; purpose: string }>) => setDrafts((x) => ({ ...x, [d.id]: { ...draftOf(d), ...patch } }));
  const changed = devices.filter((d) => drafts[d.id] && JSON.stringify(drafts[d.id]) !== JSON.stringify({ drawingNo: d.drawingNo ?? "", partNo: d.partNo ?? "", purpose: d.purpose ?? "" }));
  useUnsavedChanges(changed.length > 0);

  async function save() {
    setBusy(true);
    setSaved(null);
    try {
      for (const d of changed) {
        const v = drafts[d.id];
        await api.patch(`/projects/${projectId}/devices/${encodeURIComponent(d.id)}`, { drawingNo: v.drawingNo || null, partNo: v.partNo || null, purpose: v.purpose || null });
      }
      setDrafts({});
      setSaved(`디바이스 ${changed.length}개의 정보를 저장했습니다.`);
      onChanged();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    try {
      const r = await api.postForm<{ importedCount: number; skippedRows: { row: number; reason: string }[] }>(`/projects/${projectId}/devices/import`, form);
      if (r.skippedRows.length) onError(new Error(`${r.importedCount}개를 반영했고 ${r.skippedRows.length}행을 건너뛰었습니다: ${r.skippedRows.slice(0, 5).map((x) => `${x.row}행 ${x.reason}`).join(", ")}`));
      onChanged();
    } catch (err) {
      onError(err);
    }
  }

  if (devices.length === 0) return <p className="hint">먼저 위의 CSCI/장비 목록에 디바이스를 등록하세요.</p>;
  return (
    <>
      <h3>디바이스 정보</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">식별자</th>
              <th scope="col">디바이스명</th>
              <th scope="col">용도</th>
              <th scope="col">도면번호</th>
              <th scope="col">SW탑재 부품번호</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => {
              const v = draftOf(d);
              return (
                <tr key={d.id}>
                  <td>{d.id}</td>
                  <td>{d.name}</td>
                  <td><input className="input" aria-label={`${d.name} 용도`} disabled={!canEdit} value={v.purpose} onChange={(e) => set(d, { purpose: e.target.value })} /></td>
                  <td><input className="input" aria-label={`${d.name} 도면번호`} disabled={!canEdit} value={v.drawingNo} onChange={(e) => set(d, { drawingNo: e.target.value })} /></td>
                  <td><input className="input" aria-label={`${d.name} SW탑재 부품번호`} disabled={!canEdit} value={v.partNo} onChange={(e) => set(d, { partNo: e.target.value })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row items-center gap-2 mt-2">
        <button type="button" className="btn btn-secondary" disabled={!canEdit || busy || changed.length === 0} onClick={save}>
          디바이스 정보 저장
        </button>
        <label htmlFor={`${uid}-devfile`} className="hint mb-0">
          엑셀로 올리기(열: 식별자·디바이스명·용도·도면번호·SW탑재 부품번호, 별첨1-15 디바이스 목록)
        </label>
        <input id={`${uid}-devfile`} type="file" accept=".xlsx" disabled={!canEdit} onChange={importFile} />
      </div>
      {saved && (
        <p role="status" className="hint">
          {saved}
        </p>
      )}
    </>
  );
}

const EMPTY_LIB = { code: "", name: "", version: "", libraryType: "COMMERCIAL" as LibraryType, manufacturer: "", origin: "", swKind: "", language: "", loc: "", supplier: "", supplyForm: "", license: "", notes: "" };

function LibraryDialog({ projectId, devices, library, onError, onClose, onSaved }: {
  projectId: string;
  devices: Device[];
  library: Library | null;
  onError: (err: unknown) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const uid = useId();
  const [f, setF] = useState(() =>
    library
      ? { ...EMPTY_LIB, ...Object.fromEntries(Object.entries(library).map(([k, v]) => [k, v == null ? "" : typeof v === "number" ? String(v) : v])), libraryType: library.libraryType }
      : EMPTY_LIB
  );
  const [deviceIds, setDeviceIds] = useState<string[]>(library?.deviceIds ?? []);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const field = (key: keyof typeof EMPTY_LIB, label: string) => (
    <div className="field flex-1">
      <label htmlFor={`${uid}-${key}`}>{label}</label>
      <input id={`${uid}-${key}`} className="input" value={String(f[key] ?? "")} onChange={(e) => set({ [key]: e.target.value } as Partial<typeof f>)} />
    </div>
  );

  async function save() {
    setBusy(true);
    const loc = String(f.loc).trim();
    const body = {
      code: String(f.code).trim() || (library ? null : undefined),
      name: String(f.name).trim(),
      version: f.version || null,
      libraryType: f.libraryType,
      manufacturer: f.manufacturer || null,
      origin: f.origin || null,
      swKind: f.swKind || null,
      language: f.language || null,
      loc: loc ? Number(loc) : null,
      supplier: f.supplier || null,
      supplyForm: f.supplyForm || null,
      license: f.license || null,
      notes: f.notes || null,
      deviceIds,
    };
    try {
      if (library) await api.patch(`/external-libraries/${library.id}`, body);
      else await api.post(`/projects/${projectId}/external-libraries`, body);
      onSaved();
    } catch (err) {
      onError(err);
      setBusy(false);
    }
  }

  async function remove() {
    if (!library || !window.confirm(`외부 라이브러리 "${library.name}"을(를) 지울까요?`)) return;
    try {
      await api.delete(`/external-libraries/${library.id}`);
      onSaved();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <Modal title={library ? "외부 라이브러리 고치기" : "외부 라이브러리 추가"} onClose={onClose} panelStyle={{ width: "min(56rem, 100%)", height: "auto", maxHeight: "90vh", overflowY: "auto" }}>
      <div className="stack">
        <div className="row">
          {field("code", "식별자(비우면 자동)")}
          {field("name", "소프트웨어명 (필수)")}
          {field("version", "버전")}
        </div>
        <div className="row">
          <div className="field flex-1">
            <label htmlFor={`${uid}-type`}>구분</label>
            <select id={`${uid}-type`} className="select" value={f.libraryType} onChange={(e) => set({ libraryType: e.target.value as LibraryType })}>
              {(Object.keys(LIBRARY_TYPE_LABEL) as LibraryType[]).map((t) => (
                <option key={t} value={t}>
                  {LIBRARY_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="field flex-1">
            <label htmlFor={`${uid}-kind`}>SW종류</label>
            <select id={`${uid}-kind`} className="select" value={String(f.swKind)} onChange={(e) => set({ swKind: e.target.value })}>
              <option value="">-</option>
              {Object.entries(SW_KIND_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div className="field flex-1">
            <label htmlFor={`${uid}-origin`}>외산구분</label>
            <select id={`${uid}-origin`} className="select" value={String(f.origin)} onChange={(e) => set({ origin: e.target.value })}>
              <option value="">-</option>
              <option value="DOMESTIC">국산(국내)</option>
              <option value="FOREIGN">국외(외산)</option>
            </select>
          </div>
        </div>
        <div className="row">
          {field("manufacturer", "SW 제조사")}
          {field("supplier", "SW 공급업체")}
          {field("supplyForm", "SW 공급형태")}
        </div>
        <div className="row">
          {field("language", "개발언어")}
          {field("loc", "개발규모(LOC)")}
          {field("license", "라이선스(공개 SW)")}
        </div>
        {field("notes", "비고")}
        <fieldset className="fieldset-plain">
          <legend className="font-heading-xs">적용 디바이스</legend>
          <div className="row gap-3">
            {devices.map((d) => (
              <label key={d.id} className="row gap-1 nowrap">
                <input type="checkbox" checked={deviceIds.includes(d.id)} onChange={(e) => setDeviceIds(e.target.checked ? [...deviceIds, d.id] : deviceIds.filter((x) => x !== d.id))} />
                {d.name}({d.id})
              </label>
            ))}
          </div>
        </fieldset>
        <div className="row justify-between">
          {library ? (
            <button type="button" className="btn btn-danger" onClick={remove}>
              삭제
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn btn-primary" disabled={busy || !String(f.name).trim() || (String(f.loc).trim() !== "" && !/^\d+$/.test(String(f.loc).trim()))} onClick={save}>
            저장
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** 디바이스·종류별 산출 파일 목록: 엑셀로 통째로 올리기·내려받기, 화면에서 한 줄씩 추가·고치기·삭제. */
function Files({ projectId, devices, canEdit, onError }: { projectId: string; devices: Device[]; canEdit: boolean; onError: (err: unknown) => void }) {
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
