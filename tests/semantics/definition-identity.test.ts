import { expect, test } from "bun:test";
import { stringify } from "yaml";
import { definitionIdentities, definitionIdentityVersion } from "../../src";
import { caseBlocks, readCustomDefinitions } from "../../src/custom-definitions";
import { declarationLibrary, defaultCasePrelude } from "../../src/declaration-library";

const header = "---\nformat: open-rules\ntitle: Synthetic\nsetter: Example\nsource: \"\"\ncase: \"\"\nlibrary: https://rules.sudoku-sleuth.com/\nstatus: read\n";
const path = { type: "path<cell>", description: "Ordered cells." };
const number = { type: "number", description: "A number." };
const numbers = { cells: path, a1: { ...number }, b1: { ...number }, c1: { ...number } };

interface Definition { id?: string; name?: string; parameters?: Record<string, unknown>; maths: string }
/** A case file carrying one custom definition under the first logic class that lets its formula check. */
function caseFile(def: Definition) {
  let last = "";
  for (const logicClass of ["first-order", "with aggregates", "existential"]) {
    const entry = { id: def.id ?? "probe", name: def.name ?? "Probe", class: logicClass, parameters: def.parameters ?? { cells: path }, definition: "A synthetic rule.", maths: def.maths, example: "Fives break it." };
    const file = { file: "probe.rules.md", text: `${header}---\n\n\`\`\`custom-rules\n${stringify([entry])}\`\`\`\n` };
    const read = readCustomDefinitions(file, caseBlocks(file), declarationLibrary.kinds, defaultCasePrelude(), declarationLibrary.urls);
    if (!read.diagnostics.length) return file;
    last = read.diagnostics.map(d => d.message).join(" ");
  }
  throw new Error(`The synthetic definition ${def.maths} does not check: ${last}`);
}
const identity = (def: Definition): string => {
  const found = [...definitionIdentities(caseFile(def)).values()][0];
  if (found === undefined) throw new Error(`No identity for ${def.maths}.`);
  return found;
};
const same = (a: Definition, b: Definition) => expect(identity(a)).toBe(identity(b));
const differ = (a: Definition, b: Definition) => expect(identity(a)).not.toBe(identity(b));

test("the id, the name and whitespace do not change the identity", () => {
  same({ id: "alpha", name: "Alpha", maths: "|cells|>0 ∧ D(cells[0])<5" }, { id: "beta", name: "Another title", maths: "|cells| > 0\n  ∧   D(cells[0]) < 5" });
});

test("a symbol and its word, and a comment, state the same formula", () => {
  same({ maths: "∀c∈cells: D(c)!=5 ∧ D(c)<=8" }, { maths: "forall c in cells: D(c) ≠ 5 and D(c) ≤ 8 # not five" });
});

test("parameter names do not change the identity, and their position does", () => {
  same({ parameters: { cells: path, total: number }, maths: "Σc∈cells: D(c) = total" }, { parameters: { line: path, target: number }, maths: "Σc∈line: D(c) = target" });
  differ({ parameters: { cells: path, total: number }, maths: "Σc∈cells: D(c) = total" }, { parameters: { total: number, cells: path }, maths: "Σc∈cells: D(c) = total" });
});

test("bound variable names do not change the identity, nested or not", () => {
  same({ maths: "∀a∈cells: ∃b∈cells: D(a) != D(b)" }, { maths: "∀x∈cells: ∃y∈cells: D(x) != D(y)" });
  same({ maths: "∀a∈cells: ∃b∈cells: D(a) != D(b)" }, { maths: "∀b∈cells: ∃a∈cells: D(b) != D(a)" });
  same({ maths: "|cells|>0 ∧ let t = D(cells[0]); t > 2 ∧ t < 8" }, { maths: "|cells|>0 ∧ let u = D(cells[0]); u > 2 ∧ u < 8" });
  // Which of two variables is meant still matters.
  differ({ maths: "∀a∈cells: ∃b∈cells: D(a) != D(b)" }, { maths: "∀a∈cells: ∃b∈cells: D(b) != D(b)" });
  differ({ maths: "∀a∈cells: ∃b∈cells: D(a) != D(b)" }, { maths: "∀a∈cells: ∃b∈cells: D(a) != D(a)" });
});

test("the operand order of a commutative operator does not change the identity", () => {
  same({ parameters: numbers, maths: "a1 + b1 + 3 = c1" }, { parameters: numbers, maths: "c1 = 3 + b1 + a1" });
  same({ parameters: numbers, maths: "a1 != 4 ∧ b1 != 5 ∧ c1 = 3" }, { parameters: numbers, maths: "c1 = 3 ∧ (b1 != 5 ∧ a1 != 4)" });
  same({ parameters: numbers, maths: "a1 = 1 ∨ b1 = 2" }, { parameters: numbers, maths: "b1 = 2 ∨ a1 = 1" });
  same({ parameters: numbers, maths: "a1 * b1 = 6" }, { parameters: numbers, maths: "6 = b1 * a1" });
  same({ parameters: numbers, maths: "(a1 = 1) ↔ (b1 = 2)" }, { parameters: numbers, maths: "(b1 = 2) ↔ (a1 = 1)" });
  same({ parameters: numbers, maths: "a1 != b1" }, { parameters: numbers, maths: "b1 != a1" });
});

test("the operand order of a non-commutative operator is part of the identity", () => {
  differ({ parameters: numbers, maths: "a1 - b1 = 2" }, { parameters: numbers, maths: "b1 - a1 = 2" });
  differ({ parameters: numbers, maths: "a1 < b1" }, { parameters: numbers, maths: "b1 < a1" });
  differ({ parameters: numbers, maths: "(a1 = 1) → (b1 = 2)" }, { parameters: numbers, maths: "(b1 = 2) → (a1 = 1)" });
});

test("a different constant, operator, parameter type, quantifier range or answer type gives a different identity", () => {
  const base = { maths: "∀c∈cells: D(c) != 5" };
  differ(base, { maths: "∀c∈cells: D(c) != 6" });
  differ(base, { maths: "∀c∈cells: D(c) < 5" });
  differ({ maths: "∀i∈[0,3): i < |cells| → D(cells[i]) != 5" }, { maths: "∀i∈[0,3]: i < |cells| → D(cells[i]) != 5" });
  differ({ maths: "∀i∈[0,3): i < |cells| → D(cells[i]) != 5" }, { maths: "∀i∈[1,3): i < |cells| → D(cells[i]) != 5" });
  differ({ maths: "∀i∈[0,3): i < |cells| → D(cells[i]) != 5" }, { maths: "∀i∈[0,4): i < |cells| → D(cells[i]) != 5" });
  differ({ maths: "∀c∈cells: D(c) != 5" }, { maths: "∃c∈cells: D(c) != 5" });
  differ({ parameters: { cells: path, k: number }, maths: "∀c∈cells: D(c) != k" }, { parameters: { cells: path, k: { type: "digit", description: "A digit." } }, maths: "∀c∈cells: D(c) != k" });
  differ({ maths: "let L = routeAnswer(\"shape\"); |L| > 2" }, { maths: "let L = selectedCells(\"shape\"); |L| > 2" });
});

test("the same cells read through a different structure are a different identity", () => {
  differ({ parameters: numbers, maths: "a1 != 4 ∧ b1 != 5" }, { parameters: numbers, maths: "a1 != 4 ∨ b1 != 5" });
  differ({ parameters: numbers, maths: "a1 + b1 + c1 = 10" }, { parameters: numbers, maths: "a1 + b1 * c1 = 10" });
});

test("whether a parameter is required and what it defaults to belong to the identity", () => {
  const optional = (value: unknown): Definition => ({ parameters: { cells: path, k: { ...number, default: value } }, maths: "∀c∈cells: D(c) != k" });
  same(optional(3), optional(3));
  differ(optional(3), optional(4));
  differ(optional(3), { parameters: { cells: path, k: { ...number, default: "Required." } }, maths: "∀c∈cells: D(c) != k" });
});

test("a definition that reads a shared answer gets an identity, whatever the answer is called", () => {
  const read = (name: string, size = 2): Definition => ({ maths: `let L = routeAnswer("${name}"); |L| > ${size}` });
  same(read("tulips"), read("meander"));
  differ(read("tulips"), read("tulips", 3));
});

test("a shared answer named through a parameter is a different rule from one named in the text", () => {
  differ({ parameters: { cells: path, which: { type: "string", description: "The route.", shared: { role: "read", type: "route" } } }, maths: "let L = routeAnswer(which); |L| > 2" },
    { maths: "let L = routeAnswer(\"tulips\"); |L| > 2" });
});

test("answer names are numbered by first use, whatever order the commutative operands are written in", () => {
  same({ maths: "|routeAnswer(\"a\")| > 2 ∧ |selectedCells(\"b\")| > 2" }, { maths: "|selectedCells(\"y\")| > 2 ∧ |routeAnswer(\"x\")| > 2" });
  same({ maths: "|routeAnswer(\"a\")| > 2 ∧ |routeAnswer(\"b\")| > 5" }, { maths: "|routeAnswer(\"q\")| > 5 ∧ |routeAnswer(\"p\")| > 2" });
});

test("one answer read twice differs from two answers read once each", () => {
  differ({ maths: "|routeAnswer(\"a\")| > 2 ∧ |routeAnswer(\"a\")| > 5" }, { maths: "|routeAnswer(\"a\")| > 2 ∧ |routeAnswer(\"b\")| > 5" });
});

test("an answer name that is also used as plain text is not renamed", () => {
  differ({ maths: "let n = \"a\"; |routeAnswer(n)| > 2 ∧ |routeAnswer(\"a\")| > 3" }, { maths: "let n = \"a\"; |routeAnswer(n)| > 2 ∧ |routeAnswer(\"b\")| > 3" });
});

test("a literal answer name next to a parameter-supplied one of the same type is not renamed", () => {
  const which = { type: "string", description: "The route.", shared: { role: "read", type: "route" } };
  differ({ parameters: { cells: path, which }, maths: "|routeAnswer(which)| > 2 ∧ |routeAnswer(\"a\")| > 3" }, { parameters: { cells: path, which }, maths: "|routeAnswer(which)| > 2 ∧ |routeAnswer(\"b\")| > 3" });
});

test("a definition that chooses a private set gets an identity, whatever the set is called", () => {
  same({ maths: "∃S:list<cell>: |S| = 3 ∧ (∀c∈S: D(c) != 5)" }, { maths: "∃Pick:list<cell>: (∀k∈Pick: D(k) != 5) ∧ |Pick| = 3" });
  differ({ maths: "∃S:list<cell>: |S| = 3 ∧ (∀c∈S: D(c) != 5)" }, { maths: "∃S:set<cell>: |S| = 3 ∧ (∀c∈S: D(c) != 5)" });
  differ({ maths: "∃S:list<cell>: |S| = 3 ∧ (∀c∈S: D(c) != 5)" }, { maths: "∃S:list<cell>: |S| = 4 ∧ (∀c∈S: D(c) != 5)" });
});

test("a definition has one identity whatever board it is written on", () => {
  // Nothing in an identity names a cell, a board or a case.
  const found = identity({ maths: "|cells| >= 2 ∧ D(cells[0]) = |cells|" });
  expect(found).not.toMatch(/r\d+c\d+/);
  same({ maths: "|cells| >= 2 ∧ D(cells[0]) = |cells|" }, { id: "elsewhere", maths: "|cells| >= 2 ∧ D(cells[0]) = |cells|" });
});

test("a definition that does not check has no identity", () => {
  const file = { file: "probe.rules.md", text: `${header}---\n\n\`\`\`custom-rules\n${stringify([{ id: "broken", name: "Broken", class: "first-order", parameters: { cells: path }, definition: "A synthetic rule.", maths: "D(missing) = 1", example: "None." }])}\`\`\`\n` };
  expect([...definitionIdentities(file).values()]).toEqual([undefined]);
});

test("a default is compared exactly, so defaults that differ in spacing differ", () => {
  const prose = (value: string): Definition => ({ parameters: { cells: path, note: { type: "string", description: "A note.", default: value } }, maths: "∀c∈cells: D(c) != 5" });
  differ(prose("a  b"), prose("a b"));
  differ(prose("a\tb"), prose("a b"));
  differ(prose("a\tb"), prose("a  b"));
  same(prose("a b"), prose("a b"));
});

test("operands that guard one another are never reordered into an accepted formula", () => {
  // The checker accepts a position read only after the bounds check that comes first, in an and, so the other order has no identity.
  const guarded = { maths: "|cells| > 0 ∧ D(cells[0]) = 1" };
  expect(identity(guarded)).toBe(identity({ maths: "|cells| > 0 ∧\n D(cells[0]) = 1" }));
  expect(() => identity({ maths: "D(cells[0]) = 1 ∧ |cells| > 0" })).toThrow("does not check");
  // An or gives its operands no such guard, in either order.
  expect(() => identity({ maths: "|cells| = 0 ∨ D(cells[0]) = 1" })).toThrow("does not check");
  expect(() => identity({ maths: "D(cells[0]) = 1 ∨ |cells| = 0" })).toThrow("does not check");
  // The guard kept inside an implication is a different formula from the same guard in an and.
  differ(guarded, { maths: "|cells| > 0 → D(cells[0]) = 1" });
});

test("the identity text names the identity version that wrote it", () => {
  expect(JSON.parse(identity({ maths: "∀c∈cells: D(c) != 5" }))[0]).toBe(definitionIdentityVersion);
});
