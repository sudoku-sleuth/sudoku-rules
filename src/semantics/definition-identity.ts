import { customDefinitionContract, customParameterTypes, type CustomDefinition } from "../custom-definitions.js";
import { defaultCasePrelude } from "../declaration-library.js";
import { typeName, type Expr, type TypedExpr } from "../language/ast.js";
import type { CheckedPrelude } from "../language/checker.js";
import { chosenAnswerPrimitives, sharedSchemaPrimitives } from "../shared-primitives.js";
import { fileDefinitions } from "./values.js";
import type { SemanticFile } from "./types.js";

/**
 * The identity of a custom definition: its checked formula as a canonical tree, written as text.
 *
 * It needs no board and no lowering. Two definitions with equal identities state the same rule; two with different
 * identities may still state the same rule in different words, so a difference proves nothing.
 *
 * The tree keeps everything that can change what the rule says: the formula's structure, every operator, constant,
 * quantifier range and string, each parameter's type, whether it is required and the default it takes. It leaves out
 * only what is a name or a spelling:
 *
 * - the id, name, description, example and class of the definition, and the descriptions of its parameters;
 * - parameter names, replaced by their position;
 * - bound variable names (quantifiers, sums, comprehensions, lambdas, let and where), replaced by their depth;
 * - the names of the shared answers a formula reads, replaced by the order of first use together with the answer's
 *   type, when the formula names them only by literal text;
 * - whitespace, comments and the choice between a symbol and its word (`∧` and `and`);
 * - the operand order of `and`, `or`, `+`, `*`, `=`, `!=`, `iff`, `union` and `intersect`, with the nested chains of
 *   the first four read as one operation.
 *
 * Library terms and inputs the formula calls are named by their library name. An identity therefore holds for one
 * version of the library; compare only identities computed by the same version.
 *
 * Stated as differences on purpose: `a < b` and `b > a`, `a - b` and `-b + a`, a number written two ways, two spellings of
 * one type, and a rule written through a different shared term all keep different identities.
 */
export const definitionIdentityVersion = 1;

type Tree = string | number | boolean | null | Tree[];
const answerTag = "@answer";
const reservedAnswerNames = new Set(["D", "V", "H"]);
const flat = new Set(["and", "or", "+", "*"]);
const symmetric = new Set(["=", "!=", "iff", "union", "intersect"]);

/** For every shared term, which parameters carry the name of a shared answer, with that answer's type. */
const answerParameterCache = new WeakMap<CheckedPrelude, Map<string, Map<number, string>>>();
function answerParameters(prelude: CheckedPrelude): Map<string, Map<number, string>> {
  const known = answerParameterCache.get(prelude);
  if (known) return known;
  const result = new Map<string, Map<number, string>>();
  for (const [name, type] of Object.entries({ ...chosenAnswerPrimitives, ...sharedSchemaPrimitives })) result.set(name, new Map([[0, type]]));
  const terms = prelude.environment.terms;
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, declaration] of Object.entries(terms)) {
      if (!declaration.body) continue;
      const own = declaration.parameters.map(p => p.name);
      const walk = (node: Expr, bound: ReadonlySet<string>): void => {
        if (node.kind === "call" && node.children[0]?.kind === "name" && !bound.has(node.children[0].value!)) {
          const callee = result.get(node.children[0].value!);
          for (const [index, type] of callee ?? []) {
            const arg = node.children[index + 1];
            const at = arg?.kind === "name" && !bound.has(arg.value!) ? own.indexOf(arg.value!) : -1;
            if (at >= 0 && !result.get(name)?.has(at)) { result.set(name, (result.get(name) ?? new Map()).set(at, type)); changed = true; }
          }
        }
        const inner = node.binders?.length ? new Set([...bound, ...node.binders.map(b => b.name)]) : bound;
        node.children.forEach((child, index) => walk(child, node.binders?.length && index < outside(node) ? bound : inner));
      };
      walk(declaration.body, new Set());
    }
  }
  answerParameterCache.set(prelude, result);
  return result;
}

/** How many leading children of a node are read outside the scope of its binders. */
function outside(node: { kind: string; hasDomain?: boolean }): number {
  return node.kind === "let" || node.kind === "comprehension" || node.hasDomain ? 1 : 0;
}

interface Scan { uses: { type: string; name: string | undefined }[]; plain: Set<string> }
interface Context { prelude: CheckedPrelude; answers: Map<string, Map<number, string>>; parameters: Map<string, number>; scan: Scan; rename?: (type: string, name: string) => boolean }

function erased(tree: Tree): Tree {
  if (!Array.isArray(tree)) return tree;
  return tree[0] === answerTag ? [answerTag, tree[1], ""] : tree.map(erased);
}
const shape = (tree: Tree) => JSON.stringify(erased(tree));

function build(node: TypedExpr, bound: ReadonlyMap<string, number>, depth: number, context: Context): Tree {
  const again = (child: TypedExpr, inner: ReadonlyMap<string, number> = bound, at: number = depth) => build(child, inner, at, context);
  switch (node.kind) {
    case "name": {
      const name = node.value!;
      if (bound.has(name)) return ["bound", bound.get(name)!];
      if (context.parameters.has(name)) return ["parameter", context.parameters.get(name)!];
      return ["global", name];
    }
    case "literal": {
      context.scan.plain.add(node.value!);
      return ["literal", node.value!];
    }
    case "call": {
      const callee = node.children[0];
      const global = callee.kind === "name" && !bound.has(callee.value!) && !context.parameters.has(callee.value!);
      const positions = global ? context.answers.get(callee.value!) : undefined;
      const children = node.children.map((child, index) => {
        const type = index > 0 ? positions?.get(index - 1) : undefined;
        if (type === undefined) return again(child);
        const name = child.kind === "literal" ? child.value! : undefined;
        context.scan.uses.push({ type, name });
        if (name === undefined) return again(child);
        return context.rename?.(type, name) ? [answerTag, type, name] : ["literal", name];
      });
      return ["call", children];
    }
    case "binary": {
      const op = node.value!;
      if (flat.has(op)) {
        const operands: TypedExpr[] = [];
        const gather = (x: TypedExpr) => { if (x.kind === "binary" && x.value === op) x.children.forEach(gather); else operands.push(x); };
        gather(node);
        return ["nary", op, operands.map(x => again(x)).sort((a, b) => compareText(shape(a), shape(b)))];
      }
      const children = node.children.map(x => again(x));
      if (symmetric.has(op)) children.sort((a, b) => compareText(shape(a), shape(b)));
      return ["binary", op, children];
    }
    default: {
      const binders = node.binders ?? [];
      const inner = new Map(bound);
      binders.forEach((binder, index) => inner.set(binder.name, depth + index));
      const edge = binders.length ? outside(node) : node.children.length;
      return [node.kind, node.value ?? null, node.inclusive ?? false, node.hasDomain ?? false,
        binders.map(binder => binder.type ? typeName(binder.type) : null),
        node.children.map((child, index) => index < edge ? again(child) : again(child, inner, depth + binders.length))];
    }
  }
}
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Number the shared answers by first use, reading the tree in its final order. */
function numberAnswers(tree: Tree, seen: Map<string, number>): Tree {
  if (!Array.isArray(tree)) return tree;
  if (tree[0] === answerTag) {
    const key = JSON.stringify([tree[1], tree[2]]);
    if (!seen.has(key)) seen.set(key, seen.size);
    return [answerTag, tree[1], seen.get(key)!];
  }
  return tree.map(child => numberAnswers(child, seen));
}

/**
 * The identity of one checked definition against the shared prelude, or undefined when the definition did not pass
 * the checker. Safe to call on any definition.
 */
export function definitionIdentity(definition: CustomDefinition, prelude: CheckedPrelude = defaultCasePrelude()): string | undefined {
  const checked = definition.checked;
  if (!checked) return undefined;
  const names = Object.keys(definition.parameters);
  const types = customParameterTypes(definition, prelude);
  const contract = customDefinitionContract(definition, prelude);
  if (names.some(name => !types[name])) return undefined;
  const header = names.map(name => {
    const raw = definition.parameters[name];
    const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const entry = contract.parameters[name];
    const decoded = entry && "default" in entry ? entry.default : undefined;
    const text = typeof record.default === "string" ? record.default.trim().replace(/\s+/g, " ") : record.default;
    const shared = typeof record.shared === "object" && record.shared !== null ? Object.fromEntries(Object.entries(record.shared).sort(([a], [b]) => compareText(a, b))) : null;
    return [typeName(types[name]), !entry || entry.required, decoded === undefined ? null : decoded, entry?.required || decoded !== undefined ? null : text ?? null, shared];
  });
  const answers = answerParameters(prelude);
  const parameters = new Map(names.map((name, index) => [name, index]));
  const scan: Scan = { uses: [], plain: new Set() };
  build(checked.ast, new Map(), 0, { prelude, answers, parameters, scan });
  // A literal answer name is renamed only when every answer of its type is named by a literal and the same text is never
  // used for anything else, so a renamed name can never meet another way of naming the same answer.
  const open = new Set(scan.uses.filter(use => use.name === undefined).map(use => use.type));
  const rename = (type: string, name: string) => !open.has(type) && !scan.plain.has(name) && !reservedAnswerNames.has(name);
  const second: Scan = { uses: [], plain: new Set() };
  const body = numberAnswers(build(checked.ast, new Map(), 0, { prelude, answers, parameters, scan: second, rename }), new Map());
  return JSON.stringify([definitionIdentityVersion, header, body]);
}

/** The identity of every custom definition a case file carries, by the definition's `#id` or URL. */
export function definitionIdentities(file: SemanticFile): Map<string, string | undefined> {
  const prelude = defaultCasePrelude();
  return new Map([...fileDefinitions(file)].map(([url, definition]) => [url, definitionIdentity(definition, prelude)]));
}
