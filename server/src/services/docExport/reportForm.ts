import fs from "fs";
import path from "path";
import { z } from "zod";

// 일반보고서(「보고서 작성 및 관리요령」 별지 제1호 평문 보고서) 서식.
// 기관 내부 규정의 서식이라 저장소에 두지 않는다. 운영자가 scripts/build_report_form.py로 규정 파일에서 뽑아 폴더에 두면 쓸 수 있고,
// 없으면 일반보고서 기능 전체가 보이지 않는다.

const num = z.number().int().nonnegative();
const formSchema = z.object({
  version: z.literal(1),
  ns: z.string(),
  textWidth: num,
  char: z.object({ body: num, bold: num, cellHead: num, cell: num, cellHeadSmall: num, cellSmall: num, tableCaption: num, figureCaption: num, toc: num, front: num }),
  para: z.object({
    body: num, bodyLeft: num, list: z.array(num).length(3), listLeft: z.array(num).length(3), cellLeft: num, cellCenter: num, object: num, gap: num,
    tableCaption: num, figureCaption: num, front: num, appendixHeading: num, toc: z.array(num).length(5), tocList: num,
  }),
  style: z.object({ body: num, tableCaption: num, figureCaption: num, front: num, frontName: z.string() }),
  /** 개요 1~7의 문단·스타일·글자 모양(번호는 한글이 붙인다) */
  headings: z.array(z.object({ para: num, style: num, char: num })).length(7),
  /** 테두리 16가지: 왼쪽 8 + 오른쪽 4 + 위 2 + 아래 1 이면 그 변이 굵은선 */
  borders: z.array(num).length(16),
  logo: z.string().regex(/^logo\.(png|jpg|tif|bmp)$/),
});

const PARTS = ["header", "cover", "front", "body-lead", "appendix", "biblio"] as const;
export type ReportForm = z.infer<typeof formSchema> & { parts: Record<(typeof PARTS)[number], string>; logoData: Buffer };

/** server/report-form. Windows 설치 파일이 server/assets를 통째로 담으므로 내부 서식은 그 밖에 둔다. */
export const reportFormDir = (): string => process.env.REPORT_FORM_DIR || path.join(__dirname, "..", "..", "..", "report-form");

/** 서식이 있는가(메뉴를 보일지 정한다) */
export const hasReportForm = (): boolean => fs.existsSync(path.join(reportFormDir(), "form.json"));

/** 서식을 읽는다. 없으면 null, 있는데 깨졌으면 오류. 내보낼 때만 읽으므로 서식을 바꿔도 서버를 다시 켤 필요가 없다. */
export function loadReportForm(): ReportForm | null {
  if (!hasReportForm()) return null;
  const dir = reportFormDir();
  const form = formSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, "form.json"), "utf8")));
  const parts = Object.fromEntries(PARTS.map((p) => [p, fs.readFileSync(path.join(dir, `${p}.xml`), "utf8")])) as ReportForm["parts"];
  return { ...form, parts, logoData: fs.readFileSync(path.join(dir, form.logo)) };
}
