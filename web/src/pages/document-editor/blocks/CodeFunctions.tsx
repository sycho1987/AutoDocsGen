import { useState } from "react";
import { api, ApiError } from "../../../api/client";
import { AiFeature, AiProgress } from "../../../components/AiFeature";
import { FileUploadButton } from "../../../components/FileUploadButton";
import { useAiRequest } from "../../../lib/useAi";

// SDD 함수설명 표를 소스 코드에서 채운다. 구분·형식·이름은 서버가 코드에서 뽑고(AI 없이), 설명은 코드의 주석을 쓰거나 AI가 초안을 쓴다(선택 기능).
// 표에 넣어도 "표 내용 저장"을 눌러야 남는다. 올린 코드는 서버에 저장하지 않는다.
interface CodeItem {
  kind: "변수" | "함수";
  type: string;
  name: string;
  comment: string;
  code: string;
  file: string;
}
type Row = CodeItem & { picked: boolean; text: string; byAi: boolean };
const EXTENSIONS = ".c,.h,.cpp,.cc,.cxx,.hpp,.hh,.hxx,.cs,.java,.py";
const BATCH = 5;

export function CodeFunctions({ projectId, onInsert }: { projectId: string; /** [구분, 형식, 이름, 기능] 행들 */ onInsert: (rows: string[][]) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(0);
  const ai = useAiRequest<{ model: string; descriptions: string[] }>();
  const picked = rows.filter((r) => r.picked);
  const empty = picked.filter((r) => !r.text.trim());

  async function read(files: File[]) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f));
      const r = await api.postForm<{ items: CodeItem[]; truncated: boolean; files: number; skipped: string[] }>(`/projects/${projectId}/code-functions`, form);
      setRows(r.items.map((i) => ({ ...i, picked: i.kind === "함수", text: i.comment, byAi: false })));
      setNote(
        `${r.files}개 파일에서 함수 ${r.items.filter((i) => i.kind === "함수").length}개, 변수 ${r.items.filter((i) => i.kind === "변수").length}개를 찾았습니다.` +
          (r.truncated ? " 너무 많아 일부만 보입니다. 파일을 나누어 고르세요." : "") +
          (r.skipped.length ? ` 읽지 않은 파일: ${r.skipped.join(", ")}` : "")
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "소스 코드를 읽지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function describe() {
    for (let i = 0; i < empty.length; i += BATCH) {
      const part = empty.slice(i, i + BATCH);
      setLeft(empty.length - i);
      const r = await ai.request(`/projects/${projectId}/ai-describe-code`, { items: part.map(({ kind, type, name, comment, code }) => ({ kind, type, name, comment, code })) });
      if (!r) break;
      // 기다리는 동안 사람이 적은 설명은 덮지 않는다.
      setRows((prev) => prev.map((x) => {
        const n = part.findIndex((p) => p.name === x.name && p.file === x.file && p.code === x.code);
        return n >= 0 && !x.text.trim() && r.descriptions[n] ? { ...x, text: r.descriptions[n], byAi: true } : x;
      }));
    }
    setLeft(0);
  }
  const change = (at: number, patch: Partial<Row>) => setRows((prev) => prev.map((r, i) => (i === at ? { ...r, ...patch } : r)));

  return (
    <section className="stack sunken p-2" aria-label="소스 코드에서 채우기">
      <strong>소스 코드에서 채우기</strong>
      <span className="hint">C/C++, C#, Java, Python 파일에서 함수와 변수를 찾아 표에 넣습니다. 올린 코드는 서버에 저장하지 않습니다.</span>
      <FileUploadButton accept={EXTENSIONS} label="소스 파일 선택" disabled={busy || ai.running} onFiles={(f) => void read(f)} />
      {busy && <p role="status">코드를 읽는 중…</p>}
      {error && <div role="alert" className="banner banner-danger">{error}</div>}
      {note && <p role="status">{note}</p>}
      {rows.length > 0 && (
        <>
          <div className="table-wrap scroll-y-30rem">
            <table>
              <caption className="sr-only">찾은 함수와 변수</caption>
              <thead>
                <tr>
                  <th scope="col">넣기</th>
                  <th scope="col">구분</th>
                  <th scope="col">형식</th>
                  <th scope="col">이름</th>
                  <th scope="col">기능</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <input type="checkbox" aria-label={`${r.name} 넣기`} checked={r.picked} onChange={(e) => change(i, { picked: e.target.checked })} />
                    </td>
                    <td className="nowrap">{r.kind}</td>
                    <td>{r.type}</td>
                    <td title={r.file}>{r.name}</td>
                    <td>
                      <input className="input" aria-label={`${r.name} 기능`} value={r.text} onChange={(e) => change(i, { text: e.target.value, byAi: false })} />
                      {r.byAi && <span className="badge badge-warning">AI 초안</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AiFeature feature="function-desc" label="AI 함수·변수 설명" sends="고른 함수·변수의 코드 앞부분과 주석">
            <div className="row">
              <button type="button" className="btn btn-tertiary" disabled={ai.running || empty.length === 0} onClick={() => void describe()}>
                빈 설명 {empty.length}개 쓰기
              </button>
              {left > 0 && <span className="hint" role="status">{left}개 남음</span>}
            </div>
            <AiProgress {...ai} />
          </AiFeature>
          <div className="row">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={picked.length === 0 || ai.running}
              onClick={() => {
                onInsert(picked.map((r) => [r.kind, r.type, r.name, r.text.trim()]));
                setRows([]);
                setNote(`${picked.length}개를 표에 넣었습니다. 확인한 뒤 "표 내용 저장"을 누르세요.`);
              }}
            >
              고른 {picked.length}개를 표에 넣기
            </button>
            <button
              type="button"
              className="btn btn-text"
              onClick={() => {
                setRows([]);
                setNote(null);
              }}
            >
              버리기
            </button>
          </div>
        </>
      )}
    </section>
  );
}
