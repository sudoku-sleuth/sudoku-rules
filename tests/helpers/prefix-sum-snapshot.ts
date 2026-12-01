import { compileCase, evaluate, normalise, type BoardContext, type Cell } from "../../src";

/**
 * Small declarations in every stop mode, used to pin what a prefix sum means. Each entry is read on a one-by-four board over the
 * symbols 1 to 3; a snapshot records the canonical normal form and the verdict of the page's published formula on every assignment.
 */
export interface SnapshotEntry { name: string; params: string; givens?: { cell: Cell; digit: number }[] }
export const symbols = [1, 2, 3];
export const cells: Cell[] = ["r1c1", "r1c2", "r1c3", "r1c4"];
export const line = cells.join("-");
export const entries: SnapshotEntry[] = [
  { name: "target", params: 'stop "target" target 2 total 4' },
  { name: "target included", params: 'stop "target" target 3 total 3 include true' },
  { name: "target empty prefix", params: 'stop "target" target 2 total 0' },
  { name: "target on values", params: 'stop "target" target 1 total 3 channel "V"' },
  { name: "target above the alphabet on values", params: 'stop "target" target 6 total 3 channel "V"' },
  { name: "target absent", params: 'stop "target" total 3' },
  { name: "crust", params: 'stop "crust" crusts [1,3] total 3' },
  { name: "crust included", params: 'stop "crust" crusts [2] total 4 include true' },
  { name: "crust empty prefix", params: 'stop "crust" crusts [1] total 0' },
  { name: "given", params: 'stop "given" total 3', givens: [{ cell: "r1c3", digit: 2 }] },
  { name: "given included", params: 'stop "given" total 5 include true', givens: [{ cell: "r1c2", digit: 1 }] },
  { name: "given absent", params: 'stop "given" total 2' },
];

const header = "---\nformat: open-rules\ntitle: Synthetic\nsetter: Example\nsource: \"\"\ncase: \"\"\nlibrary: https://rules.sudoku-sleuth.com/\nstatus: read\n";
const body = (rules: string) => `\n\`\`\`rules\n${rules}\n\`\`\``;
export const boardFor = (entry: SnapshotEntry): BoardContext => ({ rows: 1, cols: 4, activeCells: cells, alphabet: symbols, regions: [cells], givens: entry.givens });
export const declaration = (entry: SnapshotEntry, extra = "") => `prefix-sum ${line} ${entry.params}${extra}`;

export function snapshot(entry: SnapshotEntry, extra = "") {
  const text = declaration(entry, extra);
  const r = normalise({ file: "synthetic.rules.md", text: `${header}---\n${body(text)}` }, boardFor(entry));
  const givens = entry.givens ? `, givens: [${entry.givens.map(g => `{cell: ${g.cell}, digit: ${g.digit}}`).join(", ")}]` : "";
  const compiled = compileCase({ file: "example.md", text: `${header}board: {rows: 1, cols: 4, symbols: [${symbols}], regions: [[${cells.join(", ")}]]${givens}}\n---${body(text)}` });
  const rule = { ...compiled.value!.rules[0], finite: undefined };
  let verdicts = "", count = 0;
  const walk = (index: number, digits: Record<string, number>) => {
    if (index === cells.length) {
      const cell = cells[count++ % cells.length];
      const moved = { ...digits, [cell]: symbols[(symbols.indexOf(digits[cell]) + 1) % symbols.length] };
      verdicts += (evaluate(rule, { digits, values: digits }).status === "holds" ? 1 : 0) + (evaluate(rule, { digits, values: moved }).status === "holds" ? 2 : 0);
      return;
    }
    for (const x of symbols) walk(index + 1, { ...digits, [cells[index]]: x });
  };
  walk(0, {});
  return { status: r.status, issues: r.issues, coverage: r.normalForm?.coverage, solution: r.normalForm?.solution, diagnostics: compiled.diagnostics.filter(x => !x.code.startsWith("W_")), verdicts };
}
