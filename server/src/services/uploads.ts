import crypto from "crypto";
import type { Request, RequestHandler, Response } from "express";
import fs from "fs";
import JSZip from "jszip";
import multer from "multer";
import os from "os";
import path from "path";
import { unprocessable } from "../http";

// 업로드·내보내기 파일의 저장과 검증.
//  - 이미지: 메모리로 받아 파일 내용(시그니처)으로 PNG/JPEG/GIF/WEBP만 허용하고, 무작위 이름으로 uploads/assets에 저장한다.
//    SVG·HTML처럼 스크립트가 들어갈 수 있는 형식은 받지 않는다. 확장자·MIME은 사용자가 정할 수 있으므로 믿지 않는다.
//  - 엑셀: 임시 폴더에 받아 읽은 뒤 바로 지운다(예전에는 uploads에 그대로 남았다).
//  - 어느 파일도 정적으로 공개하지 않는다. 이미지는 로그인·프로젝트 참여 확인을 거치는 /api/v1/assets/:name 으로만 내려간다(routes/assets.ts).

// 업로드 폴더. 시험·화면 시험·매뉴얼 캡처는 UPLOAD_DIR 환경변수로 임시 폴더를 쓴다(실제 업로드 폴더에 시험 파일이 쌓이지 않도록).
export const UPLOAD_DIR = process.env.UPLOAD_DIR ?? path.join(__dirname, "..", "..", "uploads");
export const ASSET_DIR = path.join(UPLOAD_DIR, "assets");
export const EXPORT_DIR = path.join(UPLOAD_DIR, "exports");
const TMP_DIR = path.join(os.tmpdir(), "autodocsgen-uploads");

for (const dir of [ASSET_DIR, EXPORT_DIR, TMP_DIR]) fs.mkdirSync(dir, { recursive: true });

const MAX_BYTES = 10 * 1024 * 1024;
/** 글자 칸의 수와 크기도 제한한다(multer의 기본은 무제한이라 요청 하나로 메모리를 다 쓸 수 있다). */
export const uploadLimits = (fileSize: number, files = 1, fieldSize = 1024 * 1024) => ({ fileSize, files, fieldSize, fields: 10, parts: files + 10 });
export const imageUpload = multer({ storage: multer.memoryStorage(), limits: uploadLimits(MAX_BYTES) });
export const sheetUpload = multer({ dest: TMP_DIR, limits: uploadLimits(MAX_BYTES) });

/** 라우트 안에서 파일을 받는다. 큰 파일은 "한 사람이 한 번에 하나" 확인(createExclusive) 안에서 받아야 여러 개가 메모리에 쌓이지 않는다. */
export const receive = (upload: RequestHandler, req: Request, res: Response): Promise<void> =>
  new Promise((resolve, reject) => void upload(req, res, (err?: unknown) => (err ? reject(err) : resolve())));

export interface ImageType {
  ext: "png" | "jpg" | "gif" | "webp";
  mime: string;
}

/** 파일 내용의 앞부분(매직 넘버)으로 이미지 종류를 알아낸다. 허용 형식이 아니면 null. */
export function sniffImage(buf: Buffer): ImageType | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", mime: "image/png" };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (buf.length >= 6 && ["GIF87a", "GIF89a"].includes(buf.subarray(0, 6).toString("latin1"))) return { ext: "gif", mime: "image/gif" };
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return { ext: "webp", mime: "image/webp" };
  return null;
}

/** 업로드된 이미지를 검증해 저장하고 payload.assetUrl 에 넣을 경로(/assets/이름)를 돌려준다. */
export function saveImage(buf: Buffer): string {
  const type = sniffImage(buf);
  if (!type) throw unprocessable("PNG, JPEG, GIF, WEBP 이미지만 올릴 수 있습니다.");
  const name = `${crypto.randomUUID()}.${type.ext}`;
  fs.writeFileSync(path.join(ASSET_DIR, name), buf, { mode: 0o640 });
  return `/assets/${name}`;
}

// assetUrl 형식: 새 파일은 /assets/<uuid>.<ext>, 예전 파일은 /uploads/<32자리 16진수>
const ASSET_NAME = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|gif|webp)|[0-9a-f]{32})$/;

/** assetUrl에서 안전한 파일 이름만 꺼낸다. 형식이 맞지 않으면 null(경로 조작·외부 주소 차단). */
export function assetNameOf(assetUrl: unknown): string | null {
  if (typeof assetUrl !== "string") return null;
  const m = /^\/(?:assets|uploads)\/([^/?#]+)$/.exec(assetUrl);
  return m && ASSET_NAME.test(m[1]) ? m[1] : null;
}

export function assetPathOf(name: string): string | null {
  if (!ASSET_NAME.test(name)) return null;
  for (const dir of [ASSET_DIR, UPLOAD_DIR]) {
    const file = path.join(dir, name);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

/** 이미지 파일을 읽어 종류와 함께 돌려준다(없거나 이미지가 아니면 null). */
export function readAsset(name: string): { data: Buffer; type: ImageType } | null {
  const file = assetPathOf(name);
  if (!file) return null;
  const data = fs.readFileSync(file);
  const type = sniffImage(data);
  return type ? { data, type } : null;
}

/** PDF·미리보기·발표자료에 넣을 data URI. 형식이 맞지 않거나 파일이 없으면 빈 문자열. */
export function assetDataUri(assetUrl: unknown): string {
  const name = assetNameOf(assetUrl);
  const asset = name ? readAsset(name) : null;
  return asset ? `data:${asset.type.mime};base64,${asset.data.toString("base64")}` : "";
}

/** payload.assetUrl 이 있으면 우리가 발급한 형식인지 확인한다(임의의 주소·경로를 저장하지 못하게). */
export function assertValidAssetUrl(payload: unknown): void {
  const url = payload && typeof payload === "object" ? (payload as { assetUrl?: unknown }).assetUrl : undefined;
  if (url !== undefined && !assetNameOf(url)) throw unprocessable("assetUrl 형식이 올바르지 않습니다(업로드한 이미지만 쓸 수 있습니다).");
}

// 엑셀(zip)을 풀었을 때의 한도. 10MB 파일도 압축률이 높으면 수 GB가 될 수 있어(zip 폭탄), 읽기 전에 실제로 풀어 보며 센다.
const MAX_SHEET_UNCOMPRESSED = 100 * 1024 * 1024;
const MAX_SHEET_ENTRIES = 2000;
async function assertSpreadsheetSize(filePath: string): Promise<void> {
  const tooBig = () => unprocessable("엑셀 파일이 너무 큽니다(압축을 풀면 100MB를 넘습니다).");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(await fs.promises.readFile(filePath));
  } catch {
    throw unprocessable("엑셀(.xlsx) 파일을 읽을 수 없습니다.");
  }
  const files = Object.values(zip.files).filter((f) => !f.dir);
  if (files.length > MAX_SHEET_ENTRIES) throw tooBig();
  let total = 0;
  for (const f of files) {
    await new Promise<void>((resolve, reject) => {
      const stream = f.nodeStream("nodebuffer");
      stream.on("data", (c: Buffer) => {
        total += c.length;
        if (total > MAX_SHEET_UNCOMPRESSED) {
          stream.pause();
          reject(tooBig());
        }
      });
      stream.on("end", () => resolve());
      stream.on("error", () => reject(unprocessable("엑셀(.xlsx) 파일을 읽을 수 없습니다(손상).")));
    });
  }
}

/** 엑셀(.xlsx)은 zip이므로 시그니처를 확인한 뒤 처리하고, 처리가 끝나면 임시 파일을 지운다. */
export async function withSpreadsheet<T>(file: Express.Multer.File | undefined, fn: (filePath: string) => Promise<T>): Promise<T> {
  if (!file) throw unprocessable("file is required");
  try {
    const head = Buffer.alloc(4);
    const fd = fs.openSync(file.path, "r");
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    if (head[0] !== 0x50 || head[1] !== 0x4b) throw unprocessable("엑셀(.xlsx) 파일만 올릴 수 있습니다.");
    await assertSpreadsheetSize(file.path);
    return await fn(file.path);
  } finally {
    fs.rm(file.path, { force: true }, () => {});
  }
}

/** 오래된 내보내기 PDF를 지운다(기본 24시간). */
export function cleanupExports(maxAgeMs = 24 * 60 * 60 * 1000) {
  const cutoff = Date.now() - maxAgeMs;
  for (const name of fs.readdirSync(EXPORT_DIR)) {
    const file = path.join(EXPORT_DIR, name);
    try {
      if (fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { force: true });
    } catch {
      /* 다른 요청이 먼저 지웠을 수 있다 */
    }
  }
}
