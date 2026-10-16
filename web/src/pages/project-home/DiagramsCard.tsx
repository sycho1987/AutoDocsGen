import { useEffect, useState } from "react";
import { ApiError, api, downloadFile } from "../../api/client";
import type { ProjectDiagram } from "../../api/types";
import { DiagramDownloadButtons } from "../../components/DiagramDownloadButtons";
import { EditCard, OpenLink } from "../../components/EditCard";

const STATUS: Record<ProjectDiagram["status"], { label: string; badge: string }> = {
  AUTO: { label: "자동 생성", badge: "badge-info" },
  AI_UNREVIEWED: { label: "AI 초안 · 확인 필요", badge: "badge-warning" },
  SAMPLE: { label: "양식 예시", badge: "badge-neutral" },
  EDITED: { label: "작성함", badge: "badge-success" },
};

const docLabel = (d: Pick<ProjectDiagram, "documentTypeCode" | "deviceName">) => (d.deviceName ? `${d.documentTypeCode} (${d.deviceName})` : d.documentTypeCode);

// 프로젝트 홈 "도식" 카드: 모든 문서의 도식을 한곳에서 보고 이미지(SVG·PNG)로 내려받는다(최신 저장본 기준).
// 문서를 편집하지 않고 구성(CSCI/CSC/CSU) 관리 + 도식 작성 용도로만 쓰는 경우의 출구다. 읽기 권한만 있어도 쓸 수 있다.
export function DiagramsCard({
  projectId,
  refreshKey,
  onCount,
}: {
  projectId: string;
  /** 바뀌면 목록을 다시 읽는다(산출물 선택·구성이 바뀌어 홈을 다시 읽었을 때). */
  refreshKey?: unknown;
  onCount?: (n: number) => void;
}) {
  const [diagrams, setDiagrams] = useState<ProjectDiagram[] | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [includeSamples, setIncludeSamples] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  useEffect(() => {
    if (refreshKey === null) return; // 홈이 아직 문서 목록을 읽기 전(곧 다시 바뀐다)
    api
      .get<ProjectDiagram[]>(`/projects/${projectId}/diagrams`)
      .then((list) => {
        setDiagrams(list);
        onCount?.(list.filter((d) => d.status !== "SAMPLE").length);
      })
      .catch(() => setDiagrams([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, refreshKey]);

  const documents = [...new Map((diagrams ?? []).map((d) => [d.documentId, docLabel(d)])).entries()];
  const shown = (diagrams ?? []).filter((d) => (!documentId || d.documentId === documentId) && (includeSamples || d.status !== "SAMPLE"));
  const sampleCount = (diagrams ?? []).filter((d) => d.status === "SAMPLE" && (!documentId || d.documentId === documentId)).length;

  async function downloadZip() {
    setZipping(true);
    setMessage({ kind: "info", text: `도식 ${shown.length}개를 SVG·PNG로 만드는 중입니다. 도식이 많으면 1분 넘게 걸릴 수 있습니다.` });
    try {
      const q = new URLSearchParams();
      if (documentId) q.set("documentId", documentId);
      if (includeSamples) q.set("includeSamples", "1");
      const qs = q.toString();
      await downloadFile(`/projects/${projectId}/diagrams/export${qs ? `?${qs}` : ""}`);
      setMessage(null);
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof ApiError ? err.detail ?? err.message : "내려받지 못했습니다." });
    } finally {
      setZipping(false);
    }
  }

  return (
    <EditCard
      anchorId="card-diagrams"
      title="도식"
      hint="모든 문서의 도식(직접 그린 것·AI 초안·구성에서 자동 생성한 것)을 이미지로 내려받습니다. 각 도식의 최신 저장본 기준이며, PNG는 한글 본문 폭(155mm)에 맞춘 300dpi입니다."
      editing={false}
    >
      {diagrams === null ? (
        <p>불러오는 중...</p>
      ) : diagrams.length === 0 ? (
        <div className="empty-state">아직 그린 도식이 없습니다. 문서 편집기에서 도식을 추가하거나, CSCI/CSC/CSU를 등록하면 구성도가 자동으로 만들어집니다.</div>
      ) : (
        <>
          <div className="row gap-3 items-end mb-3">
            <div className="field">
              <label htmlFor="diagram-doc-filter">문서</label>
              <select id="diagram-doc-filter" className="select" value={documentId} onChange={(e) => setDocumentId(e.target.value)}>
                <option value="">전체 문서</option>
                {documents.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-primary ml-auto" disabled={zipping || shown.length === 0} onClick={downloadZip}>
              {zipping ? "만드는 중…" : `${shown.length}개 한 번에 내려받기(zip)`}
            </button>
          </div>
          <label className="row gap-1 mb-3">
            <input type="checkbox" checked={includeSamples} onChange={(e) => setIncludeSamples(e.target.checked)} /> 양식 예시 그대로인 도식도 포함({sampleCount}개)
          </label>
          {message && (
            <div role={message.kind === "error" ? "alert" : "status"} className={`banner ${message.kind === "error" ? "banner-danger" : "banner-info"} mb-3`}>
              {message.text}
            </div>
          )}
          {shown.length === 0 ? (
            <div className="empty-state">조건에 맞는 도식이 없습니다.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">문서</th>
                    <th scope="col">장절</th>
                    <th scope="col">캡션</th>
                    <th scope="col">상태</th>
                    <th scope="col">내려받기</th>
                    <th scope="col"></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((d) => {
                    const name = `${docLabel(d)} ${d.chapterNo} ${d.caption || d.sectionTitle}`;
                    return (
                      <tr key={d.blockId}>
                        <td>{docLabel(d)}</td>
                        <td>
                          {d.chapterNo} {d.sectionTitle}
                        </td>
                        <td>{d.caption || <span className="hint">(캡션 없음)</span>}</td>
                        <td>
                          <span className={`badge ${STATUS[d.status].badge}`}>{STATUS[d.status].label}</span>
                        </td>
                        <td>
                          <DiagramDownloadButtons blockId={d.blockId} name={name} compact />
                        </td>
                        <td>
                          <OpenLink to={`/projects/${projectId}/documents/${d.documentId}?section=${d.sectionId}`}>편집기에서 보기</OpenLink>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </EditCard>
  );
}
