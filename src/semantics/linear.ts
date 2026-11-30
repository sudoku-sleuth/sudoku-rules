import { cellOrder, sortedCells } from "./board.js";
import { lowerDiagonalSum } from "./lower.js";
import { all, sumTotal, UnsupportedSemantics } from "./primitives.js";
import type { CanonicalBoard, Cell, Formula } from "./types.js";

/** Most disjuncts a comparison of sums may expand to. */
export const maxBranches = 20_000;
/** Most value combinations an enumeration may examine before it is abandoned. */
export const maxWork = 1_000_000;
/** Most occurrences a weighted equation may repeat a cell. */
export const maxOccurrences = 10_000;

export const unsupported = (message: string) => new UnsupportedSemantics(`${message}; the whole instance remains uncovered.`);
export function safe(n: number, what: string): number {
  if (!Number.isSafeInteger(n)) throw unsupported(`${what} that leaves the safe whole numbers is not lowered`);
  return n;
}
const none: Formula = { op: "Any", children: [] };
const everything: Formula = { op: "All", children: [] };
const constant = (truth: boolean): Formula => truth ? everything : none;
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : Math.abs(a);

/** Sums that n distinct cells can take together, each with the cells' digits drawn from the alphabet. */
export function reachableSums(n: number, board: CanonicalBoard): number[] {
  let sums = new Set<number>([0]);
  for (let i = 0; i < n; i++) {
    const next = new Set<number>();
    for (const s of sums) for (const d of board.alphabet) next.add(s + d);
    if (next.size * board.alphabet.length > maxWork) throw unsupported("Finite sum expansion exceeds 1,000,000 value combinations");
    sums = next;
  }
  return [...sums].sort((a, b) => a - b);
}
export interface Entry { value: number; condition: Formula }
/** An exact disjunction over the pairs of values that pass the test, each branch fixing both sums. */
export function disjunction(pairs: Iterable<[Entry, Entry]>, test: (a: number, b: number) => boolean): Formula {
  const branches: Formula[] = [];
  let work = 0;
  for (const [a, b] of pairs) {
    if (++work > maxWork) throw unsupported("Finite comparison expansion exceeds 1,000,000 value combinations");
    if (!test(a.value, b.value)) continue;
    if (branches.length >= maxBranches) throw unsupported("A comparison with more than 20,000 cases is not lowered");
    branches.push(all([a.condition, b.condition]));
  }
  return { op: "Any", children: branches };
}
export function* cross<T, U>(a: T[], b: U[]): Generator<[T, U]> { for (const x of a) for (const y of b) yield [x, y]; }

export type Comparison = "=" | "!=" | "<" | "<=" | ">" | ">=";

/**
 * The comparison of a sum of weighted cell digits with zero: the sum of weight times digit over the cells, plus the constant,
 * against zero. Weights and the constant are whole numbers, and every digit of the alphabet is a whole number, so a strict
 * comparison moves to a weak one by one unit and `>` and `>=` mirror `<` and `<=`. `!=` is the complement of `=`.
 *
 * This is the one lowering for a comparison of two sums that the callers' own, narrower lowerings do not state, so a
 * definition and a declaration that make the same comparison reach the same form:
 * - a constant, one cell or two cells is its truth, its allowed digits or its pair table;
 * - weights of one sign that equal one total are the diagonal-sum reading of the repeated cells;
 * - cells of both signs with one weight on each side are an exact disjunction over the reachable sums of the two groups;
 * - anything else is one linear comparison, which the normal form reduces to lowest terms.
 */
export function lowerLinear(weights: ReadonlyMap<Cell, number>, offset: number, comparison: Comparison, board: CanonicalBoard): Formula {
  if (comparison === "!=") { const same = lowerLinear(weights, offset, "=", board); return same === everything ? none : same === none ? everything : { op: "Not", child: same }; }
  let net = [...weights].filter(([, w]) => w !== 0).map(([c, w]) => [c, safe(w, "A weight")] as [Cell, number]).sort(([a], [b]) => cellOrder(a, b));
  let k = safe(offset, "A value");
  let relation: "=" | "<=" = comparison === "=" ? "=" : "<=";
  if (comparison === ">" || comparison === ">=") { net = net.map(([c, w]) => [c, -w]); k = -k; }
  if (comparison === "<" || comparison === ">") k = safe(k + 1, "A value");
  const lowest = Math.min(...board.alphabet), highest = Math.max(...board.alphabet);
  // The least and greatest the sum can be, each cell free to take any digit.
  const least = net.reduce((n, [, w]) => n + BigInt(w) * BigInt(w > 0 ? lowest : highest), BigInt(k)), most = net.reduce((n, [, w]) => n + BigInt(w) * BigInt(w > 0 ? highest : lowest), BigInt(k));
  if (relation === "=") { if (least > 0n || most < 0n) return none; } else { if (most <= 0n) return everything; if (least > 0n) return none; }
  if (!net.length) return everything;
  if (net.length === 1) {
    const [[cell, w]] = net;
    return { op: "Allowed", channel: "D", cell, values: board.alphabet.filter(d => relation === "=" ? w * d + k === 0 : w * d + k <= 0) };
  }
  if (net.length === 2) {
    const [[a, p], [b, q]] = net;
    const table: [number, number][] = [];
    for (const x of board.alphabet) for (const y of board.alphabet) if (relation === "=" ? p * x + q * y + k === 0 : p * x + q * y + k <= 0) table.push([x, y]);
    return { op: "Pair", channel: "D", cells: [a, b], table };
  }
  const positive = net.filter(([, w]) => w > 0), negative = net.filter(([, w]) => w < 0);
  const occurrences = net.reduce((n, [, w]) => n + Math.abs(w), 0);
  if (relation === "=" && (!positive.length || !negative.length)) {
    // Weights of one sign: after the common factor, the cells listed once for each unit of weight add up to one total.
    const sign = positive.length ? 1 : -1, common = net.reduce((n, [, w]) => gcd(n, w), 0);
    if (-k * sign % common !== 0) return none;
    if (occurrences / common > maxOccurrences) throw unsupported("An equation that repeats cells more than 10,000 times is not lowered");
    const listed = net.flatMap(([c, w]) => Array<Cell>(Math.abs(w) / common).fill(c));
    return lowerDiagonalSum({ sum: -k * sign / common, channel: "D", repeats: true }, listed, board);
  }
  if (relation === "=" && !k) {
    if (occurrences > maxOccurrences) throw unsupported("An equation that repeats cells more than 10,000 times is not lowered");
    return { op: "SumEqual", channel: "D", left: positive.flatMap(([c, w]) => Array<Cell>(w).fill(c)), right: negative.flatMap(([c, w]) => Array<Cell>(-w).fill(c)) };
  }
  if (positive.length && negative.length && positive.every(([, w]) => w === positive[0][1]) && negative.every(([, w]) => w === negative[0][1])) {
    const [up, down] = [positive[0][1], -negative[0][1]];
    const side = (list: [Cell, number][], weight: number): Entry[] => {
      const cells = sortedCells(list.map(([c]) => c));
      return reachableSums(cells.length, board).map(s => ({ value: safe(weight * s, "A value"), condition: sumTotal(cells, s, "D") }));
    };
    try {
      return disjunction(cross(side(positive, up), side(negative, down)), (x, y) => { const v = safe(x - y + k, "A value"); return relation === "=" ? v === 0 : v <= 0; });
    } catch (error) {
      // Too many cases to list: the comparison is still stated exactly, as one linear comparison.
      if (!(error instanceof UnsupportedSemantics)) throw error;
    }
  }
  return { op: "Linear", channel: "D", terms: net, relation, total: -k };
}
