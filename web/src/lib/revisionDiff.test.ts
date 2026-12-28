import { describe, expect, it } from "vitest";
import { diffTable, diffText } from "./revisionDiff";

const join = (parts: { kind: string; text: string }[], skip: string) => parts.filter((p) => p.kind !== skip).map((p) => p.text).join("");

describe("이전 내용 비교(lib/revisionDiff)", () => {
  it("글: 바뀐 어절만 표시하고, 빼고 이으면 양쪽 원문이 된다", () => {
    const now = "체계는 1초 안에\n응답한다. 끝";
    const old = "체계는 2초 안에\n응답한다.";
    const d = diffText(now, old);
    expect(d.filter((p) => p.kind === "del").map((p) => p.text)).toEqual(["1초", " 끝"]);
    expect(d.filter((p) => p.kind === "add").map((p) => p.text)).toEqual(["2초"]);
    expect(join(d, "add")).toBe(now);
    expect(join(d, "del")).toBe(old);
  });

  it("글: 같으면 표시할 것이 없고, 빈 글과도 비교한다", () => {
    expect(diffText("같은 글", "같은 글")).toEqual([{ kind: "same", text: "같은 글" }]);
    expect(diffText("", "새 글")).toEqual([{ kind: "add", text: "새 글" }]);
    expect(diffText("", "")).toEqual([]);
  });

  it("글: 아주 길고 모두 다르면 통째로 바뀐 것으로 본다(멈추지 않는다)", () => {
    const long = (x: string) => Array.from({ length: 5000 }, (_, i) => `${x}${i}`).join(" ");
    const d = diffText(long("가"), long("나"));
    expect(join(d, "add")).toBe(long("가"));
    expect(join(d, "del")).toBe(long("나"));
  });

  it("표: 바뀐 칸, 없어지는 행, 생기는 행을 가른다", () => {
    const columns = ["식별자", "명칭"];
    const d = diffTable({ columns, rows: [["A", "하나"], ["B", "둘"], ["D", "넷"]] }, { columns, rows: [["A", "하나"], ["B", "두번째"], ["C", "셋"], ["D", "넷"]] });
    expect(d.rows.map((r) => r.kind)).toEqual(["same", "change", "add", "same"]);
    expect(d.rows[1].cells).toEqual([[{ kind: "same", text: "B" }], [{ kind: "del", text: "둘" }, { kind: "add", text: "두번째" }]]);
  });

  it("표: 열이 늘거나 줄어도 다른 칸이 같은 행은 그대로로 본다", () => {
    const d = diffTable({ columns: ["이름", "비고"], rows: [["A", "x"]] }, { columns: ["이름", "단위"], rows: [["A", "m"]] });
    expect(d.columns).toEqual([{ kind: "same", name: "이름" }, { kind: "del", name: "비고" }, { kind: "add", name: "단위" }]);
    expect(d.rows).toEqual([{ kind: "same", cells: [[{ kind: "same", text: "A" }], [{ kind: "del", text: "x" }], [{ kind: "add", text: "m" }]] }]);
  });

  it("표: 짧은 행과 빈 표도 비교한다", () => {
    expect(diffTable({ columns: ["a", "b"], rows: [["1"]] }, { columns: [], rows: [] }).rows).toEqual([{ kind: "del", cells: [[{ kind: "del", text: "1" }], []] }]);
  });
});
