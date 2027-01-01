import { PNG_1X1 } from "./fixtures";
import { saveImage } from "../src/services/uploads";
import { describe, expect, it } from "vitest";
import { buildBody } from "../src/render/body";
import { CaptionCounters, cellHtml, LONG_TABLE_ROWS, paragraphizeMarkdown, renderBlockHtml } from "../src/render/blocks";
import { VersionData } from "../src/render/data";
import { escapeHtml, fmtDate, levelOf, shortVersion } from "../src/render/format";
import { buildCoverHtml, buildHistoryHtml, buildTocHtml, buildWarningHtml } from "../src/render/frontMatter";

describe("format 도우미", () => {
  it("HTML 특수문자를 이스케이프한다", () => {
    expect(escapeHtml(`<a href="x">&</a>`)).toBe(`&lt;a href="x"&gt;&amp;&lt;/a&gt;`);
  });
  it("버전 표기를 머리말(v)·이력서(V) 형태로 바꾼다", () => {
    expect(shortVersion("Ver 1.0", "v")).toBe("v1.0");
    expect(shortVersion("Ver 1.2", "V")).toBe("V1.2");
  });
  it("날짜는 yyyy.mm.dd로, 값이 없으면 빈 문자열", () => {
    expect(fmtDate("2026-09-29T10:00:00Z")).toBe("2026.09.29");
    expect(fmtDate(new Date("2026-01-05T00:00:00Z"))).toBe("2026.01.05");
    expect(fmtDate(null)).toBe("");
  });
  it("장절번호의 단계", () => {
    expect([levelOf("1"), levelOf("1.2"), levelOf("3.4.1.1")]).toEqual([1, 2, 4]);
  });
});

describe("paragraphizeMarkdown", () => {
  it("연속된 일반 줄은 문단으로 나눈다(줄마다 들여쓰기되도록)", () => {
    expect(paragraphizeMarkdown("○ 하나\n○ 둘")).toBe("○ 하나\n\n○ 둘");
  });
  it("목록 항목 줄과 이미 있는 빈 줄은 건드리지 않는다", () => {
    expect(paragraphizeMarkdown("- a\n- b")).toBe("- a\n- b");
    expect(paragraphizeMarkdown("1. a\n2. b")).toBe("1. a\n2. b");
    expect(paragraphizeMarkdown("문단1\n\n문단2")).toBe("문단1\n\n문단2");
  });
  it("들여쓴 줄(코드·중첩)은 앞 줄에 붙여 둔다", () => {
    expect(paragraphizeMarkdown("설명\n    code")).toBe("설명\n    code");
  });
});

// 업로드 이미지 하나를 실제로 저장해 assetUrl을 돌려준다(렌더링이 파일을 읽어 data URI로 넣는다).
const tmpAsset = () => saveImage(PNG_1X1);

describe("renderBlockHtml 표·그림 캡션", () => {
  const table = (caption?: string) => ({ columns: ["구분"], rows: [["<b>"]], ...(caption ? { caption } : {}) });

  it("표 번호와 그림 번호는 문서 전체에서 각각 순서대로 매긴다", () => {
    const counters: CaptionCounters = { table: 0, figure: 0 };
    const asset = tmpAsset();
    const out = [
      renderBlockHtml(table("첫 표"), counters),
      renderBlockHtml({ assetUrl: asset, caption: "구성도" }, counters),
      renderBlockHtml(table(), counters),
      renderBlockHtml({ mermaidSource: "flowchart TD\n A-->B", caption: "관계도" }, counters),
    ];
    expect(out[0]).toContain("표 1. 첫 표");
    expect(out[1]).toContain("그림 1. 구성도");
    expect(out[2]).toContain("표 2<"); // 캡션 없으면 번호만
    expect(out[3]).toContain("그림 2. 관계도");
  });

  it("표 캡션은 표 위, 그림 캡션은 그림 아래에 놓는다", () => {
    const counters: CaptionCounters = { table: 0, figure: 0 };
    const t = renderBlockHtml(table("표"), counters);
    expect(t.indexOf("<figcaption")).toBeLessThan(t.indexOf("<table"));
    const f = renderBlockHtml({ assetUrl: tmpAsset(), caption: "그림" }, counters);
    expect(f.indexOf("<img")).toBeLessThan(f.indexOf("<figcaption"));
  });

  it("표 셀과 캡션의 HTML은 이스케이프된다", () => {
    const html = renderBlockHtml({ ...table("<script>"), rows: [["<b>x</b>"]] }, { table: 0, figure: 0 });
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("&lt;script&gt;");
  });

  it("텍스트 블록은 마크다운을 HTML로 바꾸고 줄마다 문단이 된다", () => {
    const html = renderBlockHtml({ markdown: "○ 하나\n○ 둘" }, { table: 0, figure: 0 });
    expect((html.match(/<p>/g) ?? []).length).toBe(2);
  });
});

describe("긴 표와 식별자", () => {
  const tableWith = (n: number) => ({ columns: ["번호", "식별자"], rows: Array.from({ length: n }, (_, i) => [String(i + 1), `FUNC-${String(i + 1).padStart(3, "0")}`]), caption: "표" });

  it("행이 많은 표만 쪽을 넘겨 이어지도록 허용하고, 짧은 표는 한 쪽에 붙여 둔다", () => {
    const counters = { table: 0, figure: 0 };
    expect(renderBlockHtml(tableWith(LONG_TABLE_ROWS + 1), counters)).toContain("doc-table-long");
    expect(renderBlockHtml(tableWith(LONG_TABLE_ROWS), counters)).not.toContain("doc-table-long");
  });

  it("하이픈이 든 식별자는 줄바꿈되지 않게 한 덩어리로 감싼다", () => {
    expect(cellHtml("FUNC-001")).toBe('<span class="nowrap">FUNC-001</span>');
    expect(cellHtml("R-AAA-SFR-001 참조")).toBe('<span class="nowrap">R-AAA-SFR-001</span> 참조');
    expect(cellHtml("일반 문장 - 설명")).toBe("일반 문장 - 설명"); // 공백으로 떨어진 하이픈은 그대로
  });

  it("너무 긴 토큰(24자 초과)은 표 밖으로 넘치지 않도록 줄바꿈을 허용하고, HTML은 이스케이프된다", () => {
    const long = "ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789";
    expect(cellHtml(long)).toBe(long);
    expect(cellHtml("<b>A-1</b>")).toContain("&lt;b&gt;");
  });

  it("줄을 바꿀 자리가 없이 33자 이상 이어지는 값에만 줄바꿈 자리를 넣는다", () => {
    const hash = "0123456789abcdef".repeat(4);
    expect(cellHtml(hash)).toBe("0123456789abcdef<wbr>".repeat(3) + "0123456789abcdef");
    expect(cellHtml("a".repeat(32))).toBe("a".repeat(32));
    expect(cellHtml("server/src/services/projectPackage/renames.ts")).not.toContain("<wbr>"); // 빗금에서 줄이 바뀐다
    expect(cellHtml("<".repeat(33))).toBe("&lt;".repeat(16) + "<wbr>" + "&lt;".repeat(16) + "<wbr>&lt;"); // 이스케이프한 글자 가운데를 자르지 않는다
  });
});

describe("buildBody", () => {
  const sections = [
    { chapterNo: "1", title: "개요" },
    { chapterNo: "1.1", title: "적용범위" },
    { chapterNo: "1.2", title: "문서 개요" },
    { chapterNo: "1.2.1", title: "문서목적" },
    { chapterNo: "2", title: "관련문서" },
    { chapterNo: "2.1", title: "정부 문서" },
  ];
  const snapshot = [
    { chapterNo: "1.1", sectionTitle: "적용범위(확정 당시)", payload: { markdown: "내용" } },
    { chapterNo: "1.2.1", sectionTitle: "문서목적", payload: { markdown: "목적" } },
  ];

  it("1단계 장 단위로 나누고, 목차에는 내용이 없는 구분용 절까지 모두 넣는다", () => {
    const { chapters, tocEntries } = buildBody(snapshot, sections);
    expect(chapters.map((c) => c.chapterNo)).toEqual(["1", "2"]);
    expect(chapters[0].sectionNos).toEqual(["1", "1.1", "1.2", "1.2.1"]);
    expect(tocEntries.map((e) => e.chapterNo)).toEqual(["1", "1.1", "1.2", "1.2.1", "2", "2.1"]);
  });

  it("확정 당시의 제목을 쓰고, 스냅샷이 없는 절은 현재 제목을 쓴다", () => {
    const { tocEntries } = buildBody(snapshot, sections);
    expect(tocEntries.find((e) => e.chapterNo === "1.1")?.title).toBe("적용범위(확정 당시)");
    expect(tocEntries.find((e) => e.chapterNo === "2.1")?.title).toBe("정부 문서");
  });

  it("내용 없이 제목만 이어지면 행을 띄우지 않고(no-gap), 2단계 항목은 lv2 클래스를 갖는다", () => {
    const { chapters } = buildBody(snapshot, sections);
    const html = chapters[0].html;
    const cls = (no: string) => new RegExp(`<section class="([^"]*)"><h2>${no.replace(/\./g, "\\.")} `).exec(html)![1];
    expect(cls("1")).toContain("first");
    expect(cls("1.1")).toContain("no-gap"); // "1 개요"는 내용이 없다
    expect(cls("1.1")).toContain("lv2");
    expect(cls("1.2")).not.toContain("no-gap"); // 앞 절(1.1)에 내용이 있다
    expect(cls("1.2.1")).toContain("no-gap"); // "1.2"는 내용이 없다
  });
});

describe("앞부분 조립", () => {
  const base = (over: Partial<VersionData> = {}): VersionData => ({
    version: {
      id: "v1", projectDocumentId: "d1", versionNo: "Ver 1.0", changeSummary: "신규 제정", revisionDate: "2026-09-29",
      relatedBasis: null, projectId: "p1", documentTypeCode: "SDD", nameKr: "소프트웨어설계기술서",
      nameEn: "Software Design Description", projectName: "AAA체계", modelNo: "AAC-601K", managingOrg: "방위사업청 000팀", deviceName: null,
    },
    history: [{ id: "v1", versionNo: "Ver 1.0", revisionDate: "2026-09-29", changeSummary: "신규 제정", relatedBasis: null }],
    signers: [],
    conceptImageUrl: undefined,
    snapshot: [],
    sections: [],
    ...over,
  });

  it("표지에는 기관명이 있고, 삭제하기로 한 안내 문구는 없다", () => {
    const html = buildCoverHtml(base());
    expect(html).toContain("AAA체계 AAC-601K");
    expect(html).toContain("방위사업청 000팀");
    expect(html).toContain("(Ver 1.0)");
    expect(html).not.toContain("국방규격서 작성관리기관명");
    expect(html).not.toContain("규격화시");
  });

  it("장비형상 이미지가 없으면 자리표시, 있으면 이미지를 넣는다", () => {
    expect(buildCoverHtml(base())).toContain("장비형상 표시");
    expect(buildCoverHtml(base({ conceptImageUrl: tmpAsset() }))).toContain("data:image/png;base64,"); // 공개 주소 없이 이미지를 직접 넣는다
    expect(buildCoverHtml(base({ conceptImageUrl: "http://evil.example/x.png" }))).not.toContain("evil.example"); // 우리가 발급한 형식이 아니면 넣지 않는다
  });

  it("경고 쪽은 같은 역할이 여럿이면 번호를 붙이고, 일자 칸은 비워 두며(서명 절차 없음), 하단 안내 박스는 없다", () => {
    const signers = [
      { role: "REVIEWER" as const, org: "A", dept: null, title: "담당자", name: "김" },
      { role: "REVIEWER" as const, org: "B", dept: null, title: "담당자", name: "이" },
    ];
    const html = buildWarningHtml(signers);
    expect(html).toContain("검토자1");
    expect(html).toContain("검토자2");
    expect(html).toContain("작성자 :"); // 없으면 (미지정) 한 줄
    expect(html).toContain("(미지정)");
    expect(html).toContain("일 자 :</span>");
    expect(html).not.toContain("미서명");
    expect(html).not.toContain("sig-note");
    expect(html).not.toContain("여러명일 경우");
  });

  it("제·개정 이력서는 현재 버전까지만, V1.0 표기로, 최소 13행을 채운다", () => {
    const data = base({
      history: [
        { id: "v1", versionNo: "Ver 1.0", revisionDate: "2026-01-01", changeSummary: "신규", relatedBasis: null },
        { id: "v2", versionNo: "Ver 1.1", revisionDate: "2026-02-01", changeSummary: "수정", relatedBasis: "ROC" },
        { id: "v3", versionNo: "Ver 1.2", revisionDate: "2026-03-01", changeSummary: "미래", relatedBasis: null },
      ],
    });
    data.version.id = "v2";
    const html = buildHistoryHtml(data);
    expect(html).toContain("V1.0");
    expect(html).toContain("V1.1");
    expect(html).not.toContain("V1.2");
    expect((html.match(/<tr>/g) ?? []).length).toBe(1 + 13); // 머리행 + 13행
  });

  it("목차는 단계별 클래스와 쪽번호를 넣고, 쪽번호가 없으면(미리보기) 비워 둔다", () => {
    const entries = [
      { chapterNo: "1", title: "개요" },
      { chapterNo: "1.1", title: "적용범위" },
      { chapterNo: "1.1.1", title: "세부" },
    ];
    const withPages = buildTocHtml(entries, new Map([["1", 1], ["1.1", 2], ["1.1.1", 12]]));
    expect(withPages).toContain('toc-item lv1');
    expect(withPages).toContain('toc-item lv3');
    expect(withPages).toContain('<span class="toc-page">12</span>');
    expect(buildTocHtml(entries, null)).toContain('<span class="toc-page"></span>');
  });
});
