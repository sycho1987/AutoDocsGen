import { useId, useState } from "react";
import { api, ApiError } from "../api/client";
import type { ImportMode, ImportPolicy, ImportPreview, ImportReport } from "../api/types";
import { FileUploadButton } from "./FileUploadButton";
import { Modal } from "./Modal";

// 이전 파일(zip)을 새 프로젝트로 가져오거나 같은 프로젝트에서 나온 사본에 합친다.
// 먼저 [미리보기]로 무엇이 추가·변경되는지(저장하지 않음)를 확인한 뒤 [가져오기]/[합치기]를 누른다.
const TABLE_LABELS: Record<string, string> = {
  projects: "프로젝트 정보", devices: "CSCI/장비", software_units: "CSC/CSU", external_libraries: "외부 라이브러리", artifact_files: "산출 파일",
  classification_identifiers: "분류식별자", software_catalog_items: "SW 목록 항목", project_documents: "문서", document_sections: "절",
  section_tailoring_records: "절 테일러링 기록", content_blocks: "블록", content_block_revisions: "블록 리비전", section_block_bindings: "절-블록 연결",
  document_versions: "문서 버전", document_version_signers: "서명자", document_version_snapshots: "버전 스냅샷", baselines: "기준선",
  baseline_document_versions: "기준선-버전", configuration_change_requests: "변경요청", change_detail_items: "변경 내역", change_impact_analyses: "영향 분석",
  control_board_decisions: "통제위원회 결정", committee_opinions: "위원 의견", requirement_items: "요구사항", design_items: "설계 항목",
  test_cases: "시험 항목", traceability_links: "추적 연결", project_schedule_items: "일정", review_workflow_states: "검토 이력", project_members: "참여자", audit_logs: "감사 기록",
};
const tableLabel = (t: string) => TABLE_LABELS[t] ?? t;

// 서버가 알려 주는 다른 열 이름(DB 열)을 사람이 읽는 이름으로
const FIELD_LABELS: Record<string, string> = {
  name: "이름", model_no: "모델번호", manual_version: "매뉴얼 버전", managing_org: "작성관리기관", device_abbr: "장비약어", system_version: "체계 버전",
  status: "상태", title: "제목", title_override: "제목(바꾼 것)", order_index: "순서", tailoring_note: "테일러링 사유", tailoring_substitute: "대체 문서",
  description: "설명", category: "분류", type: "종류", kind: "구분", group_name: "그룹", start_date: "시작일", end_date: "종료일", sort_order: "순서",
  priority: "우선순위", control_class: "통제 등급", purpose: "목적", reason: "사유", request_date: "요청일", approved_date: "승인일", design_identifier: "설계 식별자",
  drawing_no: "도면번호", part_no: "부품번호", version: "버전", filename: "파일명", checksum: "체크섬", loc: "코드 줄 수", notes: "비고", library_type: "라이브러리 종류",
  approving_body: "승인 기관", baseline_type: "기준선 종류", parent_device_id: "상위 장비", parent_unit_id: "상위 구성요소", parent_requirement_id: "상위 요구사항",
  design_id: "설계 연결", test_id: "시험 연결", content: "내용", 내용: "내용",
};
const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f;

const POLICIES: { value: ImportPolicy; label: string; hint: string }[] = [
  { value: "newer", label: "수정 시각이 최신인 쪽 (권장)", hint: "같은 항목을 양쪽에서 고쳤으면 나중에 고친 쪽을 씁니다. 수정 시각이 없는 항목은 가져온 값을 씁니다." },
  { value: "local", label: "이 서버의 내용 유지", hint: "다른 값이 있으면 이 서버의 값을 그대로 둡니다. 이 서버에 없는 것만 추가합니다." },
  { value: "incoming", label: "가져온 내용 우선", hint: "다른 값이 있으면 이전 파일의 값으로 바꿉니다." },
];

export function ProjectImportDialog({
  mode,
  target,
  onClose,
  onDone,
}: {
  mode: ImportMode;
  /** 합치기일 때 합칠 프로젝트 */
  target?: { id: string; name: string };
  onClose: () => void;
  onDone: (report: ImportReport) => void;
}) {
  const uid = useId();
  const [file, setFile] = useState<File | null>(null);
  const [policy, setPolicy] = useState<ImportPolicy>("newer");
  const [newName, setNewName] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = (f: File) => {
    const fd = new FormData();
    fd.append("package", f);
    fd.append("mode", mode);
    fd.append("policy", policy);
    if (mode === "merge" && target) fd.append("targetProjectId", target.id);
    if (mode === "new" && newName.trim()) fd.append("newName", newName.trim());
    return fd;
  };
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.detail ?? err.message : "요청에 실패했습니다.");

  async function runPreview() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.postForm<ImportPreview>("/project-imports/preview", form(file)));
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
      const res = await api.postForm<{ report: ImportReport }>("/project-imports", form(file));
      onDone(res.report);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }

  const report = preview?.report;
  const rows = report ? Object.entries(report.counts).filter(([, c]) => c.added || c.updated || c.skipped) : [];
  const totalChange = rows.reduce((n, [, c]) => n + c.added + c.updated, 0);
  const titleText = mode === "new" ? "이전 파일 가져오기(새 프로젝트)" : `이전 파일 합치기 — ${target?.name ?? ""}`;
  const policyHint = POLICIES.find((p) => p.value === policy)?.hint;

  return (
    <Modal title={titleText} onClose={onClose} panelStyle={{ width: "min(860px, 92vw)", maxHeight: "90vh", overflowY: "auto" }}>
      <p className="hint mb-3">
        {mode === "new"
          ? "다른 설치에서 내보낸 이전 파일(zip)로 새 프로젝트를 만듭니다. 가져온 사람이 프로젝트 소유자가 됩니다."
          : "같은 프로젝트에서 나온 사본의 이전 파일을 이 프로젝트에 합칩니다. 양쪽의 내용이 모두 남고, 같은 항목이 다르면 아래 기준으로 고릅니다. 한쪽에서 삭제한 것은 합치지 않습니다."}
      </p>

      <div className="field mb-3">
        <span className="krds-form-label" id={`${uid}-file`}>이전 파일(zip, 200MB 이하)</span>
        <FileUploadButton
          accept=".zip,application/zip"
          disabled={busy}
          label="파일 선택"
          onFile={(f) => {
            setFile(f);
            setPreview(null);
            setError(null);
          }}
        />
      </div>

      {mode === "new" && (
        <div className="field mb-3">
          <label htmlFor={`${uid}-name`}>새 프로젝트 이름(비워 두면 파일의 이름)</label>
          <input id={`${uid}-name`} className="input" value={newName} maxLength={200} onChange={(e) => { setNewName(e.target.value); setPreview(null); }} />
        </div>
      )}
      {mode === "merge" && (
        <div className="field mb-3">
          <label htmlFor={`${uid}-policy`}>같은 항목이 서로 다르면</label>
          <select id={`${uid}-policy`} className="select" value={policy} aria-describedby={`${uid}-policy-hint`} onChange={(e) => { setPolicy(e.target.value as ImportPolicy); setPreview(null); }}>
            {POLICIES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
          <span className="hint" id={`${uid}-policy-hint`}>{policyHint}</span>
        </div>
      )}

      {error && <div role="alert" className="banner banner-danger mb-3">{error}</div>}

      {report && (
        <div role="status" className="mb-3">
          <div className="banner banner-info mb-3">
            <span>
              미리보기입니다(아직 저장하지 않았습니다). 이전 파일: <strong>{report.package.projectName}</strong>
              {report.package.exportedAt && <> · 내보낸 때 {report.package.exportedAt.slice(0, 16).replace("T", " ")}</>}
              {report.package.exportedBy && <> · 내보낸 사람 {report.package.exportedBy}</>}
            </span>
          </div>

          {mode === "new" && preview.related.length > 0 && (
            <div className="banner banner-warning mb-3">
              <span>같은 프로젝트에서 나온 사본이 이 서버에 이미 있습니다: {preview.related.map((p) => p.name).join(", ")}. 새로 가져오면 별도의 사본이 하나 더 생깁니다. 이미 있는 사본에 이어서 작업한 내용을 합치려면 그 프로젝트의 홈에서 [이전 파일 합치기]를 쓰세요.</span>
            </div>
          )}

          <p className="mb-2">
            {mode === "new" ? "새로 만들어지는 항목" : `추가 또는 변경되는 항목 ${totalChange}건`}
            {report.users.matched + report.users.unmatched.length > 0 && <> · 계정 {report.users.matched}명 연결{report.users.unmatched.length > 0 ? `, ${report.users.unmatched.length}명은 이 서버에 계정이 없음` : ""}</>}
            {(report.assets.added > 0 || report.assets.existing > 0) && <> · 이미지 {report.assets.added + report.assets.existing}개</>}
          </p>
          <div className="table-wrap mb-3">
            <table>
              <caption className="sr-only">가져올 항목 수</caption>
              <thead>
                <tr>
                  <th scope="col">항목</th>
                  <th scope="col">추가</th>
                  <th scope="col">변경</th>
                  <th scope="col">같음</th>
                  <th scope="col">건너뜀</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(report.counts).filter(([, c]) => c.added || c.updated || c.unchanged || c.skipped).map(([t, c]) => (
                  <tr key={t}>
                    <td>{tableLabel(t)}</td>
                    <td>{c.added}</td>
                    <td>{c.updated}</td>
                    <td>{c.unchanged}</td>
                    <td>{c.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {report.conflicts.length > 0 && (
            <>
              <h3 className="mb-1">양쪽이 달라 하나를 고른 항목 {report.conflicts.length}건{report.truncated ? " 이상" : ""}</h3>
              <div className="table-wrap mb-3">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">종류</th>
                      <th scope="col">항목</th>
                      <th scope="col">다른 내용</th>
                      <th scope="col">선택</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.conflicts.map((c, i) => (
                      <tr key={i}>
                        <td>{tableLabel(c.table)}</td>
                        <td>{c.label}</td>
                        <td>{c.fields.map(fieldLabel).join(", ")}</td>
                        <td>{c.taken === "incoming" ? "가져온 내용" : "이 서버 내용"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {report.warnings.length > 0 && (
            <div className="banner banner-warning mb-3">
              <ul>
                {report.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="row justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>취소</button>
        <button type="button" className="btn btn-tertiary" disabled={busy || !file} onClick={runPreview}>
          {busy && !preview ? "확인하는 중…" : "미리보기"}
        </button>
        <button type="button" className="btn btn-primary" disabled={busy || !file || !preview} onClick={execute}>
          {mode === "new" ? "가져오기" : "합치기"}
        </button>
      </div>
    </Modal>
  );
}
