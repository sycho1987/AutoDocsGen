import { api, ApiError } from "../api/client";

/**
 * 삭제 요청: 확인(question이 있으면) → 딸린 데이터가 있으면 서버가 409로 영향을 알려 주므로, 그 내용을 보여 주고 한 번 더 확인한 뒤 ?confirm=true로 다시 요청한다.
 * 취소하면 false.
 */
export async function deleteWithConfirm(path: string, question?: string): Promise<boolean> {
  try {
    if (question && !window.confirm(question)) return false;
    await api.delete(path);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    if (!window.confirm(`${err.detail ?? err.message}\n\n계속 삭제할까요?`)) return false;
    await api.delete(`${path}?confirm=true`);
  }
  return true;
}
