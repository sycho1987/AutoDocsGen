import crypto from "crypto";
import JSZip from "jszip";
import { unprocessable } from "../../http";
import { runReader } from "../readerThread";
import { sniffImage } from "../uploads";
import { FORMAT_NAME, FORMAT_VERSION, LIMITS, PROJECT_TEXT_LIMITS, Row } from "./spec";
import type { ParsedPackage } from "./types";

// 이전 파일(zip)을 읽고 구조·크기·무결성을 검증한다. 파일 내용은 신뢰하지 않는다.

const sha256 = (data: Buffer | string) => crypto.createHash("sha256").update(data).digest("hex");
const ASSET_FILE = /^assets\/((?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|gif|webp))|[0-9a-f]{32})$/;

const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

/** zip을 읽고 구조·크기·무결성을 검증한다. 파일 내용은 신뢰하지 않는다. */
export async function parsePackage(buffer: Buffer): Promise<ParsedPackage> {
  const bad = (msg: string) => unprocessable(`이전 파일을 읽을 수 없습니다: ${msg}`);
  if (buffer.length > LIMITS.maxFileBytes) throw bad("파일이 너무 큽니다.");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw bad("zip 파일이 아니거나 손상되었습니다.");
  }
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  if (names.length > LIMITS.maxEntries) throw bad("파일 개수가 너무 많습니다.");
  let total = 0;
  for (const n of names) {
    const size = (zip.files[n] as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    total += typeof size === "number" ? size : 0;
    if (total > LIMITS.maxUncompressedBytes) throw bad("압축을 풀면 너무 큽니다.");
  }
  // 헤더의 선언 크기는 위조될 수 있으므로 실제로 풀린 바이트를 세어 전체 한도를 넘으면 중단한다(zip 폭탄 방어).
  let inflated = 0;
  const text = (name: string) =>
    new Promise<Buffer>((resolve, reject) => {
      const f = zip.file(name);
      if (!f) return reject(bad(`${name}가 없습니다.`));
      const chunks: Buffer[] = [];
      const stream = f.nodeStream("nodebuffer");
      stream.on("data", (c: Buffer) => {
        inflated += c.length;
        if (inflated > LIMITS.maxUncompressedBytes) {
          stream.pause();
          reject(bad("압축을 풀면 너무 큽니다."));
          return;
        }
        chunks.push(c);
      });
      stream.on("end", () => resolve(Buffer.concat(chunks)));
      stream.on("error", () => reject(bad(`${name}을 읽을 수 없습니다(손상).`)));
    });
  const manifestBuf = await text("manifest.json");
  let manifest: ParsedPackage["manifest"];
  try {
    manifest = JSON.parse(manifestBuf.toString("utf8"));
  } catch {
    throw bad("manifest.json이 올바르지 않습니다.");
  }
  if (!isObj(manifest) || manifest.format !== FORMAT_NAME) throw bad("AutoDocsGen 프로젝트 이전 파일이 아닙니다.");
  if (typeof manifest.formatVersion !== "number" || manifest.formatVersion > FORMAT_VERSION)
    throw bad(`이 서버(형식 ${FORMAT_VERSION})보다 새로운 형식(${String(manifest.formatVersion)})입니다. 서버를 최신으로 갱신하세요.`);
  if (!isObj(manifest.files) || !manifest.files["data.json"]) throw bad("manifest.json에 data.json 정보가 없습니다.");

  const dataBuf = await text("data.json");
  if (sha256(dataBuf) !== manifest.files["data.json"].sha256) throw bad("data.json이 손상되었습니다(SHA-256 불일치).");
  // 작은 객체를 수없이 넣으면 압축은 작아도 해석할 때 서버 메모리를 다 쓰므로, 한도가 있는 스레드에서 읽는다.
  const data = (await runReader("parseJson", "이전 파일을 읽을 수 없습니다: 데이터가 너무 큽니다.", dataBuf)) as ParsedPackage["data"];
  if (!isObj(data) || !isObj(data.project) || typeof data.project.id !== "string" || !data.project.id || data.project.id.length > LIMITS.maxIdLength) throw bad("data.json이 올바르지 않습니다(프로젝트 정보 없음).");
  for (const [col, max] of Object.entries(PROJECT_TEXT_LIMITS)) {
    const v = data.project[col];
    if (v != null && (typeof v !== "string" || v.length > max)) throw bad(`프로젝트 정보(${col})가 글자가 아니거나 ${max}자를 넘습니다.`);
  }
  if (!isObj(data.tables)) throw bad("데이터 표가 없습니다.");
  data.users = Array.isArray(data.users) ? data.users.filter((u) => isObj(u) && typeof u.id === "string" && typeof u.email === "string") : [];
  data.organizations = Array.isArray(data.organizations) ? data.organizations.filter((o) => isObj(o) && typeof o.id === "string" && typeof o.name === "string") : [];
  for (const [table, rows] of Object.entries(data.tables)) {
    if (!Array.isArray(rows) || rows.length > LIMITS.maxRowsPerEntity) throw bad(`${table} 표가 올바르지 않거나 너무 큽니다.`);
    for (const r of rows) if (!isObj(r)) throw bad(`${table} 표에 올바르지 않은 행이 있습니다.`);
  }

  const assets = new Map<string, Buffer>();
  for (const n of names) {
    if (n === "manifest.json" || n === "data.json") continue;
    const m = ASSET_FILE.exec(n);
    if (!m) continue; // 알 수 없는 파일은 무시한다(저장하지 않는다)
    const bytes = await text(n);
    const meta = manifest.files[n];
    if (!meta || sha256(bytes) !== meta.sha256) throw bad(`${n}이 손상되었습니다(SHA-256 불일치).`);
    if (!sniffImage(bytes)) throw bad(`${n}이 이미지가 아닙니다.`);
    assets.set(m[1], bytes);
  }
  return { manifest, data, assets };
}
