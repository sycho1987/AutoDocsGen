import { useId, useState, type ChangeEvent } from "react";
import { api } from "../../../api/client";
import type { Device } from "../../../api/types";
import { useUnsavedChanges } from "../../../lib/unsavedChanges";

/** 디바이스 정보: SPS 디바이스 목록의 용도·도면번호·SW탑재 부품번호(별첨1-17에도 쓰인다). 엑셀로 한 번에 올릴 수 있다. */
export function DeviceInfo({ projectId, devices, canEdit, onError, onChanged }: { projectId: string; devices: Device[]; canEdit: boolean; onError: (err: unknown) => void; onChanged: () => void }) {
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
