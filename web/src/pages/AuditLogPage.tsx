import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { api } from "../api/client";
import type { AuditLogEntry } from "../api/types";
import { useAuth } from "../auth/useAuth";
import { auditHelp } from "../help/content";
import { useHelp } from "../help/useHelp";
import { usePageActions } from "../lib/usePageActions";

const ACTION_LABELS: Record<string, string> = {
  LOGIN: "로그인", LOGOUT: "로그아웃", LOGIN_FAILED: "로그인 실패", LOGIN_LOCKED: "로그인 잠김", LOGIN_BLOCKED: "잠긴 계정 로그인 시도",
  PASSWORD_CHANGED: "비밀번호 변경", PASSWORD_RESET: "비밀번호 초기화",
  USER_CREATED: "사용자 추가", USER_UPDATED: "사용자 수정", USER_ACTIVATED: "사용자 활성화", USER_DEACTIVATED: "사용자 비활성화", USER_UNLOCKED: "잠금 해제",
  PROJECT_CREATED: "프로젝트 생성", PROJECT_UPDATED: "프로젝트 수정", PROJECT_CLONED: "프로젝트 복제", PROJECT_DELETED: "프로젝트 삭제",
  PROJECT_PACKAGE_EXPORTED: "이전 파일 내보내기", PROJECT_IMPORTED: "이전 파일 가져오기(새 프로젝트)", PROJECT_MERGED: "이전 파일 합치기",
  MEMBER_ADDED: "참여자 추가", MEMBER_UPDATED: "참여자 변경", MEMBER_REMOVED: "참여자 제거",
  DOCUMENTS_SELECTED: "산출물 선택 변경", DOCUMENT_ADDED: "CSCI별 문서 추가", DOCUMENT_DELETED: "CSCI별 문서 삭제",
  SECTION_REMOVED: "절 삭제", SECTION_RESTORED: "절 복원", SECTION_MARKED_NA: "절 해당없음", SECTION_NA_CLEARED: "해당없음 해제",
  VERSION_CONFIRMED: "버전 확정", SIGNER_ADDED: "작성자 명단 추가", SIGNER_REMOVED: "작성자 명단 삭제", SIGNER_UPDATED: "작성자 명단 수정",
  DEVICE_DELETED: "CSCI/장비 삭제", DEVICE_UPDATED: "CSCI/장비 수정", BLOCK_DELETED: "블록 삭제",
  LIBRARY_ADDED: "외부 라이브러리 추가", LIBRARY_UPDATED: "외부 라이브러리 수정", LIBRARY_DELETED: "외부 라이브러리 삭제",
  ARTIFACT_FILE_DELETED: "산출 파일 삭제", ARTIFACT_FILES_REPLACED: "산출 파일 목록 엑셀로 바꾸기",
  DIAGRAM_AI_GENERATED: "도식 AI 초안 생성", DIAGRAMS_EXPORTED: "도식 일괄 내보내기", DOCUMENTS_EXPORTED: "문서 모두 내려받기",
  REQUIREMENT_AI_REVIEWED: "요구사항 AI 검토", AI_ASSIST_USED: "AI 도우미 사용", AI_SUGGESTION_DECIDED: "AI 제안 적용·넘김", AI_FEATURES_TOGGLED: "AI 기능 켜기·끄기",
  LLM_SETTINGS_UPDATED: "LLM 설정 변경", LLM_SETTINGS_CLEARED: "LLM 설정 기본값으로",
  HWP_IMPORTED: "한글 문서 가져오기",
  REQUIREMENTS_EXCEL_IMPORTED: "요구사항 엑셀 올리기",
  REQUIREMENTS_HARVESTED: "문서의 표에서 요구사항 읽어 들이기",
  REQUIREMENT_BASELINE_CREATED: "요구사항 기준선 고정",
};
const label = (action: string) => ACTION_LABELS[action] ?? action;
const PAGE_SIZE = 50;

// 감사 로그(관리자 전용): 누가 언제 무엇을 했는지. 수정·삭제할 수 없다.
export function AuditLogPage() {
  const { user } = useAuth();
  useHelp(auditHelp);
  const { notice, setNotice } = usePageActions();
  const [rows, setRows] = useState<AuditLogEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [actions, setActions] = useState<string[]>([]);
  const [filter, setFilter] = useState({ action: "", q: "", from: "", to: "" });
  const [applied, setApplied] = useState(filter);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (user?.role !== "ADMIN") return;
    api.get<string[]>("/audit-logs/actions").then(setActions).catch(() => setActions([]));
  }, [user?.role]);

  useEffect(() => {
    if (user?.role !== "ADMIN") return;
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    for (const [k, v] of Object.entries(applied)) if (v) params.set(k, v);
    api
      .getWithTotal<AuditLogEntry[]>(`/audit-logs?${params}`)
      .then(({ data, total: n }) => {
        setRows(data);
        setTotal(n);
      })
      .catch(() => setNotice("감사 로그를 불러오지 못했습니다."));
  }, [user?.role, applied, offset, setNotice]);

  if (user && user.role !== "ADMIN") return <Navigate to="/" replace />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>감사 로그</h1>
          <p>로그인, 권한 변경, 버전 확정 같은 중요한 동작의 기록입니다. 수정하거나 지울 수 없습니다.</p>
        </div>
      </div>
      {notice && <div role="alert" className="banner banner-danger mb-4">{notice}</div>}
      <div className="card stack">
        <div className="row">
          <select className="select" aria-label="동작 종류" value={filter.action} onChange={(e) => setFilter({ ...filter, action: e.target.value })}>
            <option value="">모든 동작</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {label(a)}
              </option>
            ))}
          </select>
          <input className="input" type="date" aria-label="시작일" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} />
          <input className="input" type="date" aria-label="종료일" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} />
          <input className="input flex-1" placeholder="사용자·대상 검색" aria-label="검색어" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
          <button className="btn btn-primary" onClick={() => { setOffset(0); setApplied(filter); }}>
            조회
          </button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">사용자</th>
                <th scope="col">동작</th>
                <th scope="col">대상</th>
                <th scope="col"></th>
              </tr>
            </thead>
            <tbody>
              {rows?.map((r) => (
                <>
                  <tr key={r.id}>
                    <td>{new Date(r.at).toLocaleString("ko-KR")}</td>
                    <td>{r.actorName ?? "-"}</td>
                    <td>{label(r.action)}</td>
                    <td className="hint">{[r.targetType, r.targetId?.slice(0, 36)].filter(Boolean).join(" ")}</td>
                    <td>
                      {r.detail && (
                        <button className="btn btn-ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {open === r.id ? "접기" : "자세히"}
                        </button>
                      )}
                    </td>
                  </tr>
                  {open === r.id && (
                    <tr key={`${r.id}-d`}>
                      <td colSpan={5}>
                        <pre className="diagram-code">{JSON.stringify({ ...r.detail, ip: r.ip, 역할: r.actorRole }, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
          {rows?.length === 0 && <div className="empty-state">조건에 맞는 기록이 없습니다.</div>}
          {rows === null && <div className="empty-state">불러오는 중...</div>}
        </div>
        <div className="row between">
          <span className="hint">총 {total}건</span>
          <div className="row">
            <button className="btn btn-tertiary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              이전
            </button>
            <button className="btn btn-tertiary" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
              다음
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
