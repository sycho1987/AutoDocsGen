import { useState } from "react";
import { ApiError } from "../api/client";

// 페이지 공통 "요청 중(busy) + 오류 안내(notice)" 상태. run()은 요청 동안 busy를 켜고, 실패하면 notice에 오류를 표시한다.
export function usePageActions() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function showError(err: unknown) {
    setNotice(err instanceof ApiError ? err.detail ?? err.message : "요청에 실패했습니다.");
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  return { busy, setBusy, notice, setNotice, showError, run };
}
