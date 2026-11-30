import { beforeAll, expect, test } from "bun:test";
import { stringify } from "yaml";
import { compare, normalise, type BoardContext, type Cell, type Formula, type Normalisation } from "../../src";
import { caseBlocks, readCustomDefinitions } from "../../src/custom-definitions";
import { parseDeclaration } from "../../src/declarations";
import { declarationLibrary, defaultCasePrelude } from "../../src/declaration-library";
import { canonicalBoard } from "../../src/semantics/board";
import { lowerCustom } from "../../src/semantics/custom";

/** Sums compared as sums: a custom definition and an Aggregate Equation declaration that state one comparison share one normal form. */
const cells: Cell[] = ["r1c1", "r1c2", "r1c3", "r1c4", "r1c5", "r1c6"];
const [a, b, c, d, e, f] = cells;
const header = "---\nformat: open-rules\ntitle: Synthetic\nsetter: Example\nsource: \"\"\ncase: \"\"\nlibrary: https://rules.sudoku-sleuth.com/\nstatus: read\n";
const context = (n: number, alphabet: number[]): BoardContext => ({ rows: 1, cols: n, activeCells: cells.slice(0, n), alphabet, regions: [cells.slice(0, n)] });
const path = { type: "path<cell>", description: "Ordered cells." };
const line = (...list: Cell[]) => list.join("-");

function fence(id: string, maths: string, parameters: Record<string, unknown>): string {
  for (const logicClass of ["first-order", "with aggregates"]) {
    const entry = { id, name: id, class: logicClass, parameters, definition: "A synthetic rule.", maths, example: "Fives break it." };
    const page = { file: "probe.md", text: `${header}---\n\`\`\`custom-rules\n${stringify([entry])}\`\`\`` };
    const read = readCustomDefinitions(page, caseBlocks(page), declarationLibrary.kinds, defaultCasePrelude(), declarationLibrary.urls);
    if (!read.diagnostics.length) return "```custom-rules\n" + stringify([entry]) + "```";
  }
  throw new Error(`The synthetic definition ${maths} does not check.`);
}
const file = (rules: string, definition = "") => ({ file: "synthetic.rules.md", text: `${header}---\n\n${definition}\n\`\`\`rules\n${rules}\n\`\`\`` });
/** A declaration of the page. */
const page = (rules: string, n = 6, alphabet = [1, 2, 3, 4]) => normalise(file(rules), context(n, alphabet));
/** An instance of a definition written in the case file, over one or two lines. */
function custom(maths: string, lines: Cell[][], n = 6, alphabet = [1, 2, 3, 4]): Normalisation {
  const parameters: Record<string, unknown> = Object.fromEntries(lines.map((_, i) => [i ? "other" : "cells", { ...path }]));
  const instance = lines.map((l, i) => `${i ? "other " : ""}${line(...l)}`).join(" ");
  // The checker wants every position proved to be inside the list.
  const guards = [/cells\[/.test(maths) ? `|cells| = ${lines[0].length}` : "", /other\[/.test(maths) ? `|other| = ${lines[1]?.length}` : ""].filter(Boolean);
  const guarded = guards.length ? `${guards.join(" ∧ ")} ∧ ${maths}` : maths;
  return normalise(file(`#probe ${instance}`, fence("probe", guarded, parameters)), context(n, alphabet));
}
const term = (list: Cell[], coefficient = 1, operation = "sum", repeats = true) => ({ operand: { cells: list, channel: "D", operation, repeats }, coefficient, power: 1 });
const relationOf = (op: string) => ` relation ${JSON.stringify({ op })}`;
const lessThan = (left: unknown[], right: unknown[]) => `aggregate-equation left ${JSON.stringify(left)} right ${JSON.stringify(right)}${relationOf("less")}`;
const equals = (left: unknown[], right: unknown[]) => `aggregate-equation left ${JSON.stringify(left)} right ${JSON.stringify(right)}`;

function complete(result: Normalisation): Normalisation {
  expect(result.issues).toEqual([]);
  expect(result.status).toBe("complete");
  return result;
}
const equal = (x: Normalisation, y: Normalisation) => { complete(x); complete(y); expect(compare(x, y).status).toBe("equivalent"); };
/** Two forms that are both fully read and not the same: a difference found, not a refusal to compare. */
const differ = (x: Normalisation, y: Normalisation) => { complete(x); complete(y); expect(compare(x, y).status).toBe("unresolved"); expect(compare(x, y).covered).toBe("structural-difference"); };
/** Not proved equal, whether or not both sides could be read. */
const notEqual = (x: Normalisation, y: Normalisation) => { expect(compare(x, y).status).not.toBe("equivalent"); };
const solution = (x: Normalisation) => JSON.stringify(complete(x).normalForm!.solution);
function reason(result: Normalisation): string {
  expect(result.issues).toEqual([]);
  expect(result.status).toBe("partial");
  const found = result.normalForm!.coverage.filter(x => x.status === "unsupported");
  expect(found).toHaveLength(1);
  return found[0].reason!;
}
function holds(formula: Formula, digits: Record<string, number>): boolean {
  switch (formula.op) {
    case "All": return formula.children.every(x => holds(x, digits));
    case "Any": return formula.children.some(x => holds(x, digits));
    case "Not": return !holds(formula.child, digits);
    case "Pair": return formula.table.some(([x, y]) => x === digits[formula.cells[0]] && y === digits[formula.cells[1]]);
    case "Allowed": return formula.values.includes(digits[formula.cell]);
    case "Distinct": return new Set(formula.cells.map(x => digits[x])).size === formula.cells.length;
    case "CountAtLeast": return formula.cells.filter(x => digits[x] === formula.digit).length >= formula.count;
    case "SumEqual": return formula.left.reduce((n, x) => n + digits[x], 0) === formula.right.reduce((n, x) => n + digits[x], 0);
    case "SumTotal": return formula.cells.reduce((n, x) => n + digits[x], 0) === formula.total;
    case "Linear": {
      const sum = formula.terms.reduce((n, [x, w]) => n + w * digits[x], 0);
      return formula.relation === "=" ? sum === formula.total : sum <= formula.total;
    }
  }
}

// An aggregate takes everything to its right, so each is written in brackets.
const sumOver = (name: string) => `(Σ_{x∈${name}} D(x))`;
const decimalOf = (name: string) => `(Σ_{i∈[0,|${name}|)} D(${name}[i]) × 10^(|${name}|-1-i))`;

beforeAll(() => { custom(`${sumOver("cells")} < ${sumOver("other")}`, [[a, b, c], [d, e, f]]); }, 60000);

test("the sum of three cells below the sum of three others is one form, written as a definition or as the declaration", () => {
  const definition = custom(`${sumOver("cells")} < ${sumOver("other")}`, [[a, b, c], [d, e, f]]);
  const declaration = page(lessThan([term([a, b, c])], [term([d, e, f])]));
  equal(definition, declaration);
  expect(solution(definition)).toBe(solution(declaration));
});

test("operands swapped with the comparison mirrored give the same form", () => {
  const base = custom(`${sumOver("cells")} < ${sumOver("other")}`, [[a, b, c], [d, e, f]]);
  equal(base, custom(`${sumOver("other")} > ${sumOver("cells")}`, [[a, b, c], [d, e, f]]));
  equal(page(lessThan([term([a, b, c])], [term([d, e, f])])), custom(`${sumOver("other")} > ${sumOver("cells")}`, [[a, b, c], [d, e, f]]));
  const atMost = custom(`${sumOver("cells")} <= ${sumOver("other")}`, [[a, b, c], [d, e, f]]);
  equal(atMost, custom(`${sumOver("other")} >= ${sumOver("cells")}`, [[a, b, c], [d, e, f]]));
  equal(atMost, custom(`(${sumOver("cells")}) - (${sumOver("other")}) <= 0`, [[a, b, c], [d, e, f]]));
});

test("a weighted comparison moves everything to one side", () => {
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  // 2a + b + c + 1 < d + e + f is a + ... after moving: 2a + b + c - d - e - f <= -2.
  const shifted = custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) + 1 < ${sumOver("other")}`, lines);
  equal(shifted, custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) + 2 <= ${sumOver("other")}`, lines));
  equal(shifted, custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) - ${sumOver("other")} <= -2`, lines));
  equal(shifted, custom(`${sumOver("other")} - 2 × D(cells[0]) - D(cells[1]) - D(cells[2]) >= 2`, lines));
  const constant = { ...term([], 1, "count"), power: 0 };
  equal(shifted, page(lessThan([term([a], 2), term([b, c]), constant], [term([d, e, f])])));
});

test("a repeated cell keeps its count, a list and not a set", () => {
  const twice = page(lessThan([term([a, a, b])], [term([c, d, e])]));
  equal(twice, custom(`D(cells[0]) + D(cells[0]) + D(cells[1]) < ${sumOver("other")}`, [[a, b], [c, d, e]]));
  equal(twice, custom(`2 × D(cells[0]) + D(cells[1]) < ${sumOver("other")}`, [[a, b], [c, d, e]]));
  const once = page(lessThan([term([a, b])], [term([c, d, e])]));
  differ(twice, once);
  differ(twice, custom(`D(cells[0]) + D(cells[1]) < ${sumOver("other")}`, [[a, b], [c, d, e]]));
  differ(custom(`D(cells[0]) + D(cells[0]) + D(cells[1]) < ${sumOver("other")}`, [[a, b], [c, d, e]]), once);
});

test("a coefficient off by one is another comparison", () => {
  const two = page(lessThan([term([a], 2), term([b, c])], [term([d, e, f])]));
  const three = page(lessThan([term([a], 3), term([b, c])], [term([d, e, f])]));
  const one = page(lessThan([term([a, b, c])], [term([d, e, f])]));
  differ(two, three);
  differ(two, one);
  equal(two, custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) < ${sumOver("other")}`, [[a, b, c], [d, e, f]]));
  differ(two, custom(`3 × D(cells[0]) + D(cells[1]) + D(cells[2]) < ${sumOver("other")}`, [[a, b, c], [d, e, f]]));
  differ(custom(`D(cells[0]) + 2 × D(cells[1]) + D(cells[2]) < ${sumOver("other")}`, [[a, b, c], [d, e, f]]), two);
});

test("strictly below and at most are different comparisons", () => {
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  const strict = custom(`${sumOver("cells")} < ${sumOver("other")}`, lines);
  const weak = custom(`${sumOver("cells")} <= ${sumOver("other")}`, lines);
  differ(strict, weak);
  differ(page(lessThan([term([a, b, c])], [term([d, e, f])])), weak);
  const weighted = (relation: string) => custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) ${relation} ${sumOver("other")}`, lines);
  differ(weighted("<"), weighted("<="));
  differ(weighted("<"), weighted(">"));
  differ(weighted("="), weighted("!="));
  differ(weighted("<="), weighted("<"));
});

test("a three-digit decimal equal to a sum is one form, whichever side it is on", () => {
  const decimal = (list: Cell[]) => term(list, 1, "decimal");
  const left = page(equals([decimal([a, b, c])], [term([d, e])]));
  const right = page(equals([term([d, e])], [decimal([a, b, c])]));
  const definition = custom(`${decimalOf("cells")} = ${sumOver("other")}`, [[a, b, c], [d, e]]);
  equal(left, right);
  equal(left, definition);
  equal(right, custom(`${sumOver("other")} = ${decimalOf("cells")}`, [[a, b, c], [d, e]]));
  equal(left, custom(`100 × D(cells[0]) + 10 × D(cells[1]) + D(cells[2]) = ${sumOver("other")}`, [[a, b, c], [d, e]]));
  // Another place value is another number.
  differ(left, custom(`10 × D(cells[0]) + 100 × D(cells[1]) + D(cells[2]) = ${sumOver("other")}`, [[a, b, c], [d, e]]));
  differ(left, page(equals([decimal([c, b, a])], [term([d, e])])));
});

test("a decimal below a sum, or equal to a sum and a constant, is one form", () => {
  const decimal = (list: Cell[]) => term(list, 1, "decimal");
  const below = page(lessThan([decimal([a, b, c])], [term([d, e, f])]));
  equal(below, custom(`${decimalOf("cells")} < ${sumOver("other")}`, [[a, b, c], [d, e, f]]));
  equal(below, custom(`${sumOver("other")} > ${decimalOf("cells")}`, [[a, b, c], [d, e, f]]));
  const constant = term([], 7, "count");
  // Digits 0 to 3 keep both totals reachable, so the two constants are different rules and not two ways of never holding.
  const zeroToThree = [0, 1, 2, 3];
  const total = page(equals([decimal([a, b, c])], [term([d, e, f]), { ...constant, power: 0 }]), 6, zeroToThree);
  equal(total, custom(`${decimalOf("cells")} = ${sumOver("other")} + 7`, [[a, b, c], [d, e, f]], 6, zeroToThree));
  differ(total, custom(`${decimalOf("cells")} = ${sumOver("other")} + 8`, [[a, b, c], [d, e, f]], 6, zeroToThree));
});

test("a power of a constant by a constant exponent is the number, however the definition spells it", () => {
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  const spelt = custom(`D(cells[0]) × 10^2 + D(cells[1]) × 10 + D(cells[2]) < ${sumOver("other")}`, lines);
  equal(spelt, custom(`100 × D(cells[0]) + 10 × D(cells[1]) + D(cells[2]) < ${sumOver("other")}`, lines));
  equal(spelt, custom(`${decimalOf("cells")} < ${sumOver("other")}`, lines));
  equal(spelt, custom(`Σ_{i∈[0,3)} D(cells[i]) × 10^(2-i) < ${sumOver("other")}`, lines));
});

test("a decimal reads digits, so an alphabet with a symbol outside 0 to 9 leaves it uncovered", () => {
  const decimal = term([a, b, c], 1, "decimal");
  const wide = page(equals([decimal], [term([d, e])]), 5, [1, 2, 10]);
  expect(reason(wide)).toStartWith("A decimal operand");
  const negative = page(equals([decimal], [term([d, e])]), 5, [-1, 0, 1]);
  expect(reason(negative)).toStartWith("A decimal operand");
  const inside = page(equals([decimal], [term([d, e])]), 5, [0, 1, 9]);
  expect(inside.status).toBe("complete");
});

test("a power of a digit is not linear", () => {
  const squared = custom(`D(cells[0])^2 + D(cells[1]) + D(cells[2]) < ${sumOver("other")}`, [[a, b, c], [d, e, f]]);
  expect(reason(squared)).toContain("not a linear form");
  const plain = custom(`D(cells[0]) + D(cells[1]) + D(cells[2]) < ${sumOver("other")}`, [[a, b, c], [d, e, f]]);
  notEqual(squared, plain);
  const declared = page(lessThan([{ ...term([a]), power: 2 }, term([b, c])], [term([d, e, f])]));
  expect(reason(declared)).toContain("power above one");
  const powered = page(lessThan([{ ...term([a, b, c], 1, "decimal"), power: 2 }], [term([d, e, f])]));
  expect(reason(powered)).toContain("power above one");
});

test("the digit and the effective value are different readings and never merge", () => {
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  const digits = custom(`${sumOver("cells")} < ${sumOver("other")}`, lines);
  const values = custom(`Σ_{x∈cells} V(x) < Σ_{x∈other} V(x)`, lines);
  expect(reason(values)).toStartWith("The definition reads the effective value V");
  notEqual(digits, values);
  const valued = page(lessThan([{ operand: { cells: [a, b, c], channel: "V", operation: "sum", repeats: true }, coefficient: 1, power: 1 }], [term([d, e, f])]));
  expect(reason(valued)).toStartWith("The V channel of an aggregate operand is not lowered");
  notEqual(digits, valued);
});

test("a floor is dropped only when every coefficient is a whole number", () => {
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  const plain = custom(`${sumOver("cells")} < ${sumOver("other")}`, lines);
  equal(plain, custom(`⌊${sumOver("cells")}⌋ < ${sumOver("other")}`, lines));
  // Half of a sum is not a whole-number form: the floor is a step and the form is left uncovered.
  const half = custom(`⌊(${sumOver("cells")}) / 2⌋ < ${sumOver("other")}`, lines);
  expect(reason(half)).toContain("6 cells");
  notEqual(half, custom(`(${sumOver("cells")}) / 2 < ${sumOver("other")}`, lines));
  notEqual(half, plain);
});

test("a repeats false operand keeps its distinctness as a separate clause", () => {
  const distinct = page(lessThan([term([a, b, c], 1, "sum", false)], [term([d, e, f])]));
  const free = page(lessThan([term([a, b, c])], [term([d, e, f])]));
  differ(distinct, free);
  const clause = JSON.stringify(complete(distinct).normalForm!.solution);
  expect(clause).toContain("\"Pair\"");
  expect(JSON.stringify(complete(free).normalForm!.solution)).not.toContain("\"Pair\"");
  const stated = custom(`allDifferent(cells, λx:cell: D(x)) ∧ ${sumOver("cells")} < ${sumOver("other")}`, [[a, b, c], [d, e, f]]);
  equal(distinct, stated);
});

test("a subterm that can fail is checked before anything cancels", () => {
  const bad = { operand: { cells: [a, b, c], channel: "D", operation: "sum", repeats: true, start: 2, length: 4 }, coefficient: 1, power: 1 };
  // The slice leaves its list on both sides and the two cancel, but the declaration is still false.
  const cancelling = page(lessThan([term([a, b, c]), bad], [bad, term([d, e, f])]));
  expect(solution(cancelling)).toBe(JSON.stringify({ op: "Any", children: [] }));
  differ(cancelling, page(lessThan([term([a, b, c])], [term([d, e, f])])));
  // A repeats false operand that lists a cell twice can never hold, and cancelling it against the same operand does not help.
  const twice = { operand: { cells: [a, a], channel: "D", operation: "sum", repeats: false }, coefficient: 1, power: 1 };
  expect(solution(page(lessThan([term([a, b, c]), twice], [twice, term([d, e, f])])))).toBe(JSON.stringify({ op: "Any", children: [] }));
  // A definition that reads a cell the board does not have is refused where it reads it, not after the reading cancels.
  const holed: BoardContext = { rows: 1, cols: 6, activeCells: [a, b, c, d, e, f].filter(x => x !== "r1c6"), alphabet: [1, 2, 3, 4], regions: [[a, b, c, d, e]] };
  const text = "Σ_{y∈cells} D(y) + D(x) - D(x) < Σ_{y∈other} D(y)";
  const parameters = { cells: { ...path }, other: { ...path }, x: { type: "cell", description: "A cell." } };
  const declaration = `#probe ${line(a, b, c)} other ${line(d, e)} x ${f}`;
  const read = readCustomDefinitions(file(declaration, fence("probe", text, parameters)), caseBlocks(file(declaration, fence("probe", text, parameters))), declarationLibrary.kinds, defaultCasePrelude(), declarationLibrary.urls);
  const ast = parseDeclaration({ file: "x", text: declaration }, () => ({ primary: "cells" })).value!;
  expect(() => lowerCustom(read.definitions.get("#probe")!, ast, canonicalBoard(holed), defaultCasePrelude())).toThrow("r1c6 is not an active board cell");
});

test("the lowered comparison holds exactly when the sums compare", () => {
  const digits = (...v: number[]) => Object.fromEntries(cells.map((x, i) => [x, v[i]]));
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  const weighted = complete(custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) + 1 < ${sumOver("other")}`, lines)).normalForm!.solution;
  expect(weighted.op).toBe("Linear");
  for (let v = 0; v < 4 ** 6; v++) {
    const x = Array.from({ length: 6 }, (_, i) => 1 + (Math.floor(v / 4 ** i) % 4));
    expect(holds(weighted, digits(...x))).toBe(2 * x[0] + x[1] + x[2] + 1 < x[3] + x[4] + x[5]);
  }
  const unequal = complete(custom(`2 × D(cells[0]) + D(cells[1]) + D(cells[2]) != ${sumOver("other")}`, lines)).normalForm!.solution;
  const decimal = complete(page(lessThan([term([a, b, c], 1, "decimal")], [term([d, e, f])]), 6, [0, 1, 2, 3])).normalForm!.solution;
  for (let v = 0; v < 4 ** 6; v++) {
    const x = Array.from({ length: 6 }, (_, i) => Math.floor(v / 4 ** i) % 4);
    expect(holds(decimal, digits(...x))).toBe(100 * x[0] + 10 * x[1] + x[2] < x[3] + x[4] + x[5]);
    if (v % 7 === 0) expect(holds(unequal, digits(...x))).toBe(2 * x[0] + x[1] + x[2] !== x[3] + x[4] + x[5]);
  }
});

test("a comparison no digit can satisfy or fail folds to a constant", () => {
  const lines: Cell[][] = [[a, b, c], [d, e, f]];
  const side = `2 × D(cells[0]) + D(cells[1]) + D(cells[2]) - ${sumOver("other")}`;
  expect(solution(custom(`${side} < -100`, lines))).toBe(JSON.stringify({ op: "Any", children: [] }));
  expect(solution(custom(`${side} <= 100`, lines))).toBe(JSON.stringify({ op: "All", children: [] }));
  expect(solution(custom(`${side} = 100`, lines))).toBe(JSON.stringify({ op: "Any", children: [] }));
  // Digits are whole numbers: 2a + b + c - d - e - f = 1/2 has no solution.
  expect(solution(custom(`2 × (${sumOver("cells")}) - 2 × (${sumOver("other")}) = 1`, lines))).toBe(JSON.stringify({ op: "Any", children: [] }));
});

// A seeded generator of random comparisons of sums, each stated as a definition over two lines of cells.
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { pick: <T,>(list: T[]): T => list[Math.floor(next() * list.length)], int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)) };
}
type Piece = { text: string; value: (grid: number[]) => number };
interface Comparison { text: string; value: (grid: number[]) => boolean; mirrored: string }
const operators = ["=", "!=", "<", "<=", ">", ">="] as const;
const mirror: Record<string, string> = { "=": "=", "!=": "!=", "<": ">", "<=": ">=", ">": "<", ">=": "<=" };
const test_ = (op: string, x: number, y: number) => op === "=" ? x === y : op === "!=" ? x !== y : op === "<" ? x < y : op === "<=" ? x <= y : op === ">" ? x > y : x >= y;

function randomComparison(g: ReturnType<typeof generator>, first: number, second: number): Comparison {
  const sizes = [first, second], offset = [0, first];
  const piece = (): Piece => {
    const line = g.int(0, 1), name = line ? "other" : "cells", size = sizes[line], at = offset[line];
    const coefficient = g.pick([1, 1, 2, 3]);
    const base = ((): Piece => {
      switch (g.pick(["cell", "cell", "sum", "decimal", "power"])) {
        case "cell": { const i = g.int(0, size - 1); return { text: `D(${name}[${i}])`, value: x => x[at + i] }; }
        case "sum": return { text: sumOver(name), value: x => x.slice(at, at + size).reduce((n, d) => n + d, 0) };
        case "decimal": return { text: decimalOf(name), value: x => x.slice(at, at + size).reduce((n, d) => n * 10 + d, 0) };
        default: { const [b, e] = g.pick([[2, 3], [3, 2], [10, 1], [5, 0]]); return { text: `${b}^${e}`, value: () => b ** e }; }
      }
    })();
    return { text: coefficient === 1 ? base.text : `${coefficient} × ${base.text}`, value: x => coefficient * base.value(x) };
  };
  const side = () => {
    const pieces = Array.from({ length: g.int(1, 3) }, () => ({ sign: g.pick([1, 1, -1]), piece: piece() }));
    return {
      text: pieces.map((p, i) => i ? `${p.sign > 0 ? "+" : "-"} ${p.piece.text}` : p.sign > 0 ? p.piece.text : `0 - ${p.piece.text}`).join(" "),
      value: (x: number[]) => pieces.reduce((n, p) => n + p.sign * p.piece.value(x), 0),
    };
  };
  const left = side(), right = side(), op = g.pick([...operators]);
  return { text: `${left.text} ${op} ${right.text}`, value: x => test_(op, left.value(x), right.value(x)), mirrored: `${right.text} ${mirror[op]} ${left.text}` };
}
function* grids(n: number, alphabet: number[]): Generator<number[]> {
  const at = Array<number>(n).fill(0);
  for (;;) {
    yield at.map(i => alphabet[i]);
    let i = 0;
    while (i < n && ++at[i] === alphabet.length) at[i++] = 0;
    if (i === n) return;
  }
}
const record = (grid: number[]) => Object.fromEntries(grid.map((d, i) => [cells[i], d]));

for (const alphabet of [[1, 2, 3, 4], [0, 1, 2, 3, 4, 5]]) for (const [first, second] of [[2, 2], [3, 2], [2, 3]]) {
  test(`random comparisons over ${first + second} cells and ${alphabet.length} digits mean what their definitions say, and equal forms agree on every grid`, () => {
    const g = generator(alphabet.length * 1009 + first * 31 + second);
    const n = first + second, lines = [cells.slice(0, first), cells.slice(first, n)];
    const all = [...grids(n, alphabet)];
    const forms: { name: string; form: Normalisation; truth: boolean[] }[] = [];
    for (let i = 0; i < 30; i++) {
      const comparison = randomComparison(g, first, second);
      const truth = all.map(comparison.value);
      for (const [name, text] of [[comparison.text, comparison.text], [`mirrored ${comparison.text}`, comparison.mirrored]]) {
        const form = custom(text, lines, n, alphabet);
        // A comparison of sums is always stated: nothing here may be left uncovered.
        expect([name, form.issues]).toEqual([name, []]);
        expect([name, form.status]).toEqual([name, "complete"]);
        const solution = form.normalForm!.solution;
        all.forEach((grid, k) => { if (holds(solution, record(grid)) !== truth[k]) throw new Error(`${name} disagrees with its definition at ${grid.join(",")}`); });
        forms.push({ name, form, truth });
      }
      // The comparison with its operands swapped and the operator mirrored is the same form.
      expect(compare(forms[forms.length - 2].form, forms[forms.length - 1].form).status).toBe("equivalent");
    }
    for (let i = 0; i < forms.length; i++) for (let j = i + 1; j < forms.length; j++) {
      if (compare(forms[i].form, forms[j].form).status === "equivalent" && forms[i].truth.some((t, k) => t !== forms[j].truth[k])) throw new Error(`${forms[i].name} and ${forms[j].name} compare equal but differ on a grid`);
    }
  }, 60000);
}

test("a weak total rounds down when the weights share a factor, including a negative total", () => {
  const lines: Cell[][] = [[a, b, c], [d, e]], digits = [0, 1, 2, 3, 4, 5];
  const at = (relation: string, total: number, scale = 2) => custom(`${scale} × (${sumOver("cells")}) - ${scale} × D(other[0]) ${relation} ${total}`, lines, 5, digits);
  // 2a + 2b + 2c - 2d is even, so at most -3 is at most -4, and it is a + b + c - d at most -2.
  equal(at("<=", -3), at("<=", -4));
  equal(at("<=", -3), custom(`(${sumOver("cells")}) - D(other[0]) <= -2`, lines, 5, digits));
  differ(at("<=", -3), at("<=", -2));
  equal(at("<", -3), at("<=", -4));
  // At least 3 is at least 4 when everything is even; an equation with an odd total has no solution.
  equal(at(">=", 3), at(">=", 4));
  expect(solution(at("=", -3))).toBe(JSON.stringify({ op: "Any", children: [] }));
  equal(at("=", -4), custom(`(${sumOver("cells")}) - D(other[0]) = -2`, lines, 5, digits));
  equal(at("<=", -7, 3), at("<=", -9, 3));
});
