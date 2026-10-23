import fs from "fs";
import path from "path";
import { hwpxWithTables } from "../test/hwpFixture";

// e2e(web/e2e/flows.spec.ts "한글 문서 가져오기")가 올리는 고정 한글 파일을 만든다.
//   cd server && npx ts-node --transpile-only scripts/make_hwp_import_fixture.ts
// CSCI 약어 EHW의 구성(CSC 1·CSU 1)·요구사항·시험 식별자·추적표가 들어 있다.
const out = path.join(__dirname, "..", "..", "web", "e2e", "fixtures", "hwp-import.hwpx");

hwpxWithTables([
  { heading: "소프트웨어 형상항목 구성", columns: ["구분", "명칭", "설계식별자"], rows: [["CSC", "E2E 수집 CSC", "D-EHW-SFR-100"], ["CSU", "　└ E2E 입력 CSU", "D-EHW-SFR-101"]] },
  { heading: "요구사항", columns: ["요구사항 식별자", "요구사항명"], rows: [["R-EHW-SFR-001", "E2E 표적 추적"]] },
  { heading: "시험 항목 목록", columns: ["시험 식별자", "시험명"], rows: [["T-EHW-SFR-001", "E2E 추적 시험"]] },
  { heading: "요구사항 추적성", columns: ["SW 요구사항 식별자", "SW 설계 식별자", "SW 시험 식별자"], rows: [["R-EHW-SFR-001", "D-EHW-SFR-101", "T-EHW-SFR-001"]] },
]).then((buf) => {
  fs.writeFileSync(out, buf);
  console.log(`${out} (${buf.length} bytes)`);
});
