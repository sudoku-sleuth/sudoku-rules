import { cellOrder, key, sortedCells } from "./board.js";
import { pair } from "./lower.js";
import { UnsupportedSemantics } from "./primitives.js";
import type { CanonicalBoard, Cell, Formula, Rewrite, SemanticSource, SourceLink } from "./types.js";

export interface CanonicalState {
  board: CanonicalBoard; links: Map<string, SemanticSource[]>; rewrites: Rewrite[];
  houses: Map<string, { cells: Cell[]; sources: SemanticSource[] }>;
}
export function addSources(state: CanonicalState, term: Formula | string, sources: SemanticSource[]): void {
  const id = typeof term === "string" ? term : key(term);
  const old = state.links.get(id) ?? [];
  state.links.set(id, [...new Map([...old, ...sources].map(s => [key(s), s])).values()]);
}
function rewrite(state: CanonicalState, rule: Rewrite["rule"], before: Formula, after: Formula, sources: SemanticSource[], witness?: Cell[]): void {
  if (key(before) !== key(after) || witness) state.rewrites.push({ rule, version: 1, before: key(before), after: key(after), sources, ...(witness ? { witness } : {}) });
}
function truth(node: Formula): boolean | undefined {
  return (node.op === "All" || node.op === "Any") && !node.children.length ? node.op === "All" : undefined;
}
export function canonicalise(input: Formula, state: CanonicalState, sources: SemanticSource[], positive = true): Formula {
  sources = [...new Map([...sources, ...(state.links.get(key(input)) ?? [])].map(s => [key(s), s])).values()];
  let result: Formula;
  switch (input.op) {
    case "SumEqual": {
      const weights = new Map<Cell, number>();
      input.left.forEach(c => weights.set(c, (weights.get(c) ?? 0) + 1));
      input.right.forEach(c => weights.set(c, (weights.get(c) ?? 0) - 1));
      const entries = [...weights].filter(([,n]) => n).sort(([a],[b]) => cellOrder(a, b));
      const gcd = (a: number,b: number): number => b ? gcd(b,a%b) : a;
      const divisor = entries.reduce((n,[,w]) => gcd(n,Math.abs(w)),0) || 1;
      const sign = (entries[0]?.[1] ?? 1) > 0 ? 1 : -1;
      const left: Cell[] = [], right: Cell[] = [];
      for (const [c,w] of entries) (w*sign > 0 ? left : right).push(...Array<Cell>(Math.abs(w)/divisor).fill(c));
      result = entries.length ? { op: "SumEqual", channel: input.channel, left, right } : { op: "All", children: [] };
      rewrite(state,"sum-equation",input,result,sources);
      break;
    }
    case "Linear": {
      // Terms merge by cell, share no common factor and, for an equation, start with a positive weight. Digits are whole numbers,
      // so a weak comparison rounds its total down, and a comparison that no digits can satisfy or fail is a constant.
      const merged = new Map<Cell, bigint>();
      for (const [cell, w] of input.terms) merged.set(cell, (merged.get(cell) ?? 0n) + BigInt(w));
      const listed = [...merged].filter(([, w]) => w).sort(([a], [b]) => cellOrder(a, b));
      const common = (a: bigint, b: bigint): bigint => b ? common(b, a % b) : a < 0n ? -a : a;
      const divisor = listed.reduce((n, [, w]) => common(n, w), 0n) || 1n;
      const equation = input.relation === "=";
      let big = BigInt(input.total);
      const impossible = equation && big % divisor !== 0n;
      let scaled = listed;
      if (!impossible) {
        scaled = listed.map(([cell, w]) => [cell, w / divisor]);
        // Division truncates toward zero; a weak total rounds down.
        const quotient = big / divisor;
        big = equation || big % divisor === 0n || big > 0n ? quotient : quotient - 1n;
        if (equation && scaled.length && scaled[0][1] < 0n) { scaled = scaled.map(([cell, w]) => [cell, -w]); big = -big; }
      }
      const toNumber = (n: bigint): number => { if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < -BigInt(Number.MAX_SAFE_INTEGER)) throw new UnsupportedSemantics("A linear comparison whose weights or total leave the safe whole numbers is not lowered; the whole instance remains uncovered."); return Number(n); };
      let entries: [Cell, number][] = scaled.map(([cell, w]) => [cell, toNumber(w)]);
      let total = toNumber(big);
      const { alphabet } = state.board, lowest = Math.min(...alphabet), highest = Math.max(...alphabet);
      const least = entries.reduce((n, [, w]) => n + BigInt(w) * BigInt(w > 0 ? lowest : highest), 0n), most = entries.reduce((n, [, w]) => n + BigInt(w) * BigInt(w > 0 ? highest : lowest), 0n);
      const holds = (value: number) => equation ? value === total : value <= total;
      if (impossible || BigInt(total) < least || (equation && BigInt(total) > most)) result = { op: "Any", children: [] };
      else if (!entries.length || (!equation && BigInt(total) >= most)) result = { op: "All", children: [] };
      else if (entries.length === 1) result = canonicalise({ op: "Allowed", channel: input.channel, cell: entries[0][0], values: alphabet.filter(d => holds(entries[0][1] * d)) }, state, sources, positive);
      else if (entries.length === 2) {
        const [[a, p], [b, q]] = entries;
        const table: [number, number][] = alphabet.flatMap(x => alphabet.filter(y => holds(p * x + q * y)).map((y): [number, number] => [x, y]));
        result = canonicalise({ op: "Pair", channel: input.channel, cells: [a, b], table }, state, sources, positive);
      } else result = { op: "Linear", channel: input.channel, terms: entries, relation: input.relation, total };
      rewrite(state, "linear-comparison", input, result, sources);
      break;
    }
    case "SumTotal": {
      const cells = sortedCells(input.cells), { alphabet } = state.board;
      // Distinct cells take one alphabet value each, so a total outside n*min..n*max has no solution.
      if (!cells.length) result = { op: input.total === 0 ? "All" : "Any", children: [] };
      else if (input.total < cells.length * Math.min(...alphabet) || input.total > cells.length * Math.max(...alphabet)) result = { op: "Any", children: [] };
      else if (cells.length === 1) result = canonicalise({ op: "Allowed", channel: input.channel, cell: cells[0], values: alphabet.filter(d => d === input.total) }, state, sources, positive);
      else result = { op: "SumTotal", channel: input.channel, cells, total: input.total };
      rewrite(state, "boolean-canonical", input, result, sources);
      break;
    }
    case "Distinct": {
      const cells = input.collection === "list" ? input.cells : sortedCells(input.cells);
      const children = cells.flatMap((a, i) => cells.slice(i + 1).map(b => pair(state.board, a, b, (x, y) => x !== y)));
      // V distinctness is only constructed after V=D has been established by the caller.
      const expanded: Formula = { op: "All", children };
      rewrite(state, "distinct-pairs", input, expanded, sources);
      result = canonicalise(expanded, state, sources, positive);
      break;
    }
    case "Pair": {
      const reverse = cellOrder(input.cells[0], input.cells[1]) > 0;
      const table = [...new Map(input.table.map(([x, y]) => { const p: [number, number] = reverse ? [y, x] : [x, y]; return [key(p), p]; })).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const node: Formula & { op: "Pair" } = { op: "Pair", channel: input.channel, cells: reverse ? [input.cells[1], input.cells[0]] : [...input.cells], table };
      rewrite(state, "pair-order", input, node, sources);
      const isUnequal = node.channel === "D" && key(node.table) === key((pair(state.board, ...node.cells, (x, y) => x !== y) as typeof node).table.sort((a, b) => a[0] - b[0] || a[1] - b[1]));
      const witness = positive && isUnequal ? [...state.houses.values()].find(h => node.cells.every(c => h.cells.includes(c))) : undefined;
      if (node.cells[0] === node.cells[1]) {
        result = canonicalise({ op: "Allowed", channel: node.channel, cell: node.cells[0], values: node.table.filter(([a,b]) => a === b).map(([a]) => a) }, state, sources, positive);
        rewrite(state, "boolean-canonical", node, result, sources);
      } else if (witness) {
        result = { op: "All", children: [] };
        addSources(state, `house:${key(witness.cells)}`, [...sources, ...witness.sources]);
        rewrite(state, "house-implied", node, result, [...sources, ...witness.sources], witness.cells);
      } else if (node.table.length === state.board.alphabet.length ** 2 || !node.table.length) {
        result = { op: node.table.length ? "All" : "Any", children: [] };
        rewrite(state, "boolean-canonical", node, result, sources);
      } else result = node;
      break;
    }
    case "CountAtLeast": {
      let count = input.count;
      const weights = new Map<Cell, number>();
      for (const cell of input.cells) weights.set(cell, (weights.get(cell) ?? 0) + 1);
      if (count <= 0) result = { op: "All", children: [] };
      else if (count > input.cells.length) result = { op: "Any", children: [] };
      else {
        // Matching occurrences of one cell move together. Reduce their common
        // factor before capping weights; capping may expose another factor.
        const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
        for (;;) {
          const divisor = [...weights.values()].reduce(gcd, 0);
          count = Math.ceil(count / divisor);
          let capped = false;
          for (const [cell, weight] of weights) {
            const reduced = weight / divisor;
            weights.set(cell, Math.min(reduced, count));
            capped ||= reduced > count;
          }
          if (!capped) break;
        }
        const cells = [...weights].sort(([a],[b]) => cellOrder(a, b)).flatMap(([cell, weight]) => Array<Cell>(weight).fill(cell));
        result = weights.size === 1
          ? canonicalise({ op: "Allowed", channel: input.channel, cell: cells[0], values: [input.digit] }, state, sources, positive)
          : { ...input, cells, count };
      }
      rewrite(state, "boolean-canonical", input, result, sources);
      break;
    }
    case "Allowed": {
      const node: Formula = { op: "Allowed", channel: input.channel, cell: input.cell, values: [...new Set(input.values)].sort((a, b) => a - b) };
      result = node.values.length === state.board.alphabet.length || !node.values.length ? { op: node.values.length ? "All" : "Any", children: [] } : node;
      rewrite(state, "boolean-canonical", input, result, sources);
      break;
    }
    case "Not": {
      const child = canonicalise(input.child, state, sources, false);
      const value = truth(child);
      if (child.op === "Not") { result = child.child; rewrite(state, "double-not", input, result, sources); }
      else if (value !== undefined) { result = { op: value ? "Any" : "All", children: [] }; rewrite(state, "boolean-canonical", input, result, sources); }
      else if (child.op === "Linear" && child.relation === "<=") {
        // Not at most is more than: the mirrored weak comparison, one unit further.
        result = canonicalise({ ...child, terms: child.terms.map(([cell, w]): [Cell, number] => [cell, -w]), total: -child.total - 1 }, state, sources, positive);
        rewrite(state, "boolean-canonical", input, result, sources);
      } else if (child.op === "Pair") {
        const excluded = new Set(child.table.map(key));
        const table: [number,number][] = [];
        for (const a of state.board.alphabet) for (const b of state.board.alphabet) if (!excluded.has(key([a,b]))) table.push([a,b]);
        result = canonicalise({ ...child, table }, state, sources, positive);
        rewrite(state, "boolean-canonical", input, result, sources);
      } else result = { op: "Not", child };
      break;
    }
    default: {
      const children = input.children.map(child => canonicalise(child, state, sources, positive && input.op === "All"));
      sources = [...new Map([...sources, ...input.children.flatMap(child => state.links.get(key(child)) ?? [])].map(s => [key(s), s])).values()];
      const annihilator = children.find(c => truth(c) === (input.op === "Any"));
      if (annihilator) result = annihilator;
      else {
        const flattened = children.flatMap(c => c.op === input.op ? c.children : [c]).filter(c => truth(c) !== (input.op === "All"));
        const unique = [...new Map(flattened.map(c => [key(c), c])).entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, c]) => c);
        result = unique.length === 1 ? unique[0] : { op: input.op, children: unique };
      }
      rewrite(state, "boolean-canonical", input, result, sources);
    }
  }
  addSources(state, input, sources); addSources(state, result, sources);
  return result;
}
export function sourceLinks(state: CanonicalState): SourceLink[] {
  return [...state.links.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([primitive, sources]) => ({ primitive, sources: sources.sort((a, b) => a.span.file.localeCompare(b.span.file, "en") || a.span.start.offset - b.span.start.offset) }));
}
