import { beforeAll, expect, test } from "bun:test";
import { stringify } from "yaml";
import { compare, compileCase, evaluate, normalise, type BoardContext, type Cell, type Formula } from "../../src";
import { entries, snapshot, boardFor, declaration } from "../helpers/prefix-sum-snapshot";
import pinned from "../fixtures/prefix-sum-first-forms.json";

const header = "---\nformat: open-rules\ntitle: Synthetic\nsetter: Example\nsource: \"\"\ncase: \"\"\nlibrary: https://rules.sudoku-sleuth.com/\nstatus: read\n";
const body = (rules: string) => `\n\`\`\`rules\n${rules}\n\`\`\``;
const gridCells = (n: number): Cell[] => Array.from({ length: n }, (_, i) => `r1c${i + 1}` as Cell);
const row = (n: number, alphabet = [1, 2, 3, 4, 5, 6, 7, 8, 9]): BoardContext => ({ rows: 1, cols: n, activeCells: gridCells(n), alphabet, regions: [gridCells(n)] });
const line = (n: number) => gridCells(n).join("-");
const ps = (n: number, params: string) => `prefix-sum ${line(n)} ${params}`;
const at = (...v: number[]) => Object.fromEntries(v.map((x, i) => [`r1c${i + 1}`, x]));
const nf = (rules: string, board: BoardContext, defs = "") => normalise({ file: "synthetic.rules.md", text: `${header}---\n\n${defs}${body(rules)}` }, board);

function holds(f: Formula, v: Record<string, number>, w: Record<string, number> = v): boolean {
  const read = (channel: string, c: string) => channel === "V" ? w[c] : v[c];
  switch (f.op) {
    case "All": return f.children.every(x => holds(x, v, w));
    case "Any": return f.children.some(x => holds(x, v, w));
    case "Not": return !holds(f.child, v, w);
    case "Pair": return f.table.some(([x, y]) => x === read(f.channel, f.cells[0]) && y === read(f.channel, f.cells[1]));
    case "Allowed": return f.values.includes(read(f.channel, f.cell));
    case "Distinct": return new Set(f.cells.map(c => read(f.channel, c))).size === f.cells.length;
    case "CountAtLeast": return f.cells.filter(c => v[c] === f.digit).length >= f.count;
    case "SumEqual": return f.left.reduce((n, c) => n + BigInt(read(f.channel, c)), 0n) === f.right.reduce((n, c) => n + BigInt(read(f.channel, c)), 0n);
    case "SumTotal": return f.cells.reduce((n, c) => n + BigInt(read(f.channel, c)), 0n) === BigInt(f.total);
  }
}
function form(rules: string, board: BoardContext) { const r = nf(rules, board); expect(r.issues).toEqual([]); expect(r.status).toBe("complete"); return r.normalForm!.solution; }

/**
 * One rule on a one-by-n board of the symbols 1 to 9. The verdict is the lowered formula's, which must equal the verdict of the page's
 * published formula (the public evaluator with the lowering removed) on the digits and the effective values given.
 */
function rule(n: number, params: string) {
  const text = ps(n, params);
  const compiled = compileCase({ file: "example.md", text: `${header}board: {rows: 1, cols: ${n}, symbols: [1,2,3,4,5,6,7,8,9], regions: [[${gridCells(n).join(", ")}]]}\n---${body(text)}` });
  expect(compiled.diagnostics.filter(x => !x.code.startsWith("W_"))).toEqual([]);
  const compiledRule = compiled.value!.rules[0];
  expect(compiledRule.finite).toBeDefined();
  return (digits: number[], values: number[] = digits) => {
    const lowered = holds(compiledRule.finite!, at(...digits), at(...values));
    const published = evaluate({ ...compiledRule, finite: undefined }, { digits: at(...digits), values: at(...values) }).status === "holds";
    expect([text, digits, values, lowered]).toEqual([text, digits, values, published]);
    return lowered;
  };
}

function withoutSpans(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutSpans);
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).filter(([k]) => k !== "span").map(([k, v]) => [k, withoutSpans(v)]));
  return x;
}

beforeAll(() => { nf(ps(3, 'stop "target" target 3 total 5'), row(3)); });

test("a prefix sum with no occurrence, or occurrence first, keeps its normal form and its verdicts", () => {
  for (const entry of entries) {
    const expected = (pinned as Record<string, unknown>)[entry.name];
    expect([entry.name, snapshot(entry)]).toEqual([entry.name, JSON.parse(JSON.stringify(expected))]);
    // Writing the setting lengthens the declaration, so only the source positions may move.
    expect([entry.name, withoutSpans(snapshot(entry, ' occurrence "first"'))]).toEqual([entry.name, withoutSpans(JSON.parse(JSON.stringify(expected)))]);
  }
  expect(entries.map(e => e.params.match(/stop "(\w+)"/)![1]).filter((s, i, all) => all.indexOf(s) === i).sort()).toEqual(["crust", "given", "target"]);
});

test("the pinned declarations compare equal with and without occurrence first", () => {
  for (const entry of entries) {
    const board = boardFor(entry);
    const plain = nf(declaration(entry), board), first = nf(declaration(entry, ' occurrence "first"'), board);
    expect(compare(plain, first).status).toBe("equivalent");
  }
});

test("occurrence takes first or any only", () => {
  for (const bad of ['occurrence "second"', "occurrence 1", "occurrence true"]) expect(nf(ps(3, `stop "target" target 3 total 5 ${bad}`), row(3)).status).toBe("invalid");
  for (const good of ['occurrence "first"', 'occurrence "any"']) expect(nf(ps(3, `stop "target" target 3 total 5 ${good}`), row(3)).status).toBe("complete");
});

test("first stops at the first stopping number and any accepts a later one", () => {
  const first = rule(4, 'stop "target" target 5 total 1 occurrence "first"'), any = rule(4, 'stop "target" target 5 total 1 occurrence "any"');
  // The digits 1,5,3,5 stop at 5 twice: the prefixes total 1 and 9.
  expect(first([1, 5, 3, 5])).toBe(true);
  expect(any([1, 5, 3, 5])).toBe(true);
  const first9 = rule(4, 'stop "target" target 5 total 9 occurrence "first"'), any9 = rule(4, 'stop "target" target 5 total 9 occurrence "any"');
  expect(first9([1, 5, 3, 5])).toBe(false);
  expect(any9([1, 5, 3, 5])).toBe(true);
  expect(any9([1, 5, 3, 4])).toBe(false);
  // The normal forms differ, and the two rules are not the same rule.
  const board = row(4);
  const a = nf(ps(4, 'stop "target" target 5 total 9'), board), b = nf(ps(4, 'stop "target" target 5 total 9 occurrence "any"'), board);
  expect(compare(a, b).status).not.toBe("equivalent");
  expect(holds(a.normalForm!.solution, at(1, 5, 3, 5))).toBe(false);
  expect(holds(b.normalForm!.solution, at(1, 5, 3, 5))).toBe(true);
});

test("crust and given stops read any stopping cell too", () => {
  const crust = rule(4, 'stop "crust" crusts [1,5] total 9 occurrence "any"');
  expect(crust([1, 5, 3, 5])).toBe(true);
  expect(rule(4, 'stop "crust" crusts [1,5] total 9')([1, 5, 3, 5])).toBe(false);
  const board: BoardContext = { ...row(4), givens: [{ cell: "r1c2", digit: 5 }, { cell: "r1c4", digit: 5 }] };
  const f = form(ps(4, 'stop "given" total 9 occurrence "any"'), board), g = form(ps(4, 'stop "given" total 9'), board);
  expect(holds(f, at(1, 5, 3, 5))).toBe(true);
  expect(holds(g, at(1, 5, 3, 5))).toBe(false);
  expect(holds(g, at(9, 5, 3, 5))).toBe(true);
});

test("on the value channel first and any differ although no printed digit repeats", () => {
  // The digits 1,2,3,4 are all different, yet the cells with digits 2 and 4 both read the value 5 (mapped values).
  const digits = [1, 2, 3, 4], values = [1, 5, 3, 5];
  const first = rule(4, 'stop "target" target 5 total 9 channel "V" occurrence "first"'), any = rule(4, 'stop "target" target 5 total 9 channel "V" occurrence "any"');
  expect(first(digits, values)).toBe(false);
  expect(any(digits, values)).toBe(true);
  expect(rule(4, 'stop "target" target 5 total 1 channel "V" occurrence "first"')(digits, values)).toBe(true);
  expect(rule(4, 'stop "target" target 5 total 1 channel "V" occurrence "any"')(digits, values)).toBe(true);
});

test("on printed digits a complete line gives first and any the same stopping cell", () => {
  // A permutation holds each printed digit once, so there is one candidate stopping cell and both settings read it.
  const perms = (xs: number[]): number[][] => xs.length < 2 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p]));
  let checked = 0;
  for (const include of ["", " include true"]) for (const target of [1, 2, 3, 4]) for (const total of [0, 1, 2, 3, 4, 5, 6, 7, 10]) {
    const first = rule(4, `stop "target" target ${target} total ${total}${include} occurrence "first"`), any = rule(4, `stop "target" target ${target} total ${total}${include} occurrence "any"`);
    for (const p of perms([1, 2, 3, 4])) { expect(any(p)).toBe(first(p)); checked++; }
  }
  expect(checked).toBeGreaterThan(500);
  // The same for crust digits that are each present once, and for effective values that are all different.
  const crustFirst = rule(4, 'stop "crust" crusts [2] total 4 occurrence "first"'), crustAny = rule(4, 'stop "crust" crusts [2] total 4 occurrence "any"');
  for (const p of perms([1, 2, 3, 4])) expect(crustAny(p)).toBe(crustFirst(p));
  const vFirst = rule(4, 'stop "target" target 6 total 4 channel "V" occurrence "first"'), vAny = rule(4, 'stop "target" target 6 total 4 channel "V" occurrence "any"');
  for (const p of perms([1, 2, 3, 4])) { const values = p.map(x => x + 4); expect(vAny(p, values)).toBe(vFirst(p, values)); }
});

test("occurrence any reads printed digits or effective values as the channel says", () => {
  const digits = [1, 5, 3, 5], values = [2, 7, 3, 7];
  // The same rule on D stops at the printed 5s; on V it stops at the effective 5s, of which there are none here.
  expect(rule(4, 'stop "target" target 5 total 9 occurrence "any"')(digits, values)).toBe(true);
  expect(rule(4, 'stop "target" target 5 total 9 channel "V" occurrence "any"')(digits, values)).toBe(false);
  expect(rule(4, 'stop "target" target 7 total 12 channel "V" occurrence "any"')(digits, values)).toBe(true);
  expect(rule(4, 'stop "target" target 7 total 12 occurrence "any"')(digits, values)).toBe(false);
  // The sum is read on the channel too: 2+7+3 = 12 on values, 1+5+3 = 9 on digits.
  expect(rule(4, 'stop "target" target 7 total 9 channel "V" occurrence "any"')(digits, values)).toBe(false);
  // A crust stop always reads printed digits, whatever the channel of the sum.
  expect(rule(4, 'stop "crust" crusts [5] total 12 channel "V" occurrence "any"')(digits, values)).toBe(true);
  expect(rule(4, 'stop "crust" crusts [7] total 12 channel "V" occurrence "any"')(digits, values)).toBe(false);
});

test("both settings compare the exact sum, so a fractional prefix total is not rounded", () => {
  // The cells read 1.5, 1 and 3 on the value channel; the prefix before the 3 sums to 2.5.
  const digits = at(1, 2, 3), values = { r1c1: 1.5, r1c2: 1, r1c3: 3 };
  for (const occurrence of ["first", "any"]) for (const [total, expected] of [[2, false], [2.5, true], [3, false]] as const) {
    const text = ps(3, `stop "target" target 3 total ${total} channel "V" occurrence "${occurrence}"`);
    const compiled = compileCase({ file: "example.md", text: `${header}board: {rows: 1, cols: 3, symbols: [1,2,3], regions: [[r1c1, r1c2, r1c3]]}\n---${body(text)}` });
    const compiledRule = compiled.value!.rules[0];
    const published = evaluate({ ...compiledRule, finite: undefined }, { digits, values }).status === "holds";
    const evaluated = evaluate(compiledRule, { digits, values }).status === "holds";
    expect([text, "published", published]).toEqual([text, "published", expected]);
    expect([text, "evaluator", evaluated]).toEqual([text, "evaluator", expected]);
  }
});

test("including the stopping cell changes what any accepts", () => {
  const out = rule(4, 'stop "target" target 5 total 9 occurrence "any"'), inc = rule(4, 'stop "target" target 5 total 9 include true occurrence "any"');
  expect(out([1, 5, 3, 5])).toBe(true);
  expect(inc([1, 5, 3, 5])).toBe(false);
  expect(inc([2, 2, 5, 1])).toBe(true);
  expect(out([2, 2, 5, 1])).toBe(false);
  const board = row(4);
  expect(compare(nf(ps(4, 'stop "target" target 5 total 9 occurrence "any"'), board), nf(ps(4, 'stop "target" target 5 total 9 include true occurrence "any"'), board)).status).not.toBe("equivalent");
});

test("a line with no stopping cell breaks the rule under either setting", () => {
  for (const occurrence of ['occurrence "first"', 'occurrence "any"']) {
    for (const total of [0, 3, 6]) {
      const r = rule(3, `stop "target" target 9 total ${total} ${occurrence}`);
      for (const p of [[1, 2, 3], [3, 2, 1], [4, 4, 4]]) expect(r(p)).toBe(false);
      expect(form(ps(3, `stop "target" target 9 total ${total} ${occurrence}`), row(3, [1, 2, 3, 4]))).toEqual({ op: "Any", children: [] });
    }
    expect(form(ps(3, `stop "crust" crusts [0] total 3 ${occurrence}`), row(3))).toEqual({ op: "Any", children: [] });
    expect(form(ps(3, `stop "target" total 3 ${occurrence}`), row(3))).toEqual({ op: "Any", children: [] });
    expect(form(ps(3, `stop "given" total 3 ${occurrence}`), row(3))).toEqual({ op: "Any", children: [] });
  }
});

test("an empty prefix totals zero under any as well", () => {
  const r = rule(3, 'stop "target" target 4 total 0 occurrence "any"');
  expect(r([4, 1, 2])).toBe(true);
  expect(r([4, 1, 4])).toBe(true);
  expect(r([1, 4, 2])).toBe(false);
  expect(r([1, 2, 4])).toBe(false);
});

test("the lowered formula and the published formula agree under any on every assignment", () => {
  const symbols = [1, 2, 3], n = 4;
  const texts = ['stop "target" target 2 total 3', 'stop "target" target 2 total 3 include true', 'stop "target" target 1 total 0', 'stop "crust" crusts [1,3] total 3', 'stop "crust" crusts [2] total 4 include true', 'stop "target" target 1 total 3 channel "V"', 'stop "target" target 6 total 3 channel "V"'];
  let any = 0;
  for (const t of texts) {
    const r = rule(n, `${t} occurrence "any"`);
    const walk = (digits: number[]) => {
      if (digits.length === n) { if (r(digits, digits.map((d, i) => i === digits.length - 1 ? d % 3 + 1 : d))) any++; return; }
      for (const s of symbols) walk([...digits, s]);
    };
    walk([]);
  }
  expect(any).toBeGreaterThan(0);
});

// A rule written in a case file as "some cell holds the number and the cells before it total the clue", on printed digits.
const path = { type: "path<cell>", description: "Ordered cells." };
const number = { type: "number", description: "A number." };
function definition(maths: string) {
  const entry = { id: "stopsum", name: "stopsum", class: "with aggregates", parameters: { cells: { ...path }, n: { ...number }, total: { ...number } }, definition: "Some cell holds n and the cells before it total the clue.", maths, example: "Fives break it." };
  return "```custom-rules\n" + stringify([entry]) + "```\n";
}
const written = 'exists i∈[0,|cells|): D(cells[i]) = n and ⌊aggregate(first(cells,i),"D","sum")⌋ = total';
const writtenIncluded = 'exists i∈[0,|cells|): D(cells[i]) = n and ⌊aggregate(first(cells,i+1),"D","sum")⌋ = total';

test("occurrence any is the rule a setter writes as some cell that stops with the cells before it totalling the clue", () => {
  const board = row(4, [1, 2, 3]);
  const symbols = [1, 2, 3];
  const check = (maths: string, include: string) => {
    const parsed = nf(`#stopsum ${line(4)} n 2 total 3`, board, definition(maths));
    expect(parsed.issues).toEqual([]);
    for (const total of [0, 1, 2, 3, 4, 5]) for (const n of symbols) {
      const custom = nf(`#stopsum ${line(4)} n ${n} total ${total}`, board, definition(maths));
      const library = nf(ps(4, `stop "target" target ${n} total ${total}${include} occurrence "any"`), board);
      expect([custom.status, library.status]).toEqual(["complete", "complete"]);
      const walk = (digits: number[]) => {
        if (digits.length === 4) { expect([n, total, digits, holds(custom.normalForm!.solution, at(...digits))]).toEqual([n, total, digits, holds(library.normalForm!.solution, at(...digits))]); return; }
        for (const s of symbols) walk([...digits, s]);
      };
      walk([]);
      // The library's own comparison agrees that the two readings are one rule.
      expect(compare(custom, library).status).toBe("equivalent");
    }
  };
  check(written, "");
  check(writtenIncluded, " include true");
});

test("a value channel under any stays uncovered when effective values are unresolved", () => {
  const modifier = `\nvalue-modifier factor 2 offset 0 exactly [["r1c3"]] count 1 atMostOne [] distinct false meta {"name":"Doubler","stated":true}`;
  expect(nf(ps(3, 'stop "target" target 2 total 5 channel "V" occurrence "any"') + modifier, row(3)).normalForm?.coverage.find(x => x.kind === "prefix-sum")?.status).toBe("unsupported");
});

test("the written rule and the first-occurrence page are different rules", () => {
  const board = row(4, [1, 2, 3]);
  const custom = nf(`#stopsum ${line(4)} n 2 total 1`, board, definition(written));
  const first = nf(ps(4, 'stop "target" target 2 total 1'), board);
  expect(compare(custom, first).status).not.toBe("equivalent");
});
