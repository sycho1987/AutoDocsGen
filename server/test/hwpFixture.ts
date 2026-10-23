import { buildHwpx } from "../src/services/docExport/hwpx";
import { ExportDoc } from "../src/services/docExport/model";

// 시험용 한글 파일: 표만 든 최소 SDD를 우리 내보내기(buildHwpx)로 만든다 — Chrome·한글 프로그램 없이 만들 수 있다.
// 서버 시험(hwpImport.test.ts)과 e2e 고정 파일(scripts/make_hwp_import_fixture.ts)이 함께 쓴다.
export function hwpxWithTables(tables: { heading: string; columns: string[]; rows: string[][] }[]): Promise<Buffer> {
  const doc: ExportDoc = {
    meta: { code: "SDD", nameKr: "소프트웨어설계기술서", nameEn: "Software Design Description", versionNo: "1.0", vShort: "V1.0", firstDate: "2026.10.23", revisionDate: "2026.10.23", publishDate: "2026.10.23", enabledCodes: ["SDD"] },
    filenameBase: "시험",
    title: "시험 체계",
    headerTitle: "시험 체계",
    footerText: "SDD",
    cover: { lines: [], system: "시험 체계", device: "", title: "소프트웨어설계기술서", titleEn: "", version: "V1.0", date: "2026.10.23", org: "시험", image: null },
    signerLines: [],
    history: [["2026.10.23", "V1.0", "신규", ""]],
    toc: [],
    tables: [],
    figures: [],
    chapters: [
      {
        no: "3",
        title: "설계",
        sections: tables.map((t, i) => ({
          no: `3.${i + 1}`,
          title: t.heading,
          level: 2,
          blocks: [{ kind: "table" as const, caption: "", capNo: i + 1, capTitle: t.heading, columns: t.columns, rows: t.rows }],
        })),
      },
    ],
  };
  return buildHwpx(doc);
}

