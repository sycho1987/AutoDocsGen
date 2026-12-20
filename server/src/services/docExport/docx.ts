import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { columnShares, DocBlock, ExportDoc, ExportImage, Run } from "./model";

const FONT = "맑은 고딕";
const MONO = "D2Coding";
const MAX_IMG_W = 600; // 픽셀(96dpi) — A4 여백 20mm 기준 본문 폭 안
const MAX_IMG_H = 760;

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5];

const runs = (rs: Run[], size?: number, bold?: boolean) =>
  rs.map((r) => new TextRun({ text: r.text, bold: r.bold || bold, italics: r.italic, font: r.mono ? MONO : FONT, size }));

const line = (text: string, opts: { size?: number; bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; before?: number; after?: number } = {}) =>
  new Paragraph({
    alignment: opts.align,
    spacing: { before: opts.before ?? 0, after: opts.after ?? 60 },
    children: [new TextRun({ text, font: FONT, size: opts.size, bold: opts.bold })],
  });

function imageRun(image: ExportImage): ImageRun {
  const scale = Math.min(1, MAX_IMG_W / image.width, MAX_IMG_H / image.height);
  const transformation = { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) };
  const data = image.ext === "jpg" ? image.jpg : image.png;
  return new ImageRun({ type: image.ext, data, transformation });
}

const CELL_BORDER = { style: BorderStyle.SINGLE, size: 4, color: "808080" };
const BORDERS = { top: CELL_BORDER, bottom: CELL_BORDER, left: CELL_BORDER, right: CELL_BORDER };

/** widths(%)가 없으면 칸 너비를 내용 길이에 비례해 나눈다(columnShares, 한글 내보내기와 같다). */
function tableOf(columns: string[], rows: string[][], widths?: number[]): Table {
  const shares = widths ? widths.map((w) => w / 100) : columnShares(columns, rows);
  const n = shares.length;
  const pct = (i: number) => Math.max(1, Math.floor(shares[i] * 100));
  const cell = (text: string, i: number, head: boolean) =>
    new TableCell({
      borders: BORDERS,
      width: { size: pct(i), type: WidthType.PERCENTAGE },
      shading: head ? { fill: "E7EBF0" } : undefined,
      margins: { top: 40, bottom: 40, left: 80, right: 80 },
      children: text.split("\n").map(
        (t) => new Paragraph({ alignment: head ? AlignmentType.CENTER : AlignmentType.LEFT, children: [new TextRun({ text: t, font: FONT, size: 18, bold: head })] })
      ),
    });
  const pad = (r: string[]) => Array.from({ length: n }, (_, i) => r[i] ?? "");
  const header = columns.length ? [new TableRow({ tableHeader: true, cantSplit: true, children: pad(columns).map((c, i) => cell(c, i, true)) })] : [];
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [...header, ...rows.map((r) => new TableRow({ cantSplit: true, children: pad(r).map((c, i) => cell(c, i, false)) }))],
  });
}

function blockNodes(block: DocBlock): (Paragraph | Table)[] {
  switch (block.kind) {
    case "para": {
      const indent = block.depth > 0 ? { left: 400 * block.depth, hanging: 280 } : undefined;
      const marker = block.marker ? [new TextRun({ text: `${block.marker} `, font: FONT, size: 21 })] : [];
      return [new Paragraph({ indent, spacing: { after: 80, line: 300 }, children: [...marker, ...runs(block.runs, 21)] })];
    }
    case "note":
      return [new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: block.text, font: MONO, size: 18, color: "666666" })] })];
    case "table":
      return [
        ...(block.caption ? [line(block.caption, { align: AlignmentType.CENTER, size: 20, bold: true, before: 120, after: 60 })] : []),
        tableOf(block.columns, block.rows),
        new Paragraph({ spacing: { after: 120 }, children: [] }),
      ];
    case "image":
      return [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 60 }, children: [imageRun(block.image)] }),
        line(block.caption, { align: AlignmentType.CENTER, size: 20, bold: true, after: 160 }),
      ];
  }
}

export async function buildDocx(doc: ExportDoc): Promise<Buffer> {
  const c = doc.cover;
  const center = AlignmentType.CENTER;
  const cover: Paragraph[] = [
    ...c.lines.map((t) => line(t, { align: AlignmentType.RIGHT, size: 20 })),
    line(c.system, { align: center, size: 36, bold: true, before: 1600, after: 240 }),
    line(c.device, { align: center, size: 26, after: 600 }),
    line(c.title, { align: center, size: 52, bold: true, after: 60 }),
    line(c.titleEn, { align: center, size: 24, after: 60 }),
    line(c.version, { align: center, size: 28, after: 400 }),
    ...(c.image
      ? [new Paragraph({ alignment: center, spacing: { after: 400 }, children: [imageRun(c.image)] })]
      : [line("< 장비형상 표시 >", { align: center, size: 22, after: 400 })]),
    line(c.date, { align: center, size: 26, before: 400, after: 120 }),
    line(c.org || "(기관명 미지정)", { align: center, size: 34, bold: true }),
  ];

  const warning: (Paragraph | Table)[] = [
    new Paragraph({ children: [new PageBreak()] }),
    line("경 고", { align: center, size: 48, bold: true, before: 1200, after: 400 }),
    line("본 책자를 취급함에 있어 다음사항을 유의하시기 바랍니다.", { size: 22, after: 160 }),
    line("○ 목적 이외의 불필요한 제공을 금함", { size: 22 }),
    line("○ 발행권자의 승인 없이 복제, 복사 및 인용을 금함", { size: 22, after: 1200 }),
    ...doc.signerLines.map((t) => line(t, { size: 22, after: 160 })),
  ];

  const history: (Paragraph | Table)[] = [
    new Paragraph({ children: [new PageBreak()] }),
    line("제·개정 이력서", { align: center, size: 36, bold: true, after: 240 }),
    tableOf(["제·개정 일자", "버전번호", "개정내용", "관련근거"], doc.history.length ? doc.history : [["", "", "", ""]], [22, 13, 37, 28]),
  ];

  const toc: Paragraph[] = [
    new Paragraph({ children: [new PageBreak()] }),
    line("목 차", { align: center, size: 36, bold: true, after: 240 }),
    ...doc.toc.map(
      (t) =>
        new Paragraph({
          indent: { left: 300 * (Math.min(t.level, 5) - 1) },
          spacing: { after: 40 },
          children: [new TextRun({ text: `${t.no} ${t.title}`, font: FONT, size: t.level === 1 ? 22 : 20, bold: t.level === 1 })],
        })
    ),
  ];

  const body: (Paragraph | Table)[] = [];
  for (const chapter of doc.chapters) {
    chapter.sections.forEach((s, i) => {
      body.push(
        new Paragraph({
          heading: HEADINGS[Math.min(s.level, 5) - 1],
          pageBreakBefore: i === 0,
          spacing: { before: s.level === 1 ? 0 : 240, after: 120 },
          children: [new TextRun({ text: `${s.no} ${s.title}`, font: FONT, bold: true, size: s.level === 1 ? 32 : s.level === 2 ? 26 : 23, color: "000000" })],
        })
      );
      for (const b of s.blocks) body.push(...blockNodes(b));
    });
  }

  const header = new Header({
    children: [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "808080", space: 2 } }, children: [new TextRun({ text: doc.headerTitle, font: FONT, size: 18 })] })],
  });
  const footer = new Footer({
    children: [new Paragraph({ alignment: center, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18 })] })],
  });

  const document = new Document({
    title: doc.title,
    creator: "AutoDocsGen",
    styles: { default: { document: { run: { font: FONT, size: 21 } } } },
    sections: [
      { properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, children: cover },
      { properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } }, headers: { default: header }, footers: { default: footer }, children: [...warning, ...history, ...toc, ...body] },
    ],
  });
  return Packer.toBuffer(document);
}
