// SDD 함수설명 표(서버 unitSections.ts의 FUNC_TABLE과 같은 머리글)
const COLUMNS = ["구분", "형식(반환값)", "이름", "기능"];
export const isFunctionTable = (columns: string[]) => columns.length === COLUMNS.length && columns.every((c, i) => c === COLUMNS[i]);

/** 코드에서 뽑은 행을 표에 더한다: 양식의 빈 예시(〔 〕) 행은 빼고, 이름이 같은 행은 형식을 맞추고 빈 설명만 채운다. */
export function mergeFunctionRows(rows: string[][], found: string[][]): string[][] {
  const out = rows.filter((r) => r.some((c) => c.trim()) && !r.some((c) => /〔[^〕]*〕/.test(c) && /〔(변수명|함수명)/.test(r[2] ?? ""))).map((r) => [...r]);
  const at = new Map(out.map((r, i) => [`${r[0]}:${r[2]}`, i]));
  for (const f of found) {
    const i = at.get(`${f[0]}:${f[2]}`);
    if (i === undefined) out.push(f);
    else out[i] = [f[0], f[1], f[2], out[i][3].trim() || f[3]];
  }
  return out;
}
