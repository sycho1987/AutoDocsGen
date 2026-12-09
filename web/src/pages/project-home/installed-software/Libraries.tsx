import { useEffect, useId, useState } from "react";
import { api } from "../../../api/client";
import type { Device } from "../../../api/types";
import { Modal } from "../../../components/Modal";

type LibraryType = "COMMERCIAL" | "OPEN_SOURCE" | "REUSE_SPEC" | "REUSE_ASSET" | "GOVERNMENT_FURNISHED" | "OTHER";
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

const LIBRARY_TYPE_LABEL: Record<LibraryType, string> = { COMMERCIAL: "상용", OPEN_SOURCE: "공개", REUSE_SPEC: "기규격(재사용)", REUSE_ASSET: "기규격(재활용)", GOVERNMENT_FURNISHED: "관급", OTHER: "기타" };
const SW_KIND_LABEL: Record<string, string> = { OS: "운영체제", MIDDLEWARE: "미들웨어", DBMS: "DBMS", LIBRARY: "라이브러리", APPLICATION: "응용SW", OTHER: "기타" };

/** 외부 라이브러리: 직접 개발하지 않은 SW. 하나를 여러 디바이스에 적용한다(SPS 2장, 별첨1-17). */
export function Libraries({ projectId, devices, canEdit, onError }: { projectId: string; devices: Device[]; canEdit: boolean; onError: (err: unknown) => void }) {
  const [libs, setLibs] = useState<Library[] | null>(null);
  const [editingLib, setEditingLib] = useState<Library | "new" | null>(null);
  const loadLibs = () => api.get<Library[]>(`/projects/${projectId}/external-libraries`).then(setLibs).catch(onError);
  useEffect(() => {
    loadLibs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  return (
    <>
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

