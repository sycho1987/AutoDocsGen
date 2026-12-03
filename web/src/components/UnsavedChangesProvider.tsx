import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBlocker } from "react-router-dom";
import { Modal } from "./Modal";
import { UnsavedContext } from "../lib/unsavedChanges";

// 저장하지 않은 입력이 있으면 화면 이동을 확인하고(useBlocker), 창을 닫을 때 브라우저가 묻게 한다(beforeunload).
// 편집기는 lib/unsavedChanges.ts의 useUnsavedChanges로 알린다.
/** 라우터 안(모든 화면 바깥)에 한 번 둔다. */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(new Set());
  const set = useCallback((id: string, dirty: boolean) => {
    setDirtyIds((cur) => {
      if (cur.has(id) === dirty) return cur;
      const next = new Set(cur);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const dirty = dirtyIds.size > 0;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const registry = useMemo(() => ({ set, hasUnsaved: () => dirtyRef.current }), [set]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // 예전 브라우저용
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // 주소(경로·?tab= 등)가 바뀌는 이동만 막는다(같은 주소의 #앵커 이동은 그대로).
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  // 저장 중에 이동을 눌러 확인 창이 떴는데 그사이 저장이 끝나 고친 내용이 없어졌으면 묻지 않고 그대로 간다.
  useEffect(() => {
    if (blocker.state === "blocked" && !dirty) blocker.proceed();
  }, [blocker, dirty]);

  return (
    <UnsavedContext.Provider value={registry}>
      {children}
      {blocker.state === "blocked" && (
        <Modal title="저장하지 않은 내용이 있습니다" onClose={() => blocker.reset()}>
          <p>이 화면에서 고친 내용을 아직 저장하지 않았습니다. 이동하면 고친 내용이 사라집니다.</p>
          <div className="row" style={{ justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-4)" }}>
            <button type="button" className="btn btn-secondary" onClick={() => blocker.reset()}>
              머무르기
            </button>
            <button type="button" className="btn btn-danger" onClick={() => blocker.proceed()}>
              저장하지 않고 이동
            </button>
          </div>
        </Modal>
      )}
    </UnsavedContext.Provider>
  );
}
