import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ReportFormStatus } from "../api/types";

/** 이 서버에 일반보고서 서식이 있으면 채울 빈칸 목록을, 없거나 아직 모르면 null을 준다(메뉴를 숨긴다). */
export function useReportForm(): ReportFormStatus | null {
  const [form, setForm] = useState<ReportFormStatus | null>(null);
  useEffect(() => {
    let left = false;
    api
      .get<ReportFormStatus>("/report-form")
      .then((f) => !left && setForm(f.available ? f : null))
      .catch(() => undefined); // 선택 기능이라 확인하지 못하면 보이지 않을 뿐이다
    return () => {
      left = true;
    };
  }, []);
  return form;
}
