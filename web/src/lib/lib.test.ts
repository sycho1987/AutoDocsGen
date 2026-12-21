import { describe, expect, it } from "vitest";
import type { DocumentTypeTemplate, ProjectDocument, SoftwareUnit } from "../api/types";
import { requirementName, stepNumbers } from "../api/traceability-types";
import { assetApiPath } from "./assets";
import { dottedDate } from "./dates";
import { DOC_PHASES, phaseOf } from "./docPhases";
import { isFunctionTable, mergeFunctionRows } from "./functionTable";
import { controlError, controlPayload, flexibleDocsOf, type ProgramTypeCatalog } from "./programType";
import { PROJECT_ROLES } from "./roles";
import { buildTailoringPayload, choicesFromDocuments, defaultChoices, validateChoices } from "./tailoring";
import { buildWbsMermaidSource } from "./wbs";

const docType = (code: string, o: Partial<DocumentTypeTemplate> = {}): DocumentTypeTemplate => ({
  code, nameKr: code, nameEn: code, defaultTarget: true, standardizationRequired: false, mergeableInto: null, displayOrder: 0, ...o,
});
const doc = (code: string, o: Partial<ProjectDocument> = {}): ProjectDocument => ({
  id: `id-${code}`, projectId: "p", documentTypeCode: code, deviceId: null, deviceName: null, status: "PLANNED",
  tailoringNote: null, tailoringSubstitute: null, mergedIntoDocumentId: null, ...o,
});

describe("테일러링 선택(lib/tailoring)", () => {
  const types = [docType("SDP"), docType("SRS", { standardizationRequired: true }), docType("SVD", { defaultTarget: false, mergeableInto: "SPS" }), docType("SPS")];

  it("새 프로젝트는 기본 작성 대상만 작성으로 시작한다", () => {
    const c = defaultChoices(types);
    expect(c.SDP.mode).toBe("WRITE");
    expect(c.SVD.mode).toBe("EXCLUDE");
  });

  it("저장된 문서에서 작성·제외·포함을 되살린다(CSCI별 문서는 보지 않는다)", () => {
    const c = choicesFromDocuments(types, [
      doc("SDP"),
      doc("SPS"),
      doc("SVD", { status: "TAILORED_OUT", mergedIntoDocumentId: "id-SPS" }),
      doc("SRS", { status: "TAILORED_OUT", tailoringNote: "해당 없음" }),
      doc("SDP", { id: "dev-sdp", deviceId: "HW-1", status: "TAILORED_OUT" }),
    ]);
    expect(c.SDP.mode).toBe("WRITE");
    expect(c.SVD.mode).toBe("MERGE");
    expect(c.SRS).toEqual({ mode: "EXCLUDE", note: "해당 없음", substitute: "" });
  });

  it("기본 작성 대상을 새로 빼면 사유가 필요하고, 포함할 문서가 작성 대상이어야 한다", () => {
    const initial = defaultChoices(types);
    const choices = { ...initial, SRS: { mode: "EXCLUDE" as const, note: "", substitute: "" }, SVD: { mode: "MERGE" as const, note: "", substitute: "" }, SPS: { mode: "EXCLUDE" as const, note: "x", substitute: "" } };
    const errors = validateChoices(types, choices, initial);
    expect(errors.SRS).toContain("규정상 필수 문서");
    expect(errors.SVD).toContain("SPS가 작성 대상이어야");
    expect(errors.SDP).toBeUndefined();
  });

  it("요청 본문은 작성 중인 문서의 상태를 유지하고 포함할 문서 코드를 보낸다", () => {
    const choices = { ...defaultChoices(types), SVD: { mode: "MERGE" as const, note: " 합침 ", substitute: "무시" } };
    const body = buildTailoringPayload(types, choices, [doc("SDP", { status: "DRAFTING" })]);
    expect(body.find((b) => b.documentTypeCode === "SDP")).toMatchObject({ status: "DRAFTING" });
    expect(body.find((b) => b.documentTypeCode === "SRS")).toMatchObject({ status: "PLANNED" });
    expect(body.find((b) => b.documentTypeCode === "SVD")).toEqual({ documentTypeCode: "SVD", status: "TAILORED_OUT", tailoringNote: "합침", tailoringSubstitute: undefined, mergedIntoDocumentTypeCode: "SPS" });
  });
});

describe("사업 유형·절차 수준(lib/programType)", () => {
  const types = [{ code: "SYSTEM_DEV", name: "체계개발", defaultLevel: "STRICT" as const }, { code: "TECH_RESEARCH", name: "기술연구", defaultLevel: "FLEXIBLE" as const }];
  it("기본 수준과 다르면 사유가 필요하고, 같으면 사유를 보내지 않는다", () => {
    expect(controlError(types, { programType: "SYSTEM_DEV", controlLevel: "FLEXIBLE", controlLevelReason: " " })).toContain("사유");
    expect(controlError(types, { programType: "SYSTEM_DEV", controlLevel: "STRICT", controlLevelReason: "" })).toBeNull();
    expect(controlPayload(types, { programType: "TECH_RESEARCH", controlLevel: "FLEXIBLE", controlLevelReason: "남은 글" }).controlLevelReason).toBeUndefined();
    expect(controlPayload(types, { programType: "TECH_RESEARCH", controlLevel: "STRICT", controlLevelReason: " 엄격히 " }).controlLevelReason).toBe("엄격히");
  });
  it("유연 필수 문서는 적용 규정의 것을 쓴다", () => {
    const catalog = { programTypes: types, flexibleRequiredDocs: ["SRS", "SDD", "STD"], manualVersions: [{ code: "2022-12-02", name: "2022-6호", description: "", flexibleRequiredDocs: ["SRS", "SDD", "STP", "STD", "STR"] }], defaultManualVersion: "2024-12-26" } satisfies ProgramTypeCatalog;
    expect(flexibleDocsOf(catalog, "2022-12-02")).toEqual(["SRS", "SDD", "STP", "STD", "STR"]);
    expect(flexibleDocsOf(catalog, "2024-12-26")).toEqual(["SRS", "SDD", "STD"]);
    expect(flexibleDocsOf(null, undefined)).toEqual(["SRS", "SDD", "STD"]);
  });
});

describe("작은 규칙들", () => {
  it("시험 절차 순번: 가지 단계는 앞 본 단계 번호에 -1, -2", () => {
    expect(stepNumbers([{ branch: false }, { branch: true }, { branch: true }, { branch: false }, { branch: true }])).toEqual(["1", "1-1", "1-2", "2", "2-1"]);
    expect(stepNumbers([{ branch: true }])).toEqual(["1"]); // 앞 본 단계가 없으면 본 단계로
  });
  it("요구사항 이름: 제목, 없으면 본문의 첫 줄", () => {
    expect(requirementName({ title: "제목", description: "본문" })).toBe("제목");
    expect(requirementName({ title: null, description: "첫 줄\n둘째" })).toBe("첫 줄");
    expect(requirementName({ title: null, description: null })).toBe("");
  });
  it("문서의 개발 단계 묶음: 모든 단계의 코드는 겹치지 않고, 모르는 코드는 기타", () => {
    const codes = DOC_PHASES.flatMap((p) => p.codes);
    expect(new Set(codes).size).toBe(codes.length);
    expect(phaseOf("SRS").id).toBe("design");
    expect(phaseOf("ZZZ").id).toBe("etc");
  });
  it("함수설명 표: 양식의 빈 예시 행을 빼고, 같은 이름은 빈 설명만 채운다", () => {
    expect(isFunctionTable(["구분", "형식(반환값)", "이름", "기능"])).toBe(true);
    const rows = [["함수", "void", "〔함수명〕", "〔기능〕"], ["함수", "int", "run", ""], ["함수", "int", "stop", "멈춘다"]];
    const merged = mergeFunctionRows(rows, [["함수", "bool", "run", "실행한다"], ["함수", "void", "stop", "다른 설명"], ["함수", "void", "init", "초기화"]]);
    expect(merged).toEqual([["함수", "bool", "run", "실행한다"], ["함수", "void", "stop", "멈춘다"], ["함수", "void", "init", "초기화"]]);
  });
  it("WBS 도식: CSC 아래 CSU, 따옴표는 바꾸고 노드 id는 영문·숫자만", () => {
    const units = [
      { id: "c-1", level: "CSC", name: '감시 "핵심"', parentUnitId: null },
      { id: "u-1", level: "CSU", name: "표적", parentUnitId: "c-1" },
    ] as SoftwareUnit[];
    const src = buildWbsMermaidSource("HW-01", "서버", units);
    expect(src).toContain(`n_HW01["서버"]`);
    expect(src).toContain(`n_c1["CSC · 감시 '핵심'"]`);
    expect(src).toContain("n_c1 --> n_u1");
  });
  it("날짜·이미지 주소·프로젝트 역할", () => {
    expect(dottedDate("2026-11-20")).toBe("2026.11.20");
    expect(assetApiPath("/uploads/abc.png")).toBe("/assets/abc.png");
    expect(PROJECT_ROLES).not.toContain("ADMIN");
  });
});
