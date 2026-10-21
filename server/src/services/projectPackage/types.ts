import { Row } from "./spec";

// 프로젝트 이전 파일 가져오기에서 쓰는 타입(파일 구조, 옵션, 결과 보고서).

export interface ParsedPackage {
  manifest: { format: string; formatVersion: number; appVersion?: string; exportedAt?: string; exportedBy?: string | null; project: { id: string; name: string }; counts?: Record<string, number>; files: Record<string, { sha256: string; bytes: number }> };
  data: {
    project: Row & { id: string };
    users: { id: string; email: string; name: string }[];
    organizations: { id: string; name: string }[];
    tables: Record<string, Row[]>;
  };
  assets: Map<string, Buffer>;
}

export type Policy = "newer" | "local" | "incoming";
export interface ImportOptions {
  mode: "new" | "merge";
  policy: Policy;
  targetProjectId?: string;
  newName?: string;
  importer: { id: string };
}

export interface EntityCount {
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
}
export interface ImportReport {
  dryRun: boolean;
  mode: "new" | "merge";
  policy: Policy;
  package: { projectName: string; exportedAt: string | null; exportedBy: string | null; appVersion: string | null };
  project: { id: string | null; name: string };
  counts: Record<string, EntityCount>;
  conflicts: { table: string; label: string; fields: string[]; taken: "incoming" | "local" }[];
  warnings: string[];
  users: { matched: number; unmatched: string[] };
  assets: { added: number; existing: number; missing: number };
  truncated: boolean;
}
