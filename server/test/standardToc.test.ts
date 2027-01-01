import JSZip from "jszip";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import formatSections from "../src/seed-data/format-sections.json";
import { CHROME_PATH } from "../src/services/chrome";
import { closeDiagramRenderer } from "../src/services/diagramRender";
import { Api, createProjectWithDoc, getDocumentDetail, loginClient } from "./helpers";
import { testServer } from "./server";

// 별첨1-2 "5. 기술문서 목록"의 22종(서식-10·11은 삭제)과 "6. 기술문서 표준서식"의 표준 목차를 반영했는지 확인한다.
// 목차 원본: server/scripts/build_standard_toc.py → docs/rules/standard-toc-review.md

const NEW_DOCS = ["SSRS", "SSDD", "ICD", "SUM", "SCOM", "STrP", "OTESP", "OTESR", "SIR", "COM", "CPM"];
const EXISTING_DOCS = ["SDP", "SRS", "SDD", "IDD", "DBDD", "STD", "SVD", "SPS", "SIP", "SIG", "SCS"];
// 서식 번호(별첨1-2 5절 표)
const FORM_NO: Record<string, number> = {
  SSRS: 1, SDP: 2, SSDD: 3, SRS: 4, ICD: 5, SDD: 6, IDD: 7, DBDD: 8, STD: 9, SUM: 12, SCOM: 13, SVD: 14, SPS: 15, SIP: 16,
  STrP: 17, SIG: 18, SCS: 19, OTESP: 20, OTESR: 21, SIR: 22, COM: 23, CPM: 24,
};

const NAMES: Record<string, string> = {
  SSRS: "체계요구사항명세서", SSDD: "체계설계기술서", ICD: "인터페이스통제문서", SUM: "사용자지침서", SCOM: "체계운영자지침서", STrP: "소프트웨어전이계획서",
  OTESP: "운용시험평가지원계획서", OTESR: "운용시험평가지원결과서", SIR: "소프트웨어설치결과서", COM: "컴퓨터운영매뉴얼", CPM: "컴퓨터프로그래밍매뉴얼",
};

let api: Api;
beforeAll(async () => {
  api = await loginClient();
});

describe("기술문서 목록 22종", () => {
  it("문서 종류 목록이 별첨1-2의 서식 번호 순서로 22종이다", async () => {
    const types = (await api.get("/document-types").expect(200)).body as { code: string; displayOrder: number; defaultTarget: boolean; standardizationRequired: boolean }[];
    expect(types.map((t) => t.code).sort()).toEqual([...EXISTING_DOCS, ...NEW_DOCS].sort());
    for (const t of types) expect(t.displayOrder, t.code).toBe(FORM_NO[t.code]);
    // 새 문서는 필수 규격화 대상이 아니고 기본 선택도 아니다(사업에 따라 직접 고른다)
    for (const t of types.filter((x) => NEW_DOCS.includes(x.code))) {
      expect(t.defaultTarget, t.code).toBe(false);
      expect(t.standardizationRequired, t.code).toBe(false);
    }
  });

  it("새 문서 11종의 목차가 표준 목차의 1~2장과 마지막 참고사항 장을 갖춘다", () => {
    const docs = formatSections as { code: string; sections: { chapterNo: string; title: string }[] }[];
    for (const code of NEW_DOCS) {
      const s = docs.find((d) => d.code === code)!.sections;
      const titles = Object.fromEntries(s.map((x) => [x.chapterNo, x.title]));
      expect(titles["1"], code).toBe("개요");
      expect(titles["1.1"], code).toBe("적용범위");
      if (code === "STrP" || code === "SIR") {
        // 2024-6호 표준 목차에 체계개요·관련문서가 없다: 2장부터 본문
        expect(titles["1.2"], code).toBe("문서개요");
        expect(s.some((x) => x.title === "관련문서" || x.title === "체계개요"), code).toBe(false);
      } else {
        expect(titles["1.2"], code).toBe("체계개요");
        expect(titles["1.3"], code).toBe("문서개요");
        expect(titles["2"], code).toBe("관련문서");
        expect(titles["2.1"], code).toBe("정부 문서");
        expect(titles["2.2"], code).toBe("비정부 문서");
      }
      // 장번호는 중복되지 않고, 모든 절의 상위 절이 앞에 있다
      const seen = new Set<string>();
      for (const sec of s) {
        expect(seen.has(sec.chapterNo), `${code} ${sec.chapterNo} 중복`).toBe(false);
        const parent = sec.chapterNo.includes(".") ? sec.chapterNo.slice(0, sec.chapterNo.lastIndexOf(".")) : null;
        if (parent) expect(seen.has(parent), `${code} ${sec.chapterNo}의 상위 ${parent}`).toBe(true);
        seen.add(sec.chapterNo);
      }
      const last = s.filter((x) => !x.chapterNo.includes(".")).pop()!;
      expect(last.title, code).toMatch(/^참고사항/);
    }
  });

  it("표준 목차의 대표 절이 들어 있다", () => {
    const docs = formatSections as { code: string; sections: { chapterNo: string; title: string }[] }[];
    const title = (code: string, no: string) => docs.find((d) => d.code === code)!.sections.find((x) => x.chapterNo === no)?.title;
    expect(title("SSRS", "3.10.4")).toBe("통신 요구사항");
    expect(title("SSRS", "3.13.3")).toBe("군수지원 요구사항");
    expect(title("SSRS", "5")).toBe("요구사항 추적성");
    expect(title("SSDD", "4.4.3")).toBe("비즈니스 사용사례별 실행개념");
    expect(title("SSDD", "5")).toBe("요구사항 추적성");
    expect(title("SUM", "3")).toBeTruthy();
    expect(title("OTESP", "3.4.6")).toBe("시험평가 결과 수정 및 보완 지원계획");
    expect(title("OTESR", "3.5.4")).toBe("부대별 교육실시 현황");
    expect(title("OTESR", "5")).toBe("시험평가 진행간 이슈 및 조치결과");
    expect(title("STrP", "2")).toBe("소프트웨어 지원자원");
    expect(title("STrP", "2.5")).toBe("기타 자원");
    expect(title("STrP", "6.3")).toBe("전이 조직");
    expect(title("SIR", "2")).toBe("설치 개요");
    expect(title("SIR", "2.4")).toBe("설치 소프트웨어 목록");
    expect(title("SIR", "3.2.3")).toBe("설치 결과");
    expect(title("COM", "4.3")).toBe("진단 도구");
    expect(title("CPM", "3")).toBe("프로그래밍 환경");
    expect(title("CPM", "4")).toBe("프로그래밍 정보");
  });

  it("SDD에 표준 목차의 고정 절(3.3.1.x, 4.2.1~4.2.3)이 있다", () => {
    const sdd = (formatSections as { code: string; sections: { chapterNo: string; title: string }[] }[]).find((d) => d.code === "SDD")!.sections;
    const t = Object.fromEntries(sdd.map((x) => [x.chapterNo, x.title]));
    expect(t["3.3.1"]).toBe("인터페이스 대상 식별과 다이어그램");
    expect(t["3.3.1.1.2"]).toBe("외부 인터페이스 목록");
    expect(t["3.3.1.3.1"]).toBe("사용자 인터페이스 목록");
    expect(t["4.2.1"]).toBe("외부 인터페이스 설계");
    expect(t["4.2.2"]).toBe("내부 인터페이스 설계");
    expect(t["4.2.3"]).toBe("사용자 인터페이스 설계");
  });
});

describe("새 문서를 프로젝트에서 만들어 쓴다", () => {
  it.each(NEW_DOCS)("%s 문서를 만들면 표준 목차의 절이 생긴다", async (code) => {
    const { project, doc } = await createProjectWithDoc(api, code);
    const detail = await getDocumentDetail(api, project.id, doc.id);
    const expected = (formatSections as { code: string; sections: { chapterNo: string }[] }[]).find((d) => d.code === code)!.sections;
    expect(detail.sections.map((s) => s.chapterNo)).toEqual(expected.map((s) => s.chapterNo));
  });
});

// 새 문서 11종은 개별 서식(한글 샘플)이 없어 HWPX 앞부분 조각이 없다. 그래도 미리보기·Word·한글 내보내기가 동작해야 한다.
describe.skipIf(!CHROME_PATH)("새 문서의 미리보기와 내보내기", () => {
  afterAll(async () => {
    await closeDiagramRenderer();
  });

  it.each(NEW_DOCS)("%s: 버전을 확정하고 미리보기(HTML)·DOCX·HWPX를 받을 수 있다", async (code) => {
    const { doc } = await createProjectWithDoc(api, code, { name: `${code}내보내기체계` });
    const version = (await api.post(`/documents/${doc.id}/versions`, { changeSummary: "신규 제정" }).expect(201)).body as { id: string };
    const get = (ext: string) =>
      request(testServer).get(`/api/v1/document-versions/${version.id}/${ext}`).set("Authorization", `Bearer ${api.token}`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    const html = (await get("preview").expect(200)).body as Buffer;
    expect(html.toString("utf8")).toContain(`${code}내보내기체계`);
    expect(((await get("docx").expect(200)).body as Buffer).length).toBeGreaterThan(1000);
    const hwpx = (await get("hwpx").expect(200)).body as Buffer;
    expect(hwpx.length).toBeGreaterThan(1000);
    // 별첨1-2의 공통 견본(SDD 예)에서 문서 이름이 바뀌어 들어가고, 견본의 이름·번호·자리표시자는 남지 않는다.
    const zip = await JSZip.loadAsync(hwpx);
    const xml = (await Promise.all(Object.keys(zip.files).filter((f) => /^Contents\/.*\.xml$/.test(f)).map((f) => zip.file(f)!.async("string")))).join("\n");
    expect(xml).toContain(NAMES[code]);
    expect(xml).not.toContain("소프트웨어설계기술서");
    expect(xml).not.toMatch(/\d{8}SDD|AAC-601K/);
    expect(xml).not.toMatch(/AAA체계|YYYY\.MM\.DD/);
    // 표지 제목은 견본에서 글자 서식이 달라 둘로 나뉘어 있다. 버전 견본(Ver x.x)과 작성 안내도 남지 않는다.
    expect(xml).not.toMatch(/프트웨어설계기술서|Ver x\.x|규격화시|해당 장절 번호 제목|국방규격서 작성관리기관명|작성자 및 검토자1는|구성품명 기록|장비형상 표시/);
    expect(xml).toContain(`<hp:t>${NAMES[code]}</hp:t>`);
    expect(xml).toContain("(Ver 1.0)");
  }, 120_000);
});
