import { createContext, useContext, useEffect, useId } from "react";

// 저장하지 않은 입력을 잃지 않게 한다.
// 고친 내용이 있는 편집기는 useUnsavedChanges(true)로 알리고, 그동안 화면 이동(다른 화면·탭·뒤로 가기)은 확인을 거치며
// 창을 닫거나 새로 고치면 브라우저가 묻는다(beforeunload). 저장하거나 편집을 닫아 dirty가 거짓이 되면 풀린다.
// 확인 창과 이동 막기는 components/UnsavedChangesProvider.tsx.

export interface UnsavedRegistry {
  set: (id: string, dirty: boolean) => void;
  /** 지금 저장하지 않은 내용이 있는가 */
  hasUnsaved: () => boolean;
}
export const UnsavedContext = createContext<UnsavedRegistry | null>(null);

/**
 * 주소가 바뀌지 않는 화면 전환(예: 편집기의 절 고르기) 전에 부른다. 저장하지 않은 내용이 있으면 확인하고, 계속해도 되면 true.
 */
export function useConfirmDiscard(): () => boolean {
  const registry = useContext(UnsavedContext);
  return () => !registry?.hasUnsaved() || window.confirm("저장하지 않은 내용이 있습니다. 이동하면 고친 내용이 사라집니다. 계속할까요?");
}

/** 이 편집기에 저장하지 않은 내용이 있는지 알린다. 컴포넌트가 사라지면 저절로 풀린다. */
export function useUnsavedChanges(dirty: boolean) {
  const registry = useContext(UnsavedContext);
  const id = useId();
  useEffect(() => {
    if (!registry || !dirty) return;
    registry.set(id, true);
    return () => registry.set(id, false);
  }, [registry, id, dirty]);
}
