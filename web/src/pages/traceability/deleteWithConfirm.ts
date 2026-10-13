import { api, ApiError } from "../../api/client";

/** 삭제: 확인 → 연결이 딸려 있으면(409) 영향을 알리고 한 번 더 확인 */
export async function deleteWithConfirm(path: string, label: string): Promise<boolean> {
  try {
    if (!window.confirm(`${label}을(를) 삭제할까요?`)) return false;
    await api.delete(path);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    if (!window.confirm(`${err.detail ?? err.message}\n\n계속 삭제할까요?`)) return false;
    await api.delete(`${path}?confirm=true`);
  }
  return true;
}
