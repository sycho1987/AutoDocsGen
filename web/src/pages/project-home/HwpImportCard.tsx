import { useEffect, useId, useState } from "react";
import { api } from "../../api/client";
import type { Device, HwpImportPlan } from "../../api/types";
import { EditCard } from "../../components/EditCard";
import { FileUploadButton } from "../../components/FileUploadButton";
import { type HeaderMap, HwpHeadersAi } from "./HwpHeadersAi";

const STATUS_LABEL = { new: "추가", exists: "이미 있음", conflict: "다른 프로젝트가 사용 중" } as const;

// 프로젝트 홈 "구성" 탭: 기존 한글 문서(.hwp/.hwpx, 예: 이전에 쓴 SDD·SRS)의 표에서 CSC/CSU 구성과 요구사항 식별자를 읽어 온다.
// [미리보기]로 무엇이 추가되는지(저장하지 않음)를 확인한 뒤 [반영]한다. 읽기는 서버의 rhwp 도구가 한다(docs/design/rhwp.md).
export function HwpImportCard({ projectId, devices, canEdit, onImported, onError }: { projectId: string; devices: Device[]; canEdit: boolean; onImported: () => void; onError: (err: unknown) => void }) {
  const deviceLabelId = useId();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [availMsg, setAvailMsg] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [plan, setPlan] = useState<HwpImportPlan | null>(null);
  const [maps, setMaps] = useState<HeaderMap[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ available: boolean; message: string | null }>(`/projects/${projectId}/hwp-import/status`)
      .then((r) => {
        setAvailable(r.available);
        setAvailMsg(r.message);
      })
      .catch(() => setAvailable(false));
  }, [projectId]);

  function form(f: File, mappings = maps): FormData {
    const fd = new FormData();
    fd.append("file", f);
    if (deviceId) fd.append("deviceId", deviceId);
    if (mappings.length) fd.append("mappings", JSON.stringify(mappings));
    return fd;
  }

  async function preview(f: File = file!, device = deviceId, mappings = maps) {
    setBusy(true);
    setResult(null);
    try {
      const fd = form(f, mappings);
      if (device !== deviceId) fd.set("deviceId", device);
      setPlan(await api.postForm<HwpImportPlan>(`/projects/${projectId}/hwp-import/preview`, fd));
    } catch (err) {
      setPlan(null);
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!file) return;
    setBusy(true);
    try {
      const done = await api.postForm<HwpImportPlan>(`/projects/${projectId}/hwp-import`, form(file));
      setResult(`구성 ${done.added?.units ?? 0}건, 요구사항 ${done.added?.requirements ?? 0}건을 추가했습니다. 식별자 규칙과 맞는지는 요구사항 추적표의 규칙·점검에서 확인하세요.`);
      setPlan(null);
      setFile(null);
      onImported();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  // CSC/CSU는 CSCI를 골랐을 때만 반영된다(서버도 같다). 고르지 않았으면 요구사항만 센다.
  const addable = (plan?.deviceId ? plan.units.filter((u) => u.status === "new").length : 0) + (plan?.requirements.filter((r) => r.status === "new").length ?? 0);

  return (
    <EditCard
      anchorId="card-hwp-import"
      title="한글 문서에서 가져오기"
      hint="이미 작성한 한글 문서(.hwp, .hwpx)의 표에서 CSC/CSU 구성과 요구사항 식별자를 읽어 이 프로젝트에 더합니다. 읽은 내용은 미리보기로 확인한 뒤 반영하고, 이미 있는 항목은 바꾸지 않습니다."
      editing={false}
    >
      {available === false && (
        <p role="status" className="banner banner-warning mb-3">
          {availMsg ?? "한글 문서를 읽는 도구(rhwp)를 쓸 수 없습니다."}
        </p>
      )}
      <div className="row gap-3 mb-3">
        <FileUploadButton
          accept=".hwp,.hwpx"
          label="한글 파일 선택"
          disabled={!canEdit || !available || busy}
          onFile={(f) => {
            setFile(f);
            setPlan(null);
            setResult(null);
            setMaps([]);
            void preview(f, deviceId, []);
          }}
        />
        <div className="field">
          <label id={deviceLabelId} htmlFor="hwp-device">CSC/CSU를 넣을 CSCI</label>
          <select
            id="hwp-device"
            className="select"
            aria-labelledby={deviceLabelId}
            value={deviceId}
            disabled={!canEdit || busy}
            onChange={(e) => {
              setDeviceId(e.target.value);
              if (file) void preview(file, e.target.value);
            }}
          >
            <option value="">선택 안 함(요구사항만)</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.id})
              </option>
            ))}
          </select>
        </div>
      </div>
      {busy && <p role="status">한글 문서를 읽는 중…</p>}
      {result && (
        <div role="status" className="banner banner-info mb-3">
          {result}
        </div>
      )}
      {plan && (
        <div className="stack">
          <p>
            <strong>{plan.format.toUpperCase()}</strong> 문서 {plan.pages ?? "?"}쪽, 표 {plan.tablesScanned}개를 읽었습니다. 구성 {plan.units.length}건, 요구사항 {plan.requirements.length}건을 찾았습니다.
          </p>
          {plan.warnings.length > 0 && (
            <ul className="banner banner-warning">
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {file && canEdit && (
            <HwpHeadersAi
              key={`${file.name}-${file.lastModified}`}
              projectId={projectId}
              file={file}
              chosen={maps}
              busy={busy}
              onChange={(next) => {
                if (next.length || maps.length) void preview(file, deviceId, next);
                setMaps(next);
              }}
            />
          )}
          {plan.units.length > 0 && (
            <div className="table-wrap">
              <table>
                <caption className="sr-only">읽은 CSC/CSU 구성</caption>
                <thead>
                  <tr>
                    <th scope="col">구분</th>
                    <th scope="col">명칭</th>
                    <th scope="col">문서의 설계식별자</th>
                    <th scope="col">반영</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.units.map((u, i) => (
                    <tr key={`${u.level}-${u.name}-${i}`}>
                      <td>{u.level}</td>
                      <td>{u.level === "CSU" ? `└ ${u.name}` : u.name}</td>
                      <td>{u.designId ?? "-"}</td>
                      <td>{plan.deviceId ? STATUS_LABEL[u.status] : "CSCI 선택 필요"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {plan.requirements.length > 0 && (
            <div className="table-wrap">
              <table>
                <caption className="sr-only">읽은 요구사항</caption>
                <thead>
                  <tr>
                    <th scope="col">식별자</th>
                    <th scope="col">종류</th>
                    <th scope="col">요구사항</th>
                    <th scope="col">반영</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.requirements.map((r) => (
                    <tr key={r.id}>
                      <td>{r.id}</td>
                      <td>{r.category}</td>
                      <td>{r.name || "-"}</td>
                      <td>{STATUS_LABEL[r.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy || !canEdit || addable === 0} onClick={apply}>
              반영({addable}건 추가)
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => { setPlan(null); setFile(null); }}>
              취소
            </button>
          </div>
        </div>
      )}
    </EditCard>
  );
}
