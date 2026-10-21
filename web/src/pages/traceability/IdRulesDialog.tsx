import { useEffect, useState } from "react";
import { api, ApiError } from "../../api/client";

import { deviceCode } from "../../lib/identifiers";
import { type Common, Dialog } from "./dialogParts";

// 식별자 부여 규칙(접두어·구분 기호), CSCI 약어, 규칙 점검, 일괄 재부여. 규칙은 SRS·SDD·STD의 "식별자 형식" 표에 자동으로 반영된다.
interface RulesPayload {
  rules: { prefixes: { requirement: string; design: string; test: string }; separator: "-" | "_" };
  systemToken: string;
  devices: { deviceId: string; name: string; idCode: string | null; effectiveCode: string }[];
}
interface CheckPayload {
  total: number;
  violations: { kind: string; id: string; reason: string }[];
  duplicateDeviceCodes: { code: string; devices: string[] }[];
}
interface Change {
  kind: string;
  kindLabel: string;
  oldId: string;
  newId: string;
  label?: string;
}

export function IdRulesDialog({ projectId, busy, run, onClose, onChanged }: Common & { onChanged: () => void }) {
  const [data, setData] = useState<RulesPayload | null>(null);
  const [prefixes, setPrefixes] = useState({ requirement: "R", design: "D", test: "T" });
  const [separator, setSeparator] = useState<"-" | "_">("-");
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [check, setCheck] = useState<CheckPayload | null>(null);
  const [plan, setPlan] = useState<Change[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const d = await api.get<RulesPayload>(`/projects/${projectId}/id-rules`);
    setData(d);
    setPrefixes(d.rules.prefixes);
    setSeparator(d.rules.separator);
    setCodes(Object.fromEntries(d.devices.map((x) => [x.deviceId, x.idCode ?? ""])));
    setCheck(await api.get<CheckPayload>(`/projects/${projectId}/identifiers/check`));
  }
  useEffect(() => {
    load().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const guard = (fn: () => Promise<void>) =>
    run(async () => {
      try {
        setMessage(null);
        await fn();
      } catch (err) {
        setMessage(err instanceof ApiError ? err.detail ?? err.message : "요청에 실패했습니다.");
      }
    });

  const sample = data ? `${prefixes.requirement}${separator}${data.devices[0]?.effectiveCode ?? data.systemToken}${separator}SFR${separator}101` : "";

  return (
    <Dialog title="식별자 규칙 · 점검 · 일괄 재부여" onClose={onClose}>
      <p className="hint">
        식별자 = <strong>{`종류 접두어${separator}장비명(CSCI 약어)${separator}기능구분${separator}일련번호 3자리`}</strong>. 일련번호는 CSCI별로 세고, 백자리는 CSC 순번(CSCI 직속·체계 수준은 0), 십·일자리는 그 안의 일련입니다(예: {sample}).
        기능구분 7종(SFR·IEIR·IDR·SSR·ECRR·SQR·ETR)은 SRS·SDD·STD가 공통으로 씁니다. 규칙을 저장하면 세 문서의 식별자 형식 표가 함께 바뀝니다.
      </p>
      {message && <div role="alert" className="banner banner-danger">{message}</div>}

      <h3>규칙</h3>
      <div className="row items-end">
        {(["requirement", "design", "test"] as const).map((k) => (
          <div className="field" key={k}>
            <label htmlFor={`prefix-${k}`}>{k === "requirement" ? "요구사항" : k === "design" ? "설계" : "시험"} 접두어</label>
            <input id={`prefix-${k}`} className="input" maxLength={4} value={prefixes[k]} onChange={(e) => setPrefixes({ ...prefixes, [k]: e.target.value.toUpperCase() })} />
          </div>
        ))}
        <div className="field">
          <label htmlFor="id-separator">구분 기호</label>
          <select id="id-separator" className="select" value={separator} onChange={(e) => setSeparator(e.target.value as "-" | "_")}>
            <option value="-">- (하이픈)</option>
            <option value="_">_ (밑줄)</option>
          </select>
        </div>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            guard(async () => {
              await api.put(`/projects/${projectId}/id-rules`, { prefixes, separator });
              await load();
              onChanged();
              setMessage("규칙을 저장했습니다. 이미 부여한 식별자는 [일괄 재부여]로 규칙에 맞출 수 있습니다.");
            })
          }
        >
          규칙 저장
        </button>
      </div>

      <h3>CSCI 약어(식별자의 장비명)</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">CSCI</th>
              <th scope="col">지정한 약어</th>
              <th scope="col">쓰는 약어</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>체계 수준(CSCI 미지정)</td>
              <td colSpan={2}>{data?.systemToken}</td>
              <td className="hint">프로젝트 장비약어에서</td>
            </tr>
            {data?.devices.map((d) => (
              <tr key={d.deviceId}>
                <td>
                  {d.deviceId} · {d.name}
                </td>
                <td>
                  <input className="input" aria-label={`${d.deviceId} 식별자 약어`} placeholder={deviceCode({ id: d.deviceId, idCode: null })} maxLength={10} value={codes[d.deviceId] ?? ""} onChange={(e) => setCodes({ ...codes, [d.deviceId]: e.target.value.toUpperCase() })} />
                </td>
                <td>{d.effectiveCode}</td>
                <td>
                  <button
                    className="btn btn-ghost"
                    disabled={busy || (codes[d.deviceId] || null) === (d.idCode ?? null)}
                    aria-label={`${d.deviceId} 약어 저장`}
                    onClick={() =>
                      guard(async () => {
                        await api.patch(`/projects/${projectId}/devices/${encodeURIComponent(d.deviceId)}`, { idCode: codes[d.deviceId] || null });
                        await load();
                        onChanged();
                      })
                    }
                  >
                    저장
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>규칙 점검</h3>
      {check && (
        <p>
          요구사항·설계·시험 {check.total}건 중 규칙에 맞지 않는 것 <strong>{check.violations.length}건</strong>
          {check.duplicateDeviceCodes.length > 0 && <> · 같은 약어를 쓰는 CSCI: {check.duplicateDeviceCodes.map((g) => `${g.code}(${g.devices.join(", ")})`).join("; ")}</>}
        </p>
      )}
      {check && check.violations.length > 0 && (
        <div className="table-wrap scroll-y-30rem">
          <table>
            <thead>
              <tr>
                <th scope="col">식별자</th>
                <th scope="col">내용</th>
              </tr>
            </thead>
            <tbody>
              {check.violations.map((v, i) => (
                <tr key={`${v.id}-${i}`}>
                  <td>{v.id}</td>
                  <td>{v.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>일괄 재부여</h3>
      <p className="hint">모든 요구사항·설계·시험 식별자를 위 규칙대로 다시 매깁니다. 추적 연결과 하위 요구사항, CSC/CSU의 설계식별자가 함께 바뀌고 설계 항목이 없는 CSC/CSU는 만들어집니다. <strong>문서 본문에 직접 적은 옛 식별자는 바뀌지 않습니다.</strong></p>
      <div className="row">
        <button className="btn btn-tertiary" disabled={busy} onClick={() => guard(async () => setPlan((await api.post<{ changes: Change[] }>(`/projects/${projectId}/identifiers/renumber`, {})).changes))}>
          미리보기
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !plan || plan.length === 0}
          onClick={() =>
            guard(async () => {
              if (!window.confirm(`식별자 ${plan!.length}건을 규칙대로 바꿉니다. 계속할까요?`)) return;
              await api.post(`/projects/${projectId}/identifiers/renumber`, { apply: true });
              setPlan(null);
              await load();
              onChanged();
              setMessage("식별자를 규칙대로 다시 부여했습니다.");
            })
          }
        >
          재부여 실행
        </button>
      </div>
      {plan && (
        <div className="table-wrap scroll-y-30rem">
          {plan.length === 0 ? (
            <div className="empty-state">바꿀 식별자가 없습니다. 모두 규칙에 맞습니다.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">종류</th>
                  <th scope="col">현재</th>
                  <th scope="col">→ 새 식별자</th>
                </tr>
              </thead>
              <tbody>
                {plan.map((c, i) => (
                  <tr key={`${c.oldId}-${i}`}>
                    <td>{c.kindLabel}{c.label ? ` · ${c.label}` : ""}</td>
                    <td>{c.oldId}</td>
                    <td>{c.newId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Dialog>
  );
}


