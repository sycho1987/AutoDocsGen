import { useState } from "react";
import { api } from "../../api/client";
import type { DesignItem, RequirementItem, TestCase } from "../../api/traceability-types";
import type { Device, SoftwareUnit } from "../../api/types";
import { RegisteredList } from "./RegisteredList";

const REQUIREMENT_CATEGORIES = ["SFR", "IEIR", "IDR", "SSR", "ECRR", "SQR", "ETR"];
const DESIGN_TYPES = ["STRUCTURE", "INTERFACE", "DATABASE"];
const TEST_STATUSES = ["NOT_STARTED", "PASS", "FAIL", "BLOCKED"];

/** 폼 공통 props — run은 요청 후 목록/매트릭스를 다시 불러오는 실행기(TraceabilityPage). */
interface FormProps {
  projectId: string;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}

export function RequirementForm({ projectId, busy, run, items }: FormProps & { items: RequirementItem[] }) {
  const [id, setId] = useState("");
  const [category, setCategory] = useState(REQUIREMENT_CATEGORIES[0]);
  const [parentId, setParentId] = useState("");

  return (
    <div className="stack">
      <h3 className="hint">요구사항</h3>
      <div className="row gap-1">
        <input className="input flex-1" aria-label="R-AAA-SFR-001" placeholder="R-AAA-SFR-001" value={id} onChange={(e) => setId(e.target.value)} />
        <select className="select" aria-label="요구사항 분류" value={category} onChange={(e) => setCategory(e.target.value)}>
          {REQUIREMENT_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <input
        className="input"
        aria-label="상위(체계) 요구사항 ID (선택)" placeholder="상위(체계) 요구사항 ID (선택)"
        value={parentId}
        onChange={(e) => setParentId(e.target.value)}
      />
      <button
        className="btn btn-secondary"
        disabled={busy || !id}
        onClick={() =>
          run(async () => {
            await api.post(`/projects/${projectId}/requirements`, {
              id,
              category,
              parentRequirementId: parentId || undefined,
            });
            setId("");
            setParentId("");
          })
        }
      >
        + 요구사항 추가
      </button>
      <RegisteredList items={items.map((r) => `${r.id} (${r.category})`)} empty="등록된 요구사항이 없습니다." />
    </div>
  );
}

export function DesignForm({ projectId, busy, run, items }: FormProps & { items: DesignItem[] }) {
  const [id, setId] = useState("");
  const [type, setType] = useState(DESIGN_TYPES[0]);

  return (
    <div className="stack">
      <h3 className="hint">설계 식별자</h3>
      <div className="row gap-1">
        <input className="input flex-1" aria-label="D-AAA-001" placeholder="D-AAA-001" value={id} onChange={(e) => setId(e.target.value)} />
        <select className="select" aria-label="설계 유형" value={type} onChange={(e) => setType(e.target.value)}>
          {DESIGN_TYPES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <button
        className="btn btn-secondary"
        disabled={busy || !id}
        onClick={() =>
          run(async () => {
            await api.post(`/projects/${projectId}/design-items`, { id, type });
            setId("");
          })
        }
      >
        + 설계 식별자 추가
      </button>
      <RegisteredList items={items.map((d) => `${d.id} (${d.type})`)} empty="등록된 설계 식별자가 없습니다." />
    </div>
  );
}

export function TestForm({ projectId, busy, run, items }: FormProps & { items: TestCase[] }) {
  const [id, setId] = useState("");
  const [status, setStatus] = useState(TEST_STATUSES[0]);

  return (
    <div className="stack">
      <h3 className="hint">시험 식별자</h3>
      <div className="row gap-1">
        <input className="input flex-1" aria-label="T-AAA-001" placeholder="T-AAA-001" value={id} onChange={(e) => setId(e.target.value)} />
        <select className="select" aria-label="시험 상태" value={status} onChange={(e) => setStatus(e.target.value)}>
          {TEST_STATUSES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <button
        className="btn btn-secondary"
        disabled={busy || !id}
        onClick={() =>
          run(async () => {
            await api.post(`/projects/${projectId}/test-cases`, { id, status });
            setId("");
          })
        }
      >
        + 시험 식별자 추가
      </button>
      <RegisteredList items={items.map((t) => `${t.id} (${t.status})`)} empty="등록된 시험 식별자가 없습니다." />
    </div>
  );
}

export function LinkForm({
  projectId,
  busy,
  run,
  requirements,
  designItems,
  testCases,
  devices,
}: FormProps & { requirements: RequirementItem[]; designItems: DesignItem[]; testCases: TestCase[]; devices: Device[] }) {
  const [reqId, setReqId] = useState("");
  const [designId, setDesignId] = useState("");
  const [testId, setTestId] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [units, setUnits] = useState<SoftwareUnit[]>([]);

  // CSCI를 고르면 그 CSCI의 CSC/CSU 목록을 불러온다. 선택을 해제하면 목록과 선택값을 비운다(이벤트 핸들러에서 처리).
  function selectDevice(next: string) {
    setDeviceId(next);
    setUnitId("");
    if (!next) {
      setUnits([]);
      return;
    }
    api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${next}/units`).then(setUnits);
  }

  return (
    <div className="stack">
      <h3 className="hint">추적 연결</h3>
      <span className="hint">등록된 식별자 중에서만 선택할 수 있습니다. 설계·시험은 선택하지 않으면 "-"로 표시됩니다.</span>
      <select className="select" aria-label="연결할 요구사항" value={reqId} onChange={(e) => setReqId(e.target.value)}>
        <option value="">요구사항 선택 (필수)</option>
        {requirements.map((r) => (
          <option key={r.id} value={r.id}>
            {r.id} ({r.category})
          </option>
        ))}
      </select>
      <select className="select" aria-label="연결할 설계 식별자" value={designId} onChange={(e) => setDesignId(e.target.value)}>
        <option value="">설계 식별자 선택 (선택)</option>
        {designItems.map((d) => (
          <option key={d.id} value={d.id}>
            {d.id} ({d.type})
          </option>
        ))}
      </select>
      <select className="select" aria-label="연결할 시험 식별자" value={testId} onChange={(e) => setTestId(e.target.value)}>
        <option value="">시험 식별자 선택 (선택)</option>
        {testCases.map((t) => (
          <option key={t.id} value={t.id}>
            {t.id} ({t.status})
          </option>
        ))}
      </select>
      <select className="select" aria-label="연결할 CSCI/장비" value={deviceId} onChange={(e) => selectDevice(e.target.value)}>
        <option value="">CSCI(장비) 선택 (선택)</option>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.id} · {d.name}
          </option>
        ))}
      </select>
      {units.length > 0 && (
        <select className="select" aria-label="연결할 CSC/CSU" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
          <option value="">CSC/CSU 선택 (선택)</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.level} · {u.name}
            </option>
          ))}
        </select>
      )}
      <button
        className="btn btn-primary"
        disabled={busy || !reqId}
        onClick={() =>
          run(async () => {
            await api.post("/traceability-links", {
              requirementId: reqId,
              designId: designId || undefined,
              testId: testId || undefined,
              deviceId: deviceId || undefined,
              softwareUnitId: unitId || undefined,
            });
            setReqId("");
            setDesignId("");
            setTestId("");
            setUnitId("");
          })
        }
      >
        연결 추가
      </button>
    </div>
  );
}
