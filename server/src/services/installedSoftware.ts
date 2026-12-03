import ExcelJS from "exceljs";
import { QueryableClient } from "../db";
import { GeneratedDoc, GeneratorDef } from "./generatedBlocks";

type Queryable = Pick<QueryableClient, "query">;

// 탑재 SW 목록: 외부 라이브러리(직접 개발하지 않은 SW)와 디바이스(CSCI)별 산출 파일 목록.
// 근거 양식: 별첨1-15 산출물 목록(SPS 2장 디바이스·외부 라이브러리 목록, 2.1 실행 파일, 2.2 프로젝트·원본 파일, 2.3 기타 파일),
//            별첨1-17 체계 탑재 SW 목록(17칸), SCS 4장 장치/장비별 실행파일 요약.
// 이 자료에서 SPS·SCS의 표를 자동으로 만든다(직접 고치면 갱신이 멈추는 다른 자동 표와 같은 규칙).

export const LIBRARY_TYPES = ["COMMERCIAL", "OPEN_SOURCE", "REUSE_SPEC", "REUSE_ASSET", "GOVERNMENT_FURNISHED", "OTHER"] as const;
export type LibraryType = (typeof LIBRARY_TYPES)[number];
/** 별첨1-15 범례의 구분(별첨1-17 개발구분과 같은 말) */
export const LIBRARY_TYPE_LABEL: Record<LibraryType, string> = {
  COMMERCIAL: "상용", OPEN_SOURCE: "공개", REUSE_SPEC: "기규격(재사용)", REUSE_ASSET: "기규격(재활용)", GOVERNMENT_FURNISHED: "관급", OTHER: "기타",
};
export const ORIGINS = ["DOMESTIC", "FOREIGN"] as const;
/** SPS 2장 표기(국산/국외)와 별첨1-17 표기(국내/외산)가 다르다. */
const ORIGIN_SPS: Record<string, string> = { DOMESTIC: "국산", FOREIGN: "국외" };
const ORIGIN_1_17: Record<string, string> = { DOMESTIC: "국내", FOREIGN: "외산" };
export const SW_KINDS = ["OS", "MIDDLEWARE", "DBMS", "LIBRARY", "APPLICATION", "OTHER"] as const;
/** 별첨1-17 SW종류 [택1] */
export const SW_KIND_LABEL: Record<string, string> = { OS: "운영체제", MIDDLEWARE: "미들웨어", DBMS: "DBMS", LIBRARY: "라이브러리", APPLICATION: "응용SW", OTHER: "기타" };

export const FILE_KINDS = ["EXECUTABLE", "PROJECT", "SOURCE", "OTHER"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** 파일 종류별 SPS 표의 열과 자료 칸(엑셀 올리기·내려받기와 자동 생성 표가 같은 정의를 쓴다). */
export const FILE_COLUMNS: Record<FileKind, { label: string; chapterNo: string; caption: string; columns: [header: string, field: string][] }> = {
  EXECUTABLE: {
    label: "실행 파일", chapterNo: "2.1", caption: "실행파일 목록",
    columns: [["순번", "seq"], ["파일명", "filename"], ["버전", "version"], ["크기(Byte)", "sizeBytes"], ["첵섬", "checksum"], ["수정일", "fileDate"], ["SW부품번호", "swPartNo"], ["기능설명", "description"], ["SW구분", "swCategory"]],
  },
  PROJECT: {
    label: "프로젝트 파일", chapterNo: "2.2", caption: "프로젝트 파일 목록",
    columns: [["순번", "seq"], ["파일명", "filename"], ["버전", "version"], ["크기(Byte)", "sizeBytes"], ["첵섬", "checksum"], ["생성일자", "fileDate"], ["라인수", "loc"], ["기능 설명", "description"]],
  },
  SOURCE: {
    label: "원본(소스) 파일", chapterNo: "2.2", caption: "원본(소스) 파일 목록",
    columns: [["순번", "seq"], ["파일명", "filename"], ["버전", "version"], ["크기(Byte)", "sizeBytes"], ["첵섬", "checksum"], ["생성일자", "fileDate"], ["라인수", "loc"], ["기능 설명", "description"], ["SW 구분", "swCategory"]],
  },
  OTHER: {
    label: "기타 파일", chapterNo: "2.3", caption: "기타 파일 목록",
    columns: [["순번", "seq"], ["파일명", "filename"], ["버전", "version"], ["크기(Byte)", "sizeBytes"], ["첵섬", "checksum"], ["수정일", "fileDate"], ["비고", "notes"]],
  },
};

export const FILE_DB: Record<string, string> = {
  seq: "seq", filename: "filename", version: "version", sizeBytes: "size_bytes", checksum: "checksum", fileDate: "file_date",
  swPartNo: "sw_part_no", description: "description", swCategory: "sw_category", loc: "loc", notes: "notes",
};
export const FILE_COLUMNS_SQL = `af.id, af.device_id AS "deviceId", af.kind, af.seq, af.filename, af.version, af.size_bytes AS "sizeBytes", af.checksum,
  af.file_date AS "fileDate", af.loc, af.sw_part_no AS "swPartNo", af.description, af.sw_category AS "swCategory", af.notes`;

export interface ArtifactFile {
  id: string;
  deviceId: string;
  kind: FileKind;
  seq: number | null;
  filename: string;
  version: string | null;
  sizeBytes: number | string | null;
  checksum: string | null;
  fileDate: string | null;
  loc: number | null;
  swPartNo: string | null;
  description: string | null;
  swCategory: string | null;
  notes: string | null;
}

export const LIBRARY_COLUMNS_SQL = `el.id, el.code, el.name, el.version, el.library_type AS "libraryType", el.manufacturer, el.origin, el.sw_kind AS "swKind",
  el.language, el.loc, el.supplier, el.supply_form AS "supplyForm", el.license, el.notes`;

export interface Library {
  id: string;
  code: string | null;
  name: string;
  version: string | null;
  libraryType: LibraryType;
  manufacturer: string | null;
  origin: string | null;
  swKind: string | null;
  language: string | null;
  loc: number | null;
  supplier: string | null;
  supplyForm: string | null;
  license: string | null;
  notes: string | null;
  deviceIds: string[];
}

/** 프로젝트의 외부 라이브러리(적용 디바이스 포함). deviceId를 주면 그 디바이스에 적용한 것만. */
export async function listLibraries(db: Queryable, projectId: string, deviceId?: string | null): Promise<Library[]> {
  const libs = (await db.query(`SELECT ${LIBRARY_COLUMNS_SQL} FROM external_libraries el WHERE el.project_id = $1 ORDER BY el.code NULLS LAST, el.name`, [projectId])).rows;
  const links = (
    await db.query(
      `SELECT eld.library_id AS "libraryId", eld.device_id AS "deviceId" FROM external_library_devices eld JOIN external_libraries el ON el.id = eld.library_id WHERE el.project_id = $1 ORDER BY eld.device_id`,
      [projectId]
    )
  ).rows as { libraryId: string; deviceId: string }[];
  const out = libs.map((l) => ({ ...l, loc: l.loc == null ? null : Number(l.loc), deviceIds: links.filter((x) => x.libraryId === l.id).map((x) => x.deviceId) })) as Library[];
  return deviceId ? out.filter((l) => l.deviceIds.includes(deviceId)) : out;
}

/** 다음 외부 라이브러리 식별자(lib-001, 별첨1-15 예시 형식). */
export async function nextLibraryCode(db: Queryable, projectId: string): Promise<string> {
  const codes = (await db.query(`SELECT code FROM external_libraries WHERE project_id = $1`, [projectId])).rows.map((r) => String(r.code ?? ""));
  const max = codes.reduce((m, c) => Math.max(m, Number(/^lib-(\d+)$/i.exec(c)?.[1] ?? 0)), 0);
  return `lib-${String(max + 1).padStart(3, "0")}`;
}

export async function listFiles(db: Queryable, projectId: string, opts: { deviceId?: string | null; kind?: FileKind } = {}): Promise<ArtifactFile[]> {
  const params: unknown[] = [projectId];
  let where = `d.project_id = $1`;
  if (opts.deviceId) {
    params.push(opts.deviceId);
    where += ` AND af.device_id = $${params.length}`;
  }
  if (opts.kind) {
    params.push(opts.kind);
    where += ` AND af.kind = $${params.length}`;
  }
  const { rows } = await db.query(
    `SELECT ${FILE_COLUMNS_SQL} FROM artifact_files af JOIN devices d ON d.id = af.device_id WHERE ${where} ORDER BY d.id, af.kind, af.seq NULLS LAST, af.filename`,
    params
  );
  return rows.map((r) => ({ ...r, seq: r.seq == null ? null : Number(r.seq), loc: r.loc == null ? null : Number(r.loc), sizeBytes: r.sizeBytes == null ? null : Number(r.sizeBytes) }));
}

const text = (v: unknown) => (v == null ? "" : String(v));
/** 크기는 양식 예처럼 천 단위 쉼표(123,456) */
const bytes = (v: unknown) => (v == null || v === "" ? "" : Number(v).toLocaleString("en-US"));
const fileCell = (f: ArtifactFile, field: string) => (field === "sizeBytes" ? bytes(f.sizeBytes) : text((f as unknown as Record<string, unknown>)[field]));

// ---------------- 엑셀(파일 목록) ----------------

/** 디바이스·종류의 파일 목록을 SPS 표와 같은 열의 엑셀로(목록이 비면 머리글만 = 빈 양식). */
export async function buildFilesWorkbook(files: ArtifactFile[], kind: FileKind): Promise<ExcelJS.Workbook> {
  const def = FILE_COLUMNS[kind];
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(def.label);
  sheet.addRow(def.columns.map(([h]) => h)).font = { bold: true };
  for (const f of files) sheet.addRow(def.columns.map(([, field]) => (field === "sizeBytes" || field === "seq" || field === "loc" ? ((f as unknown as Record<string, unknown>)[field] ?? null) : text((f as unknown as Record<string, unknown>)[field]))));
  sheet.columns.forEach((c) => (c.width = 16));
  return wb;
}

export interface FileRow {
  seq: number | null;
  filename: string;
  version: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  fileDate: string | null;
  loc: number | null;
  swPartNo: string | null;
  description: string | null;
  swCategory: string | null;
  notes: string | null;
}

/** INT 칸(순번·라인수)의 상한. 파일 크기(BIGINT)는 API와 같은 1e12까지 받는다. */
export const INT_MAX = 2147483647;
const SIZE_MAX = 1e12;

/** 0 이상의 정수(상한 이하)면 그 값, 비었으면 null, 아니면 NaN(그 행을 건너뛴다) */
const num = (s: string, max: number): number | null => {
  const t = s.replace(/[,\s]|byte/gi, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : NaN;
};

/** 엑셀로 올리는 칸의 글자 수 상한(API 입력과 같다) */
const TEXT_MAX: Record<string, number> = { filename: 500, version: 100, checksum: 200, fileDate: 50, swPartNo: 200, description: 2000, swCategory: 100, notes: 2000 };

/**
 * 올린 엑셀(첫 시트, 1행 머리글)을 파일 목록으로 읽는다. 열은 머리글 이름으로 찾으므로 순서가 달라도 되고 없는 열은 비운다.
 * 파일명이 없는 행, 숫자 칸(순번·크기·라인수)이 0 이상의 정수가 아니거나 너무 큰 행, 글자 수가 상한을 넘는 행은 건너뛴다(이유를 돌려준다).
 */
export function parseFileTable(kind: FileKind, table: { columns: string[]; rows: string[][] }): { rows: FileRow[]; skipped: { row: number; reason: string }[] } {
  const norm = (h: string) => h.replace(/\s+/g, "").toLowerCase();
  const index = new Map(table.columns.map((h, i) => [norm(h), i]));
  const fields = FILE_COLUMNS[kind].columns;
  if (!index.has(norm("파일명"))) throw new Error(`머리글에 "파일명" 열이 없습니다. 이 종류의 열: ${fields.map(([h]) => h).join(", ")}`);
  const rows: FileRow[] = [];
  const skipped: { row: number; reason: string }[] = [];
  table.rows.forEach((cells, i) => {
    const get = (field: string) => {
      const header = fields.find(([, f]) => f === field)?.[0];
      const at = header === undefined ? undefined : index.get(norm(header));
      return at === undefined ? "" : String(cells[at] ?? "").trim();
    };
    const filename = get("filename");
    if (!filename) {
      if (cells.some((c) => String(c ?? "").trim())) skipped.push({ row: i + 2, reason: "파일명 없음" });
      return;
    }
    const seq = num(get("seq"), INT_MAX);
    const sizeBytes = num(get("sizeBytes"), SIZE_MAX);
    const loc = num(get("loc"), INT_MAX);
    if ([seq, sizeBytes, loc].some((n) => Number.isNaN(n))) {
      skipped.push({ row: i + 2, reason: "순번·크기·라인수는 0 이상의 정수(너무 크지 않은 값)" });
      return;
    }
    const long = Object.entries(TEXT_MAX).find(([field, max]) => get(field).length > max);
    if (long) {
      skipped.push({ row: i + 2, reason: `${fields.find(([, f]) => f === long[0])?.[0] ?? long[0]}이(가) ${long[1]}자를 넘음` });
      return;
    }
    const opt = (field: string) => get(field) || null;
    rows.push({ seq, filename, version: opt("version"), sizeBytes, checksum: opt("checksum"), fileDate: opt("fileDate"), loc, swPartNo: opt("swPartNo"), description: opt("description"), swCategory: opt("swCategory"), notes: opt("notes") });
  });
  return { rows, skipped };
}

// ---------------- 별첨1-17 체계 탑재 SW 목록(엑셀) ----------------

export const INSTALLED_SW_HEADERS = ["분야", "장비명", "CSCI 기술자료번호", "디바이스 도면번호", "디바이스 부품번호", "개발구분", "소프트웨어명", "버전", "SW종류", "외산구분", "개발언어", "개발규모(LOC)", "SW제조사", "SW공급업체", "SW공급형태", "라이선스", "비고"];

/**
 * 디바이스마다 개발 SW 한 줄과 그 디바이스에 적용한 외부 라이브러리 줄.
 * 개발 SW: 소프트웨어명은 [SW기술문서번호]_[디바이스식별자] 형식인데 기술문서번호는 도구에 없어 디바이스 식별자만 넣는다.
 *          버전은 실행 파일 목록의 첫 버전, LOC는 원본 파일 라인수의 합, SW종류는 "임무SW", 외산구분은 "국내"(별첨1-17 작성 기준).
 * 장비명은 최상위 장비의 이름, 분야·기술자료번호·제조사·공급업체처럼 도구에 없는 칸은 비워 둔다(엑셀에서 채운다).
 */
export async function buildInstalledSoftwareRows(db: Queryable, projectId: string): Promise<string[][]> {
  const devices = (await db.query(`SELECT id, name, drawing_no AS "drawingNo", part_no AS "partNo", parent_device_id AS "parentId" FROM devices WHERE project_id = $1 ORDER BY id`, [projectId])).rows as {
    id: string; name: string; drawingNo: string | null; partNo: string | null; parentId: string | null;
  }[];
  const byId = new Map(devices.map((d) => [d.id, d]));
  const rootName = (d: (typeof devices)[number]) => {
    let cur = d;
    for (let i = 0; i < 20 && cur.parentId && byId.has(cur.parentId); i++) cur = byId.get(cur.parentId)!;
    return cur.name;
  };
  const libs = await listLibraries(db, projectId);
  const files = await listFiles(db, projectId);
  const rows: string[][] = [];
  for (const d of devices) {
    const own = files.filter((f) => f.deviceId === d.id);
    const exeVersion = own.find((f) => f.kind === "EXECUTABLE" && f.version)?.version ?? "";
    const loc = own.filter((f) => f.kind === "SOURCE").reduce((s, f) => s + (f.loc ?? 0), 0);
    const base = ["", rootName(d), "", text(d.drawingNo), text(d.partNo)];
    rows.push([...base, "개발", d.id, exeVersion, "임무SW", "국내", "", loc ? String(loc) : "", "", "", "", "", ""]);
    for (const l of libs.filter((x) => x.deviceIds.includes(d.id))) {
      rows.push([
        ...base, LIBRARY_TYPE_LABEL[l.libraryType], l.name, text(l.version), l.swKind ? SW_KIND_LABEL[l.swKind] : "", l.origin ? ORIGIN_1_17[l.origin] : "",
        text(l.language) || "-", l.loc != null ? String(l.loc) : "-", text(l.manufacturer), text(l.supplier), text(l.supplyForm), text(l.license), text(l.notes),
      ]);
    }
  }
  return rows;
}

export async function buildInstalledSoftwareWorkbook(db: Queryable, projectId: string): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("체계 탑재 SW 목록");
  sheet.addRow(["순번", ...INSTALLED_SW_HEADERS]).font = { bold: true };
  (await buildInstalledSoftwareRows(db, projectId)).forEach((r, i) => sheet.addRow([i + 1, ...r]));
  sheet.columns.forEach((c) => (c.width = 14));
  return wb;
}

// ---------------- 자동 생성 표(SPS·SCS) ----------------

/** 문서가 CSCI 전용이면 그 디바이스만, 공통 문서면 프로젝트의 모든 디바이스 */
const scopeDevice = (doc: GeneratedDoc) => doc.deviceId ?? null;

async function devicesOf(db: Queryable, doc: GeneratedDoc) {
  const all = (await db.query(`SELECT id, name, purpose, drawing_no AS "drawingNo", part_no AS "partNo" FROM devices WHERE project_id = $1 ORDER BY id`, [doc.projectId])).rows as {
    id: string; name: string; purpose: string | null; drawingNo: string | null; partNo: string | null;
  }[];
  const only = scopeDevice(doc);
  return only ? all.filter((d) => d.id === only) : all;
}

/** 원천이 비었을 때: 이미 자동으로 만든 표만 "해당 사항 없음"으로 바꾼다(지운 행이 문서에 남지 않게, 양식 예시는 그대로) */
const noneTable = (columns: string[]) => ({ payload: { columns, rows: [["해당 사항 없음", ...columns.slice(1).map(() => "")]] }, emptyOnly: true });

const filesTable = (kind: FileKind, kindLabelColumn = false) => async (db: Queryable, doc: GeneratedDoc) => {
  const files = await listFiles(db, doc.projectId, { deviceId: scopeDevice(doc), kind });
  const def = FILE_COLUMNS[kind];
  // 실행 파일 표의 첫 열 "구분"에는 디바이스 이름을 넣는다(디바이스별로 묶어 적는다).
  const columns = kindLabelColumn ? ["구분", ...def.columns.map(([h]) => h)] : def.columns.map(([h]) => h);
  if (files.length === 0) return noneTable(columns);
  const names = new Map((await devicesOf(db, doc)).map((d) => [d.id, d.name]));
  const rows = files.map((f) => [...(kindLabelColumn ? [names.get(f.deviceId) ?? f.deviceId] : []), ...def.columns.map(([, field]) => fileCell(f, field))]);
  return { payload: { columns, rows } };
};

/** SCS 4장 요약의 칸 분류(양식에 정의가 없어 정한 규칙): 연구개발 = 개발 SW 1 + 기규격(재사용·재활용), 국내·해외구매 = 상용(국산·국외), 관급, 기타 = 공개·기타·외산구분 없는 상용 */
export function summaryBucket(l: Pick<Library, "libraryType" | "origin">): "dev" | "domestic" | "foreign" | "gov" | "other" {
  if (l.libraryType === "REUSE_SPEC" || l.libraryType === "REUSE_ASSET") return "dev";
  if (l.libraryType === "COMMERCIAL") return l.origin === "DOMESTIC" ? "domestic" : l.origin === "FOREIGN" ? "foreign" : "other";
  if (l.libraryType === "GOVERNMENT_FURNISHED") return "gov";
  return "other";
}

export const installedSoftwareGenerators: GeneratorDef[] = [
  {
    kind: "sps-devices", docType: "SPS", chapterNo: "2", blockType: "TABLE", caption: "디바이스 목록", trigger: "structure",
    async build(db, doc) {
      const devices = await devicesOf(db, doc);
      const columns = ["식별자", "디바이스명", "용도", "도면번호", "SW탑재 부품번호"];
      if (devices.length === 0) return noneTable(columns);
      return { payload: { columns, rows: devices.map((d) => [d.id, d.name, text(d.purpose), text(d.drawingNo), text(d.partNo)]) } };
    },
  },
  {
    kind: "sps-libraries", docType: "SPS", chapterNo: "2", blockType: "TABLE", caption: "외부 라이브러리 목록", trigger: "software",
    async build(db, doc) {
      const libs = await listLibraries(db, doc.projectId, scopeDevice(doc));
      const columns = ["식별자", "구분", "소프트웨어명", "버전", "제조사", "외산구분", "적용 디바이스", "비고"];
      if (libs.length === 0) return noneTable(columns);
      return {
        payload: {
          columns,
          rows: libs.map((l) => [text(l.code), LIBRARY_TYPE_LABEL[l.libraryType], l.name, text(l.version), text(l.manufacturer), l.origin ? ORIGIN_SPS[l.origin] : "", l.deviceIds.join(", "), text(l.notes)]),
        },
      };
    },
  },
  { kind: "sps-files-executable", docType: "SPS", chapterNo: "2.1", blockType: "TABLE", caption: "실행파일 목록", trigger: "software", build: filesTable("EXECUTABLE", true) },
  { kind: "sps-files-project", docType: "SPS", chapterNo: "2.2", blockType: "TABLE", caption: "프로젝트 파일 목록", trigger: "software", build: filesTable("PROJECT") },
  { kind: "sps-files-source", docType: "SPS", chapterNo: "2.2", blockType: "TABLE", caption: "원본(소스) 파일 목록", trigger: "software", build: filesTable("SOURCE") },
  { kind: "sps-files-other", docType: "SPS", chapterNo: "2.3", blockType: "TABLE", caption: "기타 파일 목록", trigger: "software", build: filesTable("OTHER") },
  {
    kind: "scs-sw-summary", docType: "SCS", chapterNo: "4", blockType: "TABLE", caption: "장치/장비별 실행파일 요약", trigger: "software",
    async build(db, doc) {
      const libs = await listLibraries(db, doc.projectId);
      const devices = await devicesOf(db, { ...doc, deviceId: null });
      if (libs.length === 0 || devices.length === 0) return noneTable(["SW탑재 장치", "총 탑재 SW수", "연구개발", "국내구매", "해외구매", "관급", "기타"]);
      const rows = devices.map((d) => {
        const c = { dev: 1, domestic: 0, foreign: 0, gov: 0, other: 0 };
        for (const l of libs.filter((x) => x.deviceIds.includes(d.id))) c[summaryBucket(l)] += 1;
        const total = c.dev + c.domestic + c.foreign + c.gov + c.other;
        return [d.name, String(total), String(c.dev), String(c.domestic), String(c.foreign), String(c.gov), String(c.other)];
      });
      return { payload: { columns: ["SW탑재 장치", "총 탑재 SW수", "연구개발", "국내구매", "해외구매", "관급", "기타"], rows } };
    },
  },
];
