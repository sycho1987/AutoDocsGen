import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, UPLOADS_BASE_URL } from "../api/client";
import type {
  ContentBlock,
  Device,
  DocumentTypeTemplate,
  Project,
  ProjectDocument,
  SoftwareUnit,
  SoftwareUnitLevel,
} from "../api/types";
import { StatusBadge } from "../components/StatusBadge";
import { FileUploadButton } from "../components/FileUploadButton";
import { HelpPopover } from "../components/HelpPopover";
import { usePageActions } from "../lib/usePageActions";
import { useProjectAccess } from "../lib/useProjectAccess";
import { ROLE_LABELS } from "../lib/roles";
import { MembersCard } from "./project-home/MembersCard";
import { AddCsciDocumentForm } from "./project-home/AddCsciDocumentForm";
import { DeviceManager } from "./project-home/DeviceManager";
import { DocSelectionPanel } from "./project-home/DocSelectionPanel";
import { GlossaryEditor } from "./project-home/GlossaryEditor";
import { ProjectEditForm, type ProjectFields } from "./project-home/ProjectEditForm";

export function ProjectHomePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { access, can } = useProjectAccess(projectId);
  const canEdit = can("EDIT");
  const navigate = useNavigate();
  const { busy, setBusy, notice, setNotice, showError, run } = usePageActions();
  const [project, setProject] = useState<Project | null>(null);
  const [documents, setDocuments] = useState<ProjectDocument[] | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [expandedDeviceId, setExpandedDeviceId] = useState<string | null>(null);
  const [unitsByDevice, setUnitsByDevice] = useState<Record<string, SoftwareUnit[]>>({});
  const [docTypes, setDocTypes] = useState<DocumentTypeTemplate[]>([]);
  const [sharedBlocks, setSharedBlocks] = useState<ContentBlock[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [editingDocSelection, setEditingDocSelection] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [cloneName, setCloneName] = useState("");

  async function reload() {
    if (!projectId) return;
    const p = await api.get<Project>(`/projects/${projectId}`);
    setProject(p);
    setDocuments(await api.get<ProjectDocument[]>(`/projects/${projectId}/documents`));
    setSharedBlocks(await api.get<ContentBlock[]>(`/projects/${projectId}/blocks`));
    setDevices(await api.get<Device[]>(`/projects/${projectId}/devices`));
    if (docTypes.length === 0) setDocTypes(await api.get<DocumentTypeTemplate[]>(`/document-types`));
  }

  const conceptDiagram = sharedBlocks?.find((b) => b.blockType === "IMAGE") ?? null;
  const glossaryBlock = sharedBlocks?.find((b) => b.blockType === "TABLE") ?? null;

  async function ensureGlossaryBlock(): Promise<string> {
    if (glossaryBlock) return glossaryBlock.id;
    const created = await api.post<ContentBlock>(`/projects/${projectId}/blocks`, { blockType: "TABLE" });
    return created.id;
  }

  function uploadConceptDiagram(file: File) {
    return run(async () => {
      let blockId = conceptDiagram?.id;
      if (!blockId) {
        const created = await api.post<ContentBlock>(`/projects/${projectId}/blocks`, { blockType: "IMAGE" });
        blockId = created.id;
      }
      const form = new FormData();
      form.append("file", file);
      await api.postForm(`/blocks/${blockId}/revisions/image`, form);
      await reload();
    });
  }

  useEffect(() => {
    reload().catch(showError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  function saveEdit(fields: ProjectFields) {
    return run(async () => {
      await api.patch(`/projects/${projectId}`, {
        name: fields.name,
        modelNo: fields.modelNo || undefined,
        managingOrg: fields.managingOrg || undefined,
        deviceAbbr: fields.deviceAbbr || undefined,
        systemVersion: fields.systemVersion || undefined,
      });
      setEditing(false);
      await reload();
    });
  }

  function addDevice(id: string, name: string, parentDeviceId?: string) {
    return run(async () => {
      await api.post(`/projects/${projectId}/devices`, { id, name, ...(parentDeviceId ? { parentDeviceId } : {}) });
      await reload();
    });
  }

  function setDeviceParent(deviceId: string, parentDeviceId: string | null) {
    return run(async () => {
      await api.patch(`/projects/${projectId}/devices/${deviceId}`, { parentDeviceId });
      await reload();
    });
  }

  function updateDevice(deviceId: string, patch: { id?: string; name?: string }) {
    return run(async () => {
      const updated = await api.patch<Device>(`/projects/${projectId}/devices/${encodeURIComponent(deviceId)}`, patch);
      if (updated.id !== deviceId) {
        // 식별자가 바뀌면 화면에 들고 있던 구성 캐시도 새 식별자 기준으로 다시 불러온다.
        setUnitsByDevice(({ [deviceId]: _old, ...rest }) => rest);
        if (expandedDeviceId === deviceId) {
          setExpandedDeviceId(updated.id);
          await loadUnits(updated.id);
        }
      }
      await reload();
    });
  }

  function updateUnit(unitId: string, patch: { name?: string; designIdentifier?: string }) {
    if (!expandedDeviceId) return;
    return run(async () => {
      await api.patch(`/units/${unitId}`, patch);
      await loadUnits(expandedDeviceId);
    });
  }

  // 딸린 데이터가 있으면 서버가 409로 영향을 알려 주므로, 그 내용을 보여 주고 확인을 받은 뒤 다시 요청한다.
  function deleteDevice(deviceId: string, name: string) {
    return run(async () => {
      const path = `/projects/${projectId}/devices/${encodeURIComponent(deviceId)}`;
      try {
        if (!window.confirm(`CSCI/장비 '${name}'(${deviceId})을(를) 삭제할까요?`)) return;
        await api.delete(path);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        if (!window.confirm(`${err.detail ?? err.message}\n\n계속 삭제할까요?`)) return;
        await api.delete(`${path}?confirm=true`);
      }
      if (expandedDeviceId === deviceId) setExpandedDeviceId(null);
      await reload();
    });
  }

  async function loadUnits(deviceId: string) {
    const units = await api.get<SoftwareUnit[]>(`/projects/${projectId}/devices/${deviceId}/units`);
    setUnitsByDevice((prev) => ({ ...prev, [deviceId]: units }));
  }

  function toggleDeviceExpand(deviceId: string) {
    if (expandedDeviceId === deviceId) {
      setExpandedDeviceId(null);
      return;
    }
    setExpandedDeviceId(deviceId);
    loadUnits(deviceId).catch(showError);
  }

  function addUnit(
    deviceId: string,
    level: SoftwareUnitLevel,
    name: string,
    designIdentifier: string,
    parentUnitId?: string
  ) {
    return run(async () => {
      await api.post(`/projects/${projectId}/devices/${deviceId}/units`, {
        level,
        name,
        designIdentifier: designIdentifier || undefined,
        parentUnitId,
      });
      await loadUnits(deviceId);
    });
  }

  function deleteUnit(unitId: string) {
    if (!expandedDeviceId) return;
    return run(async () => {
      try {
        await api.delete(`/units/${unitId}`);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        if (!window.confirm(`${err.detail ?? err.message}\n\n계속 삭제할까요?`)) return;
        await api.delete(`/units/${unitId}?confirm=true`);
      }
      await loadUnits(expandedDeviceId);
    });
  }

  function addCsciDocument(documentTypeCode: string, deviceId: string) {
    return run(async () => {
      await api.post(`/projects/${projectId}/documents/instances`, { documentTypeCode, deviceId });
      await reload();
    });
  }

  function saveDocSelection(payload: unknown) {
    return run(async () => {
      await api.put(`/projects/${projectId}/documents`, payload);
      await reload();
      setEditingDocSelection(false);
    });
  }

  function deleteCsciDocument(documentId: string) {
    if (!window.confirm("이 CSCI 전용 문서를 삭제하시겠습니까? 되돌릴 수 없습니다.")) return;
    return run(async () => {
      await api.delete(`/projects/${projectId}/documents/${documentId}`);
      await reload();
    });
  }

  async function cloneProject() {
    if (!cloneName) return;
    setBusy(true);
    try {
      const cloned = await api.post<Project>(`/projects/${projectId}/clone`, { name: cloneName });
      navigate(`/projects/${cloned.id}`);
    } catch (err) {
      showError(err);
      setBusy(false);
    }
  }

  async function deleteProject() {
    if (!window.confirm(`"${project?.name}" 프로젝트를 삭제하시겠습니까?\n산출물·버전·추적성·형상관리 데이터가 모두 함께 삭제되며 되돌릴 수 없습니다.`)) {
      return;
    }
    setBusy(true);
    try {
      await api.delete(`/projects/${projectId}`);
      navigate("/");
    } catch (err) {
      showError(err);
      setBusy(false);
    }
  }

  const visible = documents?.filter((d) => d.status !== "TAILORED_OUT") ?? [];

  return (
    <div>
      {notice && (
        <div role="alert" className="banner banner-danger mb-4">
          {notice}
          <button className="btn btn-ghost ml-auto" onClick={() => setNotice(null)}>
            닫기
          </button>
        </div>
      )}

      {editing && project ? (
        <ProjectEditForm project={project} busy={busy} onSave={saveEdit} onCancel={() => setEditing(false)} />
      ) : (
        <div className="page-header">
          <div>
            <h1>{project?.name ?? "불러오는 중..."}</h1>
            {project?.modelNo && <p>모델번호 {project.modelNo}</p>}
          </div>
          <div className="row">
            <Link className="btn btn-secondary" to={`/projects/${projectId}/traceability`}>
              요구사항 추적표
            </Link>
            <button className="btn btn-secondary" disabled={!canEdit} onClick={() => setEditing(true)}>
              프로젝트 수정
            </button>
            <button
              className="btn btn-secondary"
              disabled={!can("CREATE_PROJECT")}
              title={can("CREATE_PROJECT") ? undefined : "프로젝트를 만들 수 있는 역할(작성자·관리자)만 복제할 수 있습니다"}
              onClick={() => {
                setCloneName(`${project?.name ?? ""} (복제)`);
                setCloning(true);
              }}
            >
              복제
            </button>
            <button className="btn btn-danger" disabled={busy || !access?.isOwner} title={access?.isOwner ? undefined : "프로젝트 소유자 또는 관리자만 삭제할 수 있습니다"} onClick={deleteProject}>
              프로젝트 삭제
            </button>
          </div>
        </div>
      )}

      {cloning && (
        <div className="card row mb-5">
          <div className="field flex-1">
            <label htmlFor="clone-name">새 프로젝트명</label>
            <input id="clone-name" className="input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} />
          </div>
          <span className="hint flex-full">
            기본정보·산출물 선택·개념도·용어집이 복제됩니다. 버전·CR·추적성·베이스라인·CSCI별 문서는 새로 시작합니다.
          </span>
          <button className="btn btn-primary" disabled={busy || !cloneName} onClick={cloneProject}>
            복제 생성
          </button>
          <button className="btn btn-ghost" onClick={() => setCloning(false)}>
            취소
          </button>
        </div>
      )}

      {access && !canEdit && (
        <div role="status" className="banner banner-info mb-4">
          이 프로젝트에서 내 역할은 <strong>{ROLE_LABELS[access.role]}</strong>입니다. 작성·수정 권한이 없어 읽기 전용입니다(문서는 편집기에서 열어 볼 수 있습니다).
        </div>
      )}
      <fieldset disabled={!canEdit} className="fieldset-plain">
      <div className="card mb-5">
        <h2>프로젝트 개념도</h2>
        <p className="hint mb-3">
          여기에 올린 이미지는 프로젝트 공유 블록으로 저장되어, 각 문서의 표지·1장 개요에서 공통으로 가져다 쓸 수 있습니다.
        </p>
        {conceptDiagram?.latestRevision && (
          <div className="image-frame mb-3">
            <img
              src={`${UPLOADS_BASE_URL}${(conceptDiagram.latestRevision.payload as { assetUrl?: string }).assetUrl}`}
              alt="프로젝트 개념도"
            />
          </div>
        )}
        <FileUploadButton accept="image/*" disabled={busy} label="이미지 선택" onFile={uploadConceptDiagram} />
        <span className="hint block mt-1">
          AI로 개념도를 생성하는 기능은 아직 실제 이미지 생성 서비스가 연동되어 있지 않아 제공하지 않습니다.
        </span>
      </div>

      <div className="card mb-5">
        <h2>용어 및 약어</h2>
        <p className="hint mb-3">
          프로젝트 공유 블록으로 관리되어, 각 문서의 "참고사항 &gt; 용어/약어 설명" 절에서 공통으로 가져다 쓸 수 있습니다.
        </p>
        <GlossaryEditor
          block={glossaryBlock}
          busy={busy}
          setBusy={setBusy}
          ensureBlock={ensureGlossaryBlock}
          onSaved={reload}
          onError={showError}
        />
      </div>

      <div className="card mb-5">
        <div className="row between items-start">
          <h2>CSCI/장비 목록</h2>
          <HelpPopover title="CSCI/CSC/CSU 등록 방법">
            <p>
              <strong>CSCI</strong>(장비)가 여러 개인 사업에서, SDD·SRS 같은 문서를 CSCI별로 따로 작성해야 할 때 여기에
              등록합니다.
            </p>
            <p>
              1. 아래 입력창에 식별자(예: HDEV-001)와 이름을 넣고 "+ 추가"를 눌러 CSCI를 먼저 등록하세요.
            </p>
            <p>
              2. 등록된 행의 "CSC/CSU 구성" 버튼을 누르면 구조도와 편집기가 펼쳐집니다. 여기서 <strong>CSC</strong>
              (소프트웨어 구성품)를 추가하고, 그 아래에 <strong>CSU</strong>(소프트웨어 단위)를 추가하세요.
            </p>
            <p>이 구조는 SDD 3.1 구조표와 SCS 3장 체계구조도에 자동으로 반영됩니다.</p>
          </HelpPopover>
        </div>
        <p className="hint mb-3">
          CSCI가 여러 개인 사업에서, SDD·SRS 같은 문서를 CSCI별로 따로 작성해야 할 때 여기에 등록한 뒤
          아래 "산출물 현황"에서 CSCI별 문서를 추가하세요.
        </p>
        <DeviceManager
          devices={devices}
          busy={busy}
          expandedDeviceId={expandedDeviceId}
          unitsByDevice={unitsByDevice}
          onAdd={addDevice}
          onSetParent={setDeviceParent}
          onDelete={deleteDevice}
          onUpdate={updateDevice}
          onToggleExpand={toggleDeviceExpand}
          onAddUnit={addUnit}
          onDeleteUnit={deleteUnit}
          onUpdateUnit={updateUnit}
        />
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: editingDocSelection ? "var(--space-3)" : undefined }}>
          <h2 className="mb-0">산출물 현황</h2>
          <button className="btn btn-secondary" onClick={() => setEditingDocSelection((v) => !v)}>
            {editingDocSelection ? "닫기" : "산출물 목록 편집"}
          </button>
        </div>
        {editingDocSelection && (
          <DocSelectionPanel
            docTypes={docTypes}
            documents={documents ?? []}
            busy={busy}
            onSave={saveDocSelection}
          />
        )}
        {documents === null && <p>불러오는 중...</p>}
        {documents !== null && visible.length === 0 && (
          <div className="empty-state">테일러링에서 선택된 산출물이 없습니다.</div>
        )}
        <div className="table-wrap mb-3">
          {visible.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th scope="col">문서종류</th>
                  <th scope="col">CSCI/장비</th>
                  <th scope="col">상태</th>
                  <th scope="col"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((d) => (
                  <tr key={d.id}>
                    <td>{d.documentTypeCode}</td>
                    <td>{d.deviceName ?? "전체(공통)"}</td>
                    <td>
                      <StatusBadge status={d.status} />
                    </td>
                    <td>
                      <div className="row">
                        <Link className="btn btn-secondary" to={`/projects/${projectId}/documents/${d.id}`}>
                          편집기 열기
                        </Link>
                        {d.deviceId && (
                          <button className="btn btn-ghost" disabled={busy} onClick={() => deleteCsciDocument(d.id)}>
                            삭제
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <AddCsciDocumentForm docTypes={docTypes} devices={devices} busy={busy} onAdd={addCsciDocument} />
      </div>
      </fieldset>

      {projectId && <MembersCard projectId={projectId} access={access} />}
    </div>
  );
}
