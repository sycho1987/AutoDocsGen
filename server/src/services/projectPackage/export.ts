import crypto from "crypto";
import fs from "fs";
import JSZip from "jszip";
import { pool } from "../../db";
import { notFound } from "../../http";
import { assetNameOf, assetPathOf } from "../uploads";
import { assetNamesIn, normOut, REF_TABLE } from "./common";
import { FORMAT_NAME, FORMAT_VERSION, PROJECT_COLS, Row, SPECS } from "./spec";

// 프로젝트 이전 파일(zip) 만들기.
//   manifest.json  형식·버전·만든 때·개수·파일별 SHA-256(전송 중 손상 확인용. 위조 방지 서명이나 암호화는 아니다)
//   data.json      프로젝트의 모든 데이터. 행의 id는 "처음 만든 곳의 id"(출처 id)이고 다른 행을 가리키는 열도 출처 id로 바꿔 담는다.
//   assets/<이름>   블록이 쓰는 업로드 이미지

const APP_VERSION = (() => {
  try {
    return String((JSON.parse(fs.readFileSync(require.resolve("../../../package.json"), "utf8")) as { version?: string }).version ?? "");
  } catch {
    return "";
  }
})();

export interface PackageOptions {
  /** 만든 사람 이름(파일에 남는다) */
  exportedBy?: string;
}

const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as Row[];
const sha256 = (data: Buffer | string) => crypto.createHash("sha256").update(data).digest("hex");

/** 프로젝트 계보 id: 다른 설치에서 가져온 프로젝트면 처음 만든 곳의 id, 아니면 자기 id */
export async function lineageOf(projectId: string): Promise<string> {
  const row = (await q(`SELECT origin_id FROM entity_origins WHERE project_id = $1 AND entity_type = 'projects' AND local_id = $1::text`, [projectId]))[0];
  return row ? String(row.origin_id) : projectId;
}

export async function buildProjectPackage(projectId: string, opts: PackageOptions = {}) {
  const project = (await q(`SELECT id, ${PROJECT_COLS.join(", ")}, updated_at FROM projects WHERE id = $1`, [projectId]))[0];
  if (!project) throw notFound();

  const origins = new Map<string, string>();
  for (const r of await q(`SELECT entity_type, local_id, origin_id FROM entity_origins WHERE project_id = $1`, [projectId])) origins.set(`${r.entity_type}:${r.local_id}`, String(r.origin_id));
  const gid = (table: string, id: unknown): string | null => (id == null ? null : origins.get(`${table}:${id}`) ?? String(id));

  const tables: Record<string, Row[]> = {};
  const userIds = new Set<string>();
  const orgIds = new Set<string>();
  const assetNames = new Set<string>();

  for (const spec of SPECS) {
    const select = [`t.${spec.pk} AS id`, ...spec.cols.map((c) => `t.${c}`), ...(spec.extra ? [spec.extra] : [])].join(", ");
    const rows = await q(`SELECT ${select} FROM ${spec.table} t WHERE ${spec.scope} ORDER BY ${spec.order}`, [projectId]);
    tables[spec.table] = rows.map((r) => {
      const out: Row = { id: gid(spec.table, r.id) }; // 가져와서 식별자를 바꾼 항목은 처음 만든 곳의 식별자로 내보낸다
      for (const c of spec.cols) {
        const refType = spec.refs[c];
        const v = r[c];
        if (refType) {
          if (v != null && refType === "user") userIds.add(String(v));
          if (v != null && refType === "org") orgIds.add(String(v));
          out[c] = v == null ? null : refType === "user" || refType === "org" ? String(v) : refType === "project" ? gid("projects", v) : gid(REF_TABLE[refType], v);
        } else {
          out[c] = c === "cr_no" ? gid("configuration_change_requests", v) : normOut(c, v);
        }
      }
      if (spec.extra) out.template_chapter_no = r.template_chapter_no ?? null;
      if (spec.table === "content_block_revisions") for (const n of assetNamesIn(out.payload)) assetNames.add(n);
      return out;
    });
  }

  // 절-블록 연결 · 버전 스냅샷 · 기준선-버전 · 검토 상태 · 참여자 · 감사 기록
  const sectionIn = `SELECT ds.id FROM document_sections ds JOIN project_documents pd ON pd.id = ds.project_document_id WHERE pd.project_id = $1`;
  const versionIn = `SELECT dv.id FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE pd.project_id = $1`;
  const versionIdText = `SELECT dv.id::text FROM document_versions dv JOIN project_documents pd ON pd.id = dv.project_document_id WHERE pd.project_id = $1`; // entity_id는 TEXT(다형 참조)
  tables.section_block_bindings = (await q(`SELECT section_id, block_id, order_index FROM section_block_bindings WHERE section_id IN (${sectionIn}) ORDER BY section_id, order_index`, [projectId])).map((r) => ({
    section_id: gid("document_sections", r.section_id), block_id: gid("content_blocks", r.block_id), order_index: Number(r.order_index),
  }));
  tables.document_version_snapshots = (
    await q(`SELECT document_version_id, section_id, block_id, block_revision_id, order_index FROM document_version_snapshots WHERE document_version_id IN (${versionIn}) ORDER BY document_version_id, order_index`, [projectId])
  ).map((r) => ({
    document_version_id: gid("document_versions", r.document_version_id), section_id: gid("document_sections", r.section_id), block_id: gid("content_blocks", r.block_id),
    block_revision_id: gid("content_block_revisions", r.block_revision_id), order_index: Number(r.order_index),
  }));
  tables.baseline_document_versions = (
    await q(`SELECT baseline_id, document_version_id FROM baseline_document_versions WHERE baseline_id IN (SELECT id FROM baselines WHERE project_id = $1)`, [projectId])
  ).map((r) => ({ baseline_id: gid("baselines", r.baseline_id), document_version_id: gid("document_versions", r.document_version_id) }));
  tables.review_workflow_states = (
    await q(
      `SELECT id, entity_type, entity_id, state, transitioned_by, transitioned_at, comment FROM review_workflow_states
       WHERE (entity_type = 'DOCUMENT_VERSION' AND entity_id IN (${versionIdText}))
          OR (entity_type = 'CR' AND entity_id IN (SELECT cr_no FROM configuration_change_requests WHERE project_id = $1))
       ORDER BY transitioned_at, id`,
      [projectId]
    )
  ).map((r) => {
    if (r.transitioned_by) userIds.add(String(r.transitioned_by));
    return {
      id: gid("review_workflow_states", r.id), entity_type: r.entity_type,
      entity_id: r.entity_type === "DOCUMENT_VERSION" ? gid("document_versions", r.entity_id) : gid("configuration_change_requests", r.entity_id),
      state: r.state, transitioned_by: r.transitioned_by ? String(r.transitioned_by) : null, transitioned_at: normOut("transitioned_at", r.transitioned_at), comment: r.comment ?? null,
    };
  });
  tables.project_members = (await q(`SELECT user_id, role, is_owner, added_at FROM project_members WHERE project_id = $1 ORDER BY added_at`, [projectId])).map((r) => {
    userIds.add(String(r.user_id));
    return { user_id: String(r.user_id), role: r.role ?? null, is_owner: normOut("signed", r.is_owner), added_at: normOut("added_at", r.added_at) };
  });
  tables.audit_logs = (await q(`SELECT id, at, actor_name, actor_role, action, target_type, target_id, detail, ip FROM audit_logs WHERE project_id = $1 ORDER BY at, id`, [projectId])).map((r) => ({
    id: String(r.id), at: normOut("at", r.at), actor_name: r.actor_name ?? null, actor_role: r.actor_role ?? null, action: r.action, target_type: r.target_type ?? null,
    target_id: r.target_id ?? null, detail: r.detail ?? null, ip: r.ip ?? null,
  }));

  // 계정·기관은 id가 서버마다 달라서 이메일·이름을 함께 담는다(가져올 때 이메일·이름으로 맞춘다).
  const users = userIds.size ? await q(`SELECT id, email, name FROM users WHERE id = ANY($1)`, [[...userIds]]) : [];
  const orgs = orgIds.size ? await q(`SELECT id, name FROM organizations WHERE id = ANY($1)`, [[...orgIds]]) : [];

  const lineage = await lineageOf(projectId);
  const data = {
    format: FORMAT_NAME,
    formatVersion: FORMAT_VERSION,
    project: { id: lineage, ...Object.fromEntries(PROJECT_COLS.map((c) => [c, project[c] ?? null])), updated_at: normOut("updated_at", project.updated_at) },
    users: users.map((u) => ({ id: String(u.id), email: String(u.email), name: String(u.name ?? "") })),
    organizations: orgs.map((o) => ({ id: String(o.id), name: String(o.name) })),
    tables,
  };
  const dataJson = Buffer.from(JSON.stringify(data), "utf8");

  const zip = new JSZip();
  zip.file("data.json", dataJson);
  const files: Record<string, { sha256: string; bytes: number }> = { "data.json": { sha256: sha256(dataJson), bytes: dataJson.length } };
  const missingAssets: string[] = [];
  for (const raw of assetNames) {
    const name = assetNameOf(`/assets/${raw}`);
    const file = name ? assetPathOf(name) : null;
    if (!name || !file) {
      missingAssets.push(raw);
      continue;
    }
    const bytes = fs.readFileSync(file);
    zip.file(`assets/${name}`, bytes);
    files[`assets/${name}`] = { sha256: sha256(bytes), bytes: bytes.length };
  }
  const counts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  const manifest = {
    format: FORMAT_NAME,
    formatVersion: FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    exportedBy: opts.exportedBy ?? null,
    project: { id: lineage, name: project.name },
    counts,
    missingAssets,
    files,
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { buffer, manifest, projectName: String(project.name) };
}
