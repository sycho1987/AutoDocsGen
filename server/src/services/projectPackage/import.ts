import crypto from "crypto";
import fs from "fs";
import path from "path";
import { pool, QueryableClient } from "../../db";
import { conflict, notFound, unprocessable } from "../../http";
import { USER_ROLES } from "../../permissions";
import { ASSET_DIR } from "../uploads";
import { projectsUsingAsset } from "../blocks";
import { DiagramCache, prepareImportedPayload } from "../revisionPayload";
import { chapterNoSchema, isSafeId } from "../../schemas";
import { assetNamesIn, isPortableRef, normOut, REF_TABLE, sameValue, timeOf } from "./common";
import { lineageOf } from "./export";
import { isControlLevel, isProgramType } from "../programType";
import { IGNORE_DIFF, LIMITS, PROJECT_COLS, PROJECT_FIXED_COLS, RefType, Row, Spec, SPECS } from "./spec";
import type { EntityCount, ImportOptions, ImportReport, ParsedPackage } from "./types";
import { isEmptySpec, normalizeSpec } from "../testSpec";
import { subcategoryProblem } from "../requirementSections";
import { parseMethods, storeMethods } from "../verification";
import { normalizeSnapshot } from "../requirementBaselines";
import { MILESTONES } from "../milestoneReadiness";
import { backfillParents } from "../requirementParents";

export type { EntityCount, ImportOptions, ImportReport, ParsedPackage, Policy } from "./types";
export { parsePackage } from "./parse";

// 프로젝트 이전 파일 가져오기.
//  - new:   파일의 내용으로 새 프로젝트를 만든다(가져온 사람이 소유자).
//  - merge: 같은 프로젝트에서 나온 사본(계보 id가 같음)에 합친다.
//    같은 행인지는 (1) 처음 만든 곳의 id(entity_origins) (2) 자연키(문서 종류·장번호·버전 번호 등) 순서로 알아본다.
//    값이 다르면 정책(policy)대로 고른다: newer=수정 시각이 최신인 쪽(시각이 없는 항목은 가져온 값), local=이 서버 것 유지, incoming=가져온 값.
//    블록은 리비전 이력을 합친다(양쪽에서 쓴 리비전을 모두 남기고, 마지막 리비전이 현재 내용). 삭제는 합치지 않는다.
//  - 미리보기(dryRun)는 같은 코드를 실행하고 트랜잭션을 되돌린다.

type Db = Pick<QueryableClient, "query">;

const ZERO = (): EntityCount => ({ added: 0, updated: 0, unchanged: 0, skipped: 0 });
const MAX_LIST = 200;

class Importer {
  readonly report: ImportReport;
  private projectId = "";
  private readonly maps = new Map<string, string>(); // `${table}:${출처 id}` → 이 서버의 id
  private readonly originRev = new Map<string, string>(); // 위와 같은 키 → 이전에 가져와 기억해 둔 이 서버의 id
  private readonly originFwd = new Map<string, string>(); // `${table}:${이 서버 id}` → 출처 id
  private readonly localIds = new Map<string, Set<string>>();
  private readonly inserted = new Set<string>(); // `${table}:${이 서버 id}` — 이번에 새로 만든 행
  private readonly userMap = new Map<string, string | null>();
  /** 사람이 정한 식별자(요구사항·설계·시험·CR) 중 이 서버의 다른 프로젝트와 겹쳐 바꾼 것: `${종류}:${파일의 식별자}` → 새 식별자 */
  private readonly textMap = new Map<string, string>();
  private readonly orgMap = new Map<string, string | null>();
  private readonly docType = new Map<string, string>(); // 문서 출처 id → 문서 종류 코드
  private readonly templateCache = new Map<string, string | null>();
  private readonly sectionLabel = new Map<string, string>();
  private renamedIds = 0;

  constructor(private readonly db: Db, private readonly pkg: ParsedPackage, private readonly opts: ImportOptions, dryRun: boolean, private readonly diagramCache: DiagramCache = new Map()) {
    this.report = {
      dryRun, mode: opts.mode, policy: opts.policy,
      package: { projectName: String(pkg.data.project.name ?? pkg.manifest.project?.name ?? ""), exportedAt: pkg.manifest.exportedAt ?? null, exportedBy: pkg.manifest.exportedBy ?? null, appVersion: pkg.manifest.appVersion ?? null },
      project: { id: null, name: "" }, counts: {}, conflicts: [], warnings: [],
      users: { matched: 0, unmatched: [] }, assets: { added: 0, existing: 0, missing: 0 }, truncated: false,
    };
  }

  private warn(msg: string) {
    if (this.report.warnings.length < MAX_LIST) this.report.warnings.push(msg);
    else this.report.truncated = true;
  }
  private count(table: string) {
    return (this.report.counts[table] ??= ZERO());
  }
  private rows(table: string): Row[] {
    return this.pkg.data.tables[table] ?? [];
  }
  private q(sql: string, params: unknown[] = []) {
    return this.db.query(sql, params).then((r) => r.rows as Row[]);
  }

  /** 출처 id → 이 서버의 id. 모르면 null. */
  private resolve(ref: RefType, gid: string): string | null {
    if (ref === "user") return this.userMap.get(gid) ?? null;
    if (ref === "org") return this.orgMap.get(gid) ?? null;
    if (ref === "project") return this.projectId;
    // 사람이 정한 식별자: 겹쳐서 바꾼 것(textMap), 이전에 바꿔 두고 기억한 것(origins), 아니면 그대로
    if (isPortableRef(ref)) return this.textMap.get(`${ref}:${gid}`) ?? this.originRev.get(`${REF_TABLE[ref]}:${gid}`) ?? gid;
    const table = REF_TABLE[ref];
    return this.maps.get(`${table}:${gid}`) ?? this.originRev.get(`${table}:${gid}`) ?? (this.localIds.get(table)?.has(gid) ? gid : null);
  }

  private async register(table: string, gid: string, local: string, isNew: boolean) {
    this.maps.set(`${table}:${gid}`, local);
    if (isNew) this.inserted.add(`${table}:${local}`);
    if (gid !== local) {
      await this.db.query(`INSERT INTO entity_origins (project_id, entity_type, local_id, origin_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [this.projectId, table, local, gid]);
    }
  }

  async run(): Promise<ImportReport> {
    const { opts } = this;
    await this.mapAccounts();
    await this.prepareProject();
    this.report.project.id = this.projectId;
    if (opts.mode === "merge") await this.preload();

    for (const r of this.rows("project_documents")) this.docType.set(String(r.id), String(r.document_type_code));
    for (const r of this.rows("document_sections")) this.sectionLabel.set(String(r.id), `${String(r.chapter_no)} ${String(r.title)}`);

    for (const spec of SPECS) {
      if (spec.custom) {
        await this.importRevisions();
        await this.importBindings();
      } else {
        await this.importSpec(spec);
      }
    }
    await backfillParents(this.db, this.projectId); // 예전 형식의 파일은 상위 요구사항이 열에만 있다
    await this.fixRenamedDesignIdentifiers();
    await this.importSnapshots();
    await this.importBaselineVersions();
    await this.importWorkflow();
    await this.importMembers();
    await this.importAudit();
    this.checkAssets();
    return this.report;
  }

  // ───────────── 계정·기관 · 프로젝트 ─────────────

  private async mapAccounts() {
    const unmatched: string[] = [];
    for (const u of this.pkg.data.users) {
      const row = (await this.q(`SELECT id FROM users WHERE lower(email) = lower($1)`, [u.email]))[0];
      this.userMap.set(u.id, row ? String(row.id) : null);
      if (row) this.report.users.matched++;
      else unmatched.push(u.email);
    }
    this.report.users.unmatched = unmatched.slice(0, MAX_LIST);
    for (const o of this.pkg.data.organizations) {
      const row = (await this.q(`SELECT id FROM organizations WHERE name = $1`, [o.name]))[0];
      this.orgMap.set(o.id, row ? String(row.id) : null);
    }
  }

  private async prepareProject() {
    const { pkg, opts } = this;
    const incoming = pkg.data.project;
    const cols = PROJECT_COLS.map((c) => c as string);
    if (opts.mode === "new") {
      const id = crypto.randomUUID();
      const name = (opts.newName ?? String(incoming.name ?? "")).trim();
      if (!name) throw unprocessable("프로젝트 이름이 비어 있습니다.");
      const values = cols.map((c) => (c === "name" ? name : (incoming[c] ?? null)));
      // 사업 유형·수준이 없거나(이전 형식) 알 수 없는 값이면 기본값(체계개발·엄격)을 쓴다.
      const fixCol = (col: string, ok: (v: unknown) => boolean) => {
        const i = cols.indexOf(col);
        if (!ok(values[i])) values[i] = null;
      };
      fixCol("program_type", isProgramType);
      fixCol("control_level", isControlLevel);
      if (values[cols.indexOf("control_level")] == null) values[cols.indexOf("control_level_reason")] = null;
      const withVal = cols.filter((_c, i) => values[i] != null);
      await this.db.query(`INSERT INTO projects (id, ${withVal.join(", ")}) VALUES ($1, ${withVal.map((_c, i) => `$${i + 2}`).join(", ")})`, [id, ...values.filter((v) => v != null)]);
      this.projectId = id;
      this.report.project.name = name;
      await this.register("projects", incoming.id, id, true);
      await this.db.query(`INSERT INTO project_members (project_id, user_id, is_owner) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [id, opts.importer.id, true]);
      this.count("projects").added++;
      return;
    }
    const target = (await this.q(`SELECT id, ${cols.join(", ")}, updated_at FROM projects WHERE id = $1`, [opts.targetProjectId]))[0];
    if (!target) throw notFound("합칠 프로젝트를 찾을 수 없습니다.");
    this.projectId = String(target.id);
    const lineage = await lineageOf(this.projectId);
    if (lineage !== incoming.id)
      throw conflict("이 프로젝트는 이전 파일의 프로젝트와 같은 프로젝트에서 나온 사본이 아니어서 합칠 수 없습니다. 같은 프로젝트에서 내보낸 파일을 쓰거나 '새 프로젝트로 가져오기'를 선택하세요.");
    this.report.project.name = String(target.name);
    // 프로젝트 기본 정보는 정책에 따라 고른다.
    // 사업 유형·수준은 만들 때만 정하므로 합치기에서 바꾸지 않는다.
    const changed = cols.filter((c) => !PROJECT_FIXED_COLS.has(c)).filter((c) => !sameValue(normOut(c, target[c]), normOut(c, incoming[c] ?? null)));
    if (changed.length === 0) this.count("projects").unchanged++;
    else {
      // 프로젝트 정보도 같은 정책을 따른다: newer는 프로젝트의 수정 시각이 최신인 쪽(시각을 알 수 없으면 가져온 값).
      const l = timeOf(target.updated_at);
      const i = timeOf(incoming.updated_at);
      const taken = this.opts.policy === "local" ? "local" : this.opts.policy === "newer" && !Number.isNaN(l) && !Number.isNaN(i) && l >= i ? "local" : "incoming";
      if (taken === "incoming") {
        await this.db.query(`UPDATE projects SET ${changed.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE id = $1`, [this.projectId, ...changed.map((c) => incoming[c] ?? null)]);
        this.count("projects").updated++;
      } else this.count("projects").unchanged++;
      this.addConflict("projects", `프로젝트 ${String(target.name)}`, changed, taken);
    }
  }

  /** 합치기: 이 프로젝트에 이미 있는 행의 id와, 이전에 가져와서 기억해 둔 출처 id를 읽어 둔다. */
  private async preload() {
    for (const r of await this.q(`SELECT entity_type, local_id, origin_id FROM entity_origins WHERE project_id = $1`, [this.projectId])) {
      this.originRev.set(`${r.entity_type}:${r.origin_id}`, String(r.local_id));
      this.originFwd.set(`${r.entity_type}:${r.local_id}`, String(r.origin_id));
    }
    for (const spec of SPECS) {
      const rows = await this.q(`SELECT t.${spec.pk} AS id FROM ${spec.table} t WHERE ${spec.scope}`, [this.projectId]);
      this.localIds.set(spec.table, new Set(rows.map((r) => String(r.id))));
    }
  }

  private addConflict(table: string, label: string, fields: string[], taken: "incoming" | "local") {
    if (this.report.conflicts.length < MAX_LIST) this.report.conflicts.push({ table, label, fields, taken });
    else this.report.truncated = true;
  }

  // ───────────── 일반 표 ─────────────

  /** 부모(selfRef)가 먼저 오도록 정렬한다. */
  private ordered(spec: Spec, rows: Row[]): Row[] {
    if (!spec.selfRef) return rows;
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    const out: Row[] = [];
    const seen = new Set<string>();
    const visit = (r: Row, depth: number) => {
      const id = String(r.id);
      if (seen.has(id) || depth > 200) return;
      seen.add(id);
      const parent = r[spec.selfRef!];
      if (parent != null && byId.has(String(parent))) visit(byId.get(String(parent))!, depth + 1);
      out.push(r);
    };
    for (const r of rows) visit(r, 0);
    return out;
  }

  private async templateId(docGid: unknown, chapterNo: unknown): Promise<string | null> {
    const code = this.docType.get(String(docGid));
    if (!code || chapterNo == null) return null;
    const key = `${code}:${String(chapterNo)}`;
    if (!this.templateCache.has(key)) {
      const row = (await this.q(`SELECT id FROM section_templates WHERE document_type_code = $1 AND chapter_no = $2`, [code, String(chapterNo)]))[0];
      this.templateCache.set(key, row ? String(row.id) : null);
    }
    return this.templateCache.get(key) ?? null;
  }

  private decide(spec: Spec, local: Row, row: Row): "incoming" | "local" {
    if (this.opts.policy !== "newer") return this.opts.policy === "incoming" ? "incoming" : "local";
    if (spec.updatedAt) {
      const l = timeOf(local[spec.updatedAt]);
      const i = timeOf(row[spec.updatedAt]);
      if (!Number.isNaN(l) && !Number.isNaN(i)) return i > l ? "incoming" : "local";
    }
    return "incoming";
  }

  private async importSpec(spec: Spec) {
    const rows = this.rows(spec.table);
    const count = this.count(spec.table);
    const isText = spec.ref ? isPortableRef(spec.ref) : false;
    // 사람이 정한 식별자·장절번호는 화면 입력과 같은 규칙으로 확인한다(경로를 바꾸는 글자가 든 값이 파일로 들어오지 않게).
    for (const row of this.rows(spec.table)) {
      if ((isText || spec.table === "devices") && !isSafeId(String(row[spec.pk] ?? row.id ?? ""))) throw unprocessable(`이전 파일을 읽을 수 없습니다: ${spec.table}에 쓸 수 없는 식별자가 있습니다.`);
      if (spec.table === "document_sections" && !chapterNoSchema.safeParse(row.chapter_no).success) throw unprocessable("이전 파일을 읽을 수 없습니다: 장절번호가 올바르지 않습니다.");
    }
    for (const row of this.ordered(spec, rows)) {
      const gid = String(row.id ?? "");
      if (!gid || gid.length > LIMITS.maxIdLength) {
        count.skipped++;
        continue;
      }
      // 다른 행을 가리키는 열을 이 서버의 id로 바꾼다. 가리키는 행을 모르면 이 행은 건너뛴다(사용자·기관은 비운다).
      const vals: Row = {};
      let skip: string | null = null;
      for (const c of spec.cols) {
        const rt = spec.refs[c];
        const v = row[c] ?? null;
        if (rt && v != null) {
          const local = this.resolve(rt, String(v));
          if (local == null && rt !== "user" && rt !== "org") skip = `${c}가 가리키는 행(${String(v)})을 찾을 수 없음`;
          vals[c] = local;
        } else vals[c] = c === "cr_no" && v != null ? this.resolve("cr", String(v)) : v;
      }
      if (spec.table === "committee_opinions" && vals.member_id == null) skip = "위원 계정을 이 서버에서 찾을 수 없음";
      // 파일의 시험 명세·세부 구분은 믿지 않는다: 정해진 모양으로 맞추고, 모르는 세부 구분은 비운다(기본 절로 간다).
      if (spec.table === "test_cases") {
        const ts = vals.test_spec == null ? null : normalizeSpec(vals.test_spec);
        vals.test_spec = ts && !isEmptySpec(ts) ? ts : null;
      }
      if (spec.table === "requirement_items" && subcategoryProblem(String(vals.category), vals.subcategory == null ? null : String(vals.subcategory), false)?.startsWith("알 수 없는")) vals.subcategory = null;
      if (spec.table === "requirement_baselines") {
        const snap = normalizeSnapshot(vals.snapshot);
        vals.snapshot = snap;
        vals.requirement_count = snap.requirements.length;
        vals.test_count = snap.tests.length;
        // 모르는 검토회의·빈 이름은 DB 제약에 걸려 가져오기 전체가 실패하지 않도록 이 행만 건너뛴다
        if (!(MILESTONES as readonly { code: string }[]).some((m) => m.code === vals.milestone)) skip = `검토회의 '${String(vals.milestone)}'을(를) 알 수 없음`;
        else if (!String(vals.name ?? "").trim()) vals.name = `${String(vals.milestone)} 기준선`;
      }
      if (spec.table === "requirement_items") vals.verification_methods = storeMethods(parseMethods(vals.verification_methods == null ? null : String(vals.verification_methods)));
      if (skip) {
        count.skipped++;
        this.warn(`${spec.label(row)}: ${skip}`);
        continue;
      }
      if (spec.table === "project_documents") {
        const ok = (await this.q(`SELECT 1 AS x FROM document_type_templates WHERE code = $1`, [vals.document_type_code]))[0];
        if (!ok) throw unprocessable(`이 서버에 없는 문서 종류(${String(vals.document_type_code)})가 들어 있습니다. 서버를 최신 버전으로 갱신한 뒤 가져오세요.`);
      }
      if (spec.table === "document_version_signers" && this.opts.mode === "merge" && this.existedBefore("document_versions", vals.document_version_id as string)) {
        // 이미 있던 버전의 서명자는 이 서버의 명단을 유지한다(확정·서명된 자료는 바꾸지 않는다).
        count.unchanged++;
        continue;
      }

      // 같은 행 찾기
      let local: string | null = null;
      if (isText) {
        const remembered = this.originRev.get(`${spec.table}:${gid}`); // 이전에 가져오며 식별자를 바꿔 둔 항목(합치기)
        if (remembered) this.textMap.set(`${spec.ref}:${gid}`, remembered);
        const found = (await this.q(`SELECT ${spec.projectCol ? spec.projectCol + " AS p" : "1 AS p"} FROM ${spec.table} WHERE ${spec.pk} = $1`, [remembered ?? gid]))[0];
        if (found) {
          if (spec.projectCol && String(found.p) !== this.projectId) {
            // 식별자는 서버 전체에서 유일하다. 새 프로젝트로 가져올 때는 뒤에 -2, -3…을 붙여 겹치지 않게 하고(식별자 규칙의 일괄 재부여로 정리할 수 있다),
            // 합치기에서는 다른 프로젝트의 것이므로 거절한다.
            if (this.opts.mode !== "new")
              throw unprocessable(`식별자 ${gid}(${spec.table})는 이 서버의 다른 프로젝트에서 이미 사용 중이어서 합칠 수 없습니다.`);
            let n = 2;
            let alt = `${gid}-${n}`;
            while ((await this.q(`SELECT 1 AS x FROM ${spec.table} WHERE ${spec.pk} = $1`, [alt]))[0]) alt = `${gid}-${++n}`;
            this.textMap.set(`${spec.ref}:${gid}`, alt);
            this.renamedIds++;
          } else local = remembered ?? gid;
        }
      } else {
        local = this.byOrigin(spec.table, gid);
        if (!local && spec.natural) local = await this.findNatural(spec, vals);
      }

      if (local) {
        await this.register(spec.table, gid, local, false);
        await this.merge(spec, local, row, vals, count);
      } else {
        const id = isText ? this.textMap.get(`${spec.ref}:${gid}`) ?? gid : crypto.randomUUID();
        await this.insertRow(spec, id, row, vals);
        await this.register(spec.table, gid, id, true);
        count.added++;
      }
    }
  }

  private existedBefore(table: string, local: string | undefined | null): boolean {
    return !!local && !this.inserted.has(`${table}:${local}`);
  }

  private byOrigin(table: string, gid: string): string | null {
    return this.maps.get(`${table}:${gid}`) ?? this.originRev.get(`${table}:${gid}`) ?? (this.localIds.get(table)?.has(gid) ? gid : null);
  }

  private async findNatural(spec: Spec, vals: Row): Promise<string | null> {
    const conds: string[] = [`(${spec.scope})`];
    const params: unknown[] = [this.projectId];
    for (const c of spec.natural!) {
      const v = vals[c] ?? null;
      if (v == null) conds.push(`t.${c} IS NULL`);
      else {
        params.push(v);
        conds.push(`t.${c} = $${params.length}`);
      }
    }
    const row = (await this.q(`SELECT t.${spec.pk} AS id FROM ${spec.table} t WHERE ${conds.join(" AND ")} LIMIT 1`, params))[0];
    return row ? String(row.id) : null;
  }

  private async insertRow(spec: Spec, id: string, row: Row, vals: Row) {
    const cols: string[] = [spec.pk];
    const params: unknown[] = [id];
    if (spec.projectCol) {
      cols.push(spec.projectCol);
      params.push(this.projectId);
    }
    for (const c of spec.cols) {
      if (vals[c] == null) continue;
      cols.push(c);
      params.push(vals[c]);
    }
    if (spec.extra && "template_chapter_no" in row) {
      const docCol = spec.table === "document_sections" || spec.table === "section_tailoring_records" ? "project_document_id" : null;
      const tpl = docCol ? await this.templateId(row[docCol], row.template_chapter_no) : null;
      if (tpl) {
        cols.push("template_section_id");
        params.push(tpl);
      }
    }
    await this.db.query(`INSERT INTO ${spec.table} (${cols.join(", ")}) VALUES (${cols.map((_c, i) => `$${i + 1}`).join(", ")})`, params);
  }

  private async merge(spec: Spec, local: string, row: Row, vals: Row, count: EntityCount) {
    if (spec.keep) {
      count.unchanged++;
      return;
    }
    const cur = (await this.q(`SELECT ${spec.cols.join(", ")} FROM ${spec.table} WHERE ${spec.pk} = $1`, [local]))[0];
    if (!cur) {
      count.unchanged++;
      return;
    }
    const changed = spec.cols.filter((c) => !IGNORE_DIFF.has(c) && !sameValue(normOut(c, cur[c]), normOut(c, vals[c] ?? null)));
    if (changed.length === 0) {
      count.unchanged++;
      return;
    }
    const taken = this.decide(spec, cur, { ...row, ...vals });
    if (taken === "incoming") {
      await this.db.query(`UPDATE ${spec.table} SET ${changed.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE ${spec.pk} = $1`, [local, ...changed.map((c) => vals[c] ?? null)]);
      count.updated++;
    } else count.unchanged++;
    this.addConflict(spec.table, spec.label(row), changed, taken);
  }

  // ───────────── 블록 리비전 · 절-블록 연결 ─────────────

  private async mapAuthor(src: unknown): Promise<string> {
    const local = src == null ? null : this.userMap.get(String(src)) ?? null;
    return local ?? this.opts.importer.id;
  }

  /** 겹쳐서 바꾼 설계 식별자를 구성 단위(CSC/CSU)의 설계식별자에도 반영한다. */
  private async fixRenamedDesignIdentifiers() {
    for (const [key, alt] of this.textMap) {
      if (!key.startsWith("design:")) continue;
      await this.db.query(`UPDATE software_units SET design_identifier = $1 WHERE design_identifier = $2 AND device_id IN (SELECT id FROM devices WHERE project_id = $3)`, [alt, key.slice("design:".length), this.projectId]);
    }
    if (this.renamedIds > 0) this.warn(`요구사항·설계·시험·변경요청 식별자 ${this.renamedIds}건이 이 서버의 다른 프로젝트와 겹쳐 뒤에 -2, -3…을 붙였습니다. 요구사항 추적표의 "식별자 규칙 → 일괄 재부여"로 규칙에 맞게 정리할 수 있습니다.`);
  }

  private async importRevisions() {
    await this.assertAssetsOwned();
    const count = this.count("content_block_revisions");
    const byBlock = new Map<string, Row[]>();
    for (const r of this.rows("content_block_revisions")) {
      const k = String(r.block_id);
      (byBlock.get(k) ?? byBlock.set(k, []).get(k)!).push(r);
    }
    const blockRows = new Map(this.rows("content_blocks").map((b) => [String(b.id), b]));
    let authorSubstituted = 0;
    // 파일의 payload는 믿지 않는다: svg는 버리고 서버가 다시 그리며 assetUrl·ai 표시를 검증한다(services/revisionPayload.ts).
    // 도식은 트랜잭션을 열기 전에 미리 그려 둔 것(diagramCache)만 쓴다 — 트랜잭션 안에서 Chrome을 기다리지 않는다.
    let notRendered = 0;
    let repaired = 0;
    const payloadOf = async (r: Row) => {
      const out = await prepareImportedPayload(r.payload, { render: false, cache: this.diagramCache });
      if (!out.rendered && !this.report.dryRun) notRendered++;
      if (out.repaired) repaired++;
      return out.payload;
    };
    for (const [blockGid, revs] of byBlock) {
      const block = this.resolve("block", blockGid);
      if (!block) {
        count.skipped += revs.length;
        continue;
      }
      revs.sort((a, b) => Number(a.revision_no) - Number(b.revision_no));
      const isNewBlock = this.inserted.has(`content_blocks:${block}`);
      const authorOf = async (r: Row) => {
        if (r.author_id != null && this.userMap.get(String(r.author_id)) == null) authorSubstituted++;
        return r.author_id == null ? null : this.mapAuthor(r.author_id);
      };
      if (isNewBlock) {
        for (const r of revs) {
          const id = crypto.randomUUID();
          await this.db.query(`INSERT INTO content_block_revisions (id, block_id, revision_no, payload, author_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [id, block, Number(r.revision_no), await payloadOf(r), await authorOf(r), r.created_at ?? new Date().toISOString()]);
          await this.register("content_block_revisions", String(r.id), id, true);
          count.added++;
        }
        continue;
      }
      // 이미 있는 블록: 양쪽 리비전을 합친다.
      const localRevs = await this.q(`SELECT id, revision_no, created_at FROM content_block_revisions WHERE block_id = $1 ORDER BY revision_no`, [block]);
      const localGids = new Set(localRevs.map((r) => this.originFwd.get(`content_block_revisions:${r.id}`) ?? String(r.id)));
      const incomingGids = new Set(revs.map((r) => String(r.id)));
      const fresh = revs.filter((r) => !localGids.has(String(r.id)) && !this.resolve("revision", String(r.id)));
      if (fresh.length === 0) {
        count.unchanged += revs.length;
        continue;
      }
      const localExtra = localRevs.filter((r) => !incomingGids.has(this.originFwd.get(`content_block_revisions:${r.id}`) ?? String(r.id)));
      type Item = { kind: "local"; id: string; at: number } | { kind: "new"; row: Row; at: number };
      const locals: Item[] = localRevs.map((r) => ({ kind: "local", id: String(r.id), at: timeOf(r.created_at) }));
      const news: Item[] = fresh.map((r) => ({ kind: "new", row: r, at: timeOf(r.created_at) }));
      let seq: Item[];
      const policy = this.opts.policy;
      if (policy === "newer") seq = [...locals, ...news].sort((a, b) => (Number.isNaN(a.at) || Number.isNaN(b.at) ? 0 : a.at - b.at));
      else if (policy === "incoming") seq = [...locals, ...news];
      else seq = [...locals.slice(0, -1), ...news, ...locals.slice(-1)];
      // 순서를 새로 매긴다: 기존 번호를 음수로 비운 뒤 새 리비전을 넣고 기존 것을 최종 번호로 돌린다.
      await this.db.query(`UPDATE content_block_revisions SET revision_no = -revision_no WHERE block_id = $1`, [block]);
      const finalNo = new Map<number, number>();
      seq.forEach((_, i) => finalNo.set(i, i + 1));
      for (let i = 0; i < seq.length; i++) {
        const it = seq[i];
        if (it.kind === "new") {
          const id = crypto.randomUUID();
          await this.db.query(`INSERT INTO content_block_revisions (id, block_id, revision_no, payload, author_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [id, block, i + 1, await payloadOf(it.row), await authorOf(it.row), it.row.created_at ?? new Date().toISOString()]);
          await this.register("content_block_revisions", String(it.row.id), id, true);
          count.added++;
        }
      }
      for (let i = 0; i < seq.length; i++) {
        const it = seq[i];
        if (it.kind === "local") await this.db.query(`UPDATE content_block_revisions SET revision_no = $2 WHERE id = $1`, [it.id, i + 1]);
      }
      this.count("content_blocks").updated++;
      if (localExtra.length > 0) {
        const last = seq[seq.length - 1];
        const owner = blockRows.get(blockGid)?.owner_section_id;
        const label = owner ? `절 ${this.sectionLabel.get(String(owner)) ?? ""}의 ${String(blockRows.get(blockGid)?.block_type ?? "")} 블록` : `공유 ${String(blockRows.get(blockGid)?.block_type ?? "")} 블록`;
        this.addConflict("content_block_revisions", label, ["내용"], last.kind === "new" ? "incoming" : "local");
      }
    }
    if (repaired > 0) this.warn(`모양이 올바르지 않은 블록 내용 ${repaired}건을 고쳐서 가져왔습니다(표의 행·칸, 형식이 틀린 이미지 주소 등). 해당 블록을 확인하세요.`);
    if (notRendered > 0) this.warn(`도식 ${notRendered}건은 이 서버에서 다시 그리지 못해 그림 없이 가져왔습니다(코드는 그대로입니다). 편집기에서 다시 저장하면 그려집니다.`);
    if (authorSubstituted > 0) this.warn(`작성자 계정을 이 서버에서 찾을 수 없는 리비전 ${authorSubstituted}건은 가져온 사람이 작성한 것으로 기록됩니다. 참여자 계정을 먼저 만들면 원래 작성자로 연결됩니다.`);
  }

  private async importBindings() {
    const count = this.count("section_block_bindings");
    for (const b of this.rows("section_block_bindings")) {
      const section = this.resolve("section", String(b.section_id));
      const block = this.resolve("block", String(b.block_id));
      if (!section || !block) {
        count.skipped++;
        continue;
      }
      const exists = (await this.q(`SELECT 1 AS x FROM section_block_bindings WHERE section_id = $1 AND block_id = $2`, [section, block]))[0];
      if (exists) {
        count.unchanged++;
        continue;
      }
      await this.db.query(`INSERT INTO section_block_bindings (section_id, block_id, order_index) VALUES ($1,$2,$3)`, [section, block, Number(b.order_index) || 0]);
      count.added++;
    }
  }

  // ───────────── 버전 스냅샷 · 기준선 · 검토 · 참여자 · 감사 ─────────────

  private async importSnapshots() {
    const count = this.count("document_version_snapshots");
    for (const s of this.rows("document_version_snapshots")) {
      const version = this.resolve("version", String(s.document_version_id));
      if (!version) {
        count.skipped++;
        continue;
      }
      if (!this.inserted.has(`document_versions:${version}`)) {
        count.unchanged++; // 이미 있던 버전의 스냅샷은 바꾸지 않는다
        continue;
      }
      const section = this.resolve("section", String(s.section_id));
      const block = this.resolve("block", String(s.block_id));
      const rev = this.resolve("revision", String(s.block_revision_id));
      if (!section || !block || !rev) {
        count.skipped++;
        this.warn("버전 스냅샷의 일부(절·블록·리비전)를 찾을 수 없어 건너뛰었습니다.");
        continue;
      }
      await this.db.query(`INSERT INTO document_version_snapshots (document_version_id, section_id, block_id, block_revision_id, order_index) VALUES ($1,$2,$3,$4,$5)`, [version, section, block, rev, Number(s.order_index) || 0]);
      count.added++;
    }
    // 같은 번호의 버전이 양쪽에 있으면 이 서버 것을 유지하고 알린다.
    for (const v of this.rows("document_versions")) {
      const local = this.resolve("version", String(v.id));
      if (local && !this.inserted.has(`document_versions:${local}`)) {
        const cur = (await this.q(`SELECT status, change_summary FROM document_versions WHERE id = $1`, [local]))[0];
        if (cur && (cur.status !== v.status || (cur.change_summary ?? null) !== (v.change_summary ?? null))) this.warn(`버전 ${String(v.version_no)}(${this.docType.get(String(v.project_document_id)) ?? ""})은 양쪽에 있어 이 서버의 것을 유지했습니다.`);
      }
    }
  }

  private async importBaselineVersions() {
    const count = this.count("baseline_document_versions");
    for (const r of this.rows("baseline_document_versions")) {
      const baseline = this.resolve("baseline", String(r.baseline_id));
      const version = this.resolve("version", String(r.document_version_id));
      if (!baseline || !version) {
        count.skipped++;
        continue;
      }
      const exists = (await this.q(`SELECT 1 AS x FROM baseline_document_versions WHERE baseline_id = $1 AND document_version_id = $2`, [baseline, version]))[0];
      if (exists) count.unchanged++;
      else {
        await this.db.query(`INSERT INTO baseline_document_versions (baseline_id, document_version_id) VALUES ($1,$2)`, [baseline, version]);
        count.added++;
      }
    }
  }

  private async importWorkflow() {
    const count = this.count("review_workflow_states");
    for (const r of this.rows("review_workflow_states")) {
      const gid = String(r.id ?? "");
      // 변경요청(CR)의 예전 결재 흐름 기록은 들이지 않는다(상태 이력은 change_request_events).
      const entity = r.entity_type === "DOCUMENT_VERSION" ? this.resolve("version", String(r.entity_id)) : null;
      if (!gid || !entity) {
        count.skipped++;
        continue;
      }
      if (this.byOrigin("review_workflow_states", gid) || (await this.q(`SELECT 1 AS x FROM review_workflow_states WHERE id = $1`, [gid]))[0]) {
        count.unchanged++;
        continue;
      }
      const id = crypto.randomUUID();
      await this.db.query(`INSERT INTO review_workflow_states (id, entity_type, entity_id, state, transitioned_by, transitioned_at, comment) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
        id, r.entity_type, entity, r.state, r.transitioned_by ? this.userMap.get(String(r.transitioned_by)) ?? null : null, r.transitioned_at ?? new Date().toISOString(), r.comment ?? null,
      ]);
      await this.register("review_workflow_states", gid, id, true);
      count.added++;
    }
  }

  private async importMembers() {
    const count = this.count("project_members");
    const skipped: string[] = [];
    const emailOf = new Map(this.pkg.data.users.map((u) => [u.id, u.email]));
    for (const m of this.rows("project_members")) {
      const user = this.userMap.get(String(m.user_id)) ?? null;
      if (!user) {
        skipped.push(emailOf.get(String(m.user_id)) ?? String(m.user_id));
        count.skipped++;
        continue;
      }
      const exists = (await this.q(`SELECT 1 AS x FROM project_members WHERE project_id = $1 AND user_id = $2`, [this.projectId, user]))[0];
      if (exists) {
        count.unchanged++;
        continue;
      }
      // 프로젝트 안의 역할로 전체 관리자(ADMIN)는 줄 수 없다(routes/members.ts와 같은 규칙).
      const role = typeof m.role === "string" && m.role !== "ADMIN" && (USER_ROLES as readonly string[]).includes(m.role) ? m.role : null;
      await this.db.query(`INSERT INTO project_members (project_id, user_id, role, is_owner) VALUES ($1,$2,$3,$4)`, [this.projectId, user, role, false]);
      count.added++;
    }
    if (skipped.length > 0) this.warn(`이 서버에 계정이 없어 참여자로 추가하지 못한 사용자 ${skipped.length}명: ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? " …" : ""}`);
  }

  private async importAudit() {
    const count = this.count("audit_logs");
    // 같은 기록인지는 출처 id로 알아본다: 이 프로젝트에 이미 그 id로 있거나, 이전에 가져와 출처를 기억해 둔 것.
    const existing = new Set((await this.q(`SELECT id FROM audit_logs WHERE project_id = $1`, [this.projectId])).map((r) => String(r.id)));
    for (const a of this.rows("audit_logs")) {
      const gid = String(a.id ?? "");
      if (!gid || existing.has(gid) || this.byOrigin("audit_logs", gid) || typeof a.action !== "string") {
        count.unchanged++;
        continue;
      }
      // 같은 서버에 원본이 있어도 id가 겹치지 않게 새 id를 쓰고, 행위자 id는 다른 서버의 것이라 비우고 이름·역할만 남긴다.
      const id = crypto.randomUUID();
      await this.db.query(`INSERT INTO audit_logs (id, at, actor_id, actor_name, actor_role, action, target_type, target_id, project_id, detail, ip) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10)`, [
        id, a.at ?? new Date().toISOString(), a.actor_name ?? null, a.actor_role ?? null, a.action, a.target_type ?? null, a.target_id ?? null, this.projectId, importedDetail(a.detail), a.ip ?? null,
      ]);
      await this.register("audit_logs", gid, id, true);
      count.added++;
    }
  }

  /**
   * 이 서버에 이미 있는 이미지 이름을 가리키려면 그 이미지를 실제로 갖고 있어야 한다(파일에 같은 내용이 들어 있거나, 대상 프로젝트가 이미 쓰는 이미지).
   * 이름만 적은 파일로 다른 프로젝트의 이미지를 "쓰는 프로젝트"가 되어 내려받는 것을 막는다. 리비전을 넣기 전에 확인한다(넣은 뒤에는 이 프로젝트도 쓰는 것으로 잡힌다).
   */
  private async assertAssetsOwned() {
    for (const n of this.usedAssetNames()) {
      const file = path.join(ASSET_DIR, n);
      if (!fs.existsSync(file)) continue;
      const bytes = this.pkg.assets.get(n);
      const same = bytes ? bytes.equals(fs.readFileSync(file)) : (await projectsUsingAsset(n, this.db)).includes(this.projectId);
      if (!same) throw unprocessable(`이전 파일을 읽을 수 없습니다: 이미지 ${n}이 이 서버의 다른 이미지와 이름이 겹칩니다.`);
    }
  }

  private usedAssetNames(): Set<string> {
    const used = new Set<string>();
    for (const r of this.rows("content_block_revisions")) for (const n of assetNamesIn(r.payload)) used.add(n);
    return used;
  }

  private checkAssets() {
    const used = this.usedAssetNames();
    for (const n of used) {
      const onDisk = fs.existsSync(path.join(ASSET_DIR, n));
      if (this.pkg.assets.has(n)) {
        if (onDisk) this.report.assets.existing++;
        else this.report.assets.added++;
      } else if (onDisk) {
        this.report.assets.existing++;
      } else {
        this.report.assets.missing++;
        this.warn(`이미지 파일 ${n}이 이전 파일에 없습니다(그림이 비어 보일 수 있음).`);
      }
    }
  }
}

/** 이전 파일에서 온 감사 기록에는 표시(imported)를 붙인다 — 이 서버에서 생긴 기록과 구분되고, 파일은 서명되지 않아 내용을 보증할 수 없다. */
function importedDetail(detail: unknown): Record<string, unknown> {
  let d = detail;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch {
      d = { text: detail };
    }
  }
  return { ...(d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {}), imported: true };
}

/** 가져오기를 실행한다. dryRun이면 같은 코드를 실행한 뒤 모두 되돌린다(미리보기). */
/** 그림이 있던 도식을 미리 그려 둔다(가져오기 트랜잭션 밖에서 — Chrome을 기다리는 동안 DB를 잡고 있지 않게). */
async function prerenderDiagrams(pkg: ParsedPackage): Promise<DiagramCache> {
  const cache: DiagramCache = new Map();
  const rows = pkg.data.tables.content_block_revisions;
  for (const r of Array.isArray(rows) ? rows : []) {
    // 올바르지 않은 payload는 트랜잭션 안의 같은 검사에서 거절된다.
    await prepareImportedPayload((r as Row).payload, { render: true, cache }).catch(() => undefined);
  }
  return cache;
}

export async function runImport(pkg: ParsedPackage, opts: ImportOptions, dryRun: boolean): Promise<ImportReport> {
  const diagramCache = dryRun ? new Map() : await prerenderDiagrams(pkg);
  const client = await pool.connect();
  let report: ImportReport;
  try {
    await client.query("BEGIN");
    try {
      report = await new Importer(client, pkg, opts, dryRun, diagramCache).run();
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
    await client.query(dryRun ? "ROLLBACK" : "COMMIT");
  } finally {
    client.release();
  }
  if (!dryRun) {
    // 이미지는 데이터가 확정된 뒤에 저장한다(같은 이름의 파일이 있으면 그대로 둔다).
    fs.mkdirSync(ASSET_DIR, { recursive: true });
    for (const [name, bytes] of pkg.assets) {
      const file = path.join(ASSET_DIR, name);
      if (!fs.existsSync(file)) fs.writeFileSync(file, bytes, { mode: 0o640 });
    }
  }
  return report;
}

/** 같은 프로젝트에서 나온 사본(계보 id가 같은 프로젝트) 중 사용자가 합칠 수 있는 것 */
export async function relatedProjects(lineage: string, user: { id: string; role: string }) {
  const admin = user.role === "ADMIN";
  const rows = (
    await pool.query(
      `SELECT p.id, p.name FROM projects p
       WHERE (p.id::text = $1 OR p.id IN (SELECT project_id FROM entity_origins WHERE entity_type = 'projects' AND origin_id = $1))
         ${admin ? "" : "AND p.id IN (SELECT project_id FROM project_members WHERE user_id = $2 AND is_owner = $3)"}
       ORDER BY p.created_at DESC`,
      admin ? [lineage] : [lineage, user.id, true]
    )
  ).rows as { id: string; name: string }[];
  return rows;
}
