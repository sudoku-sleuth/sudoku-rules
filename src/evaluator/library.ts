import { defaultCasePrelude } from '../declaration-library.js';
import { compilePublicLibrary } from '../documents.js';
import type { CompiledPage, PageSource } from '../library.js';

/** A bound shorthand needs its own source and the block it binds. The library
 * checker rejects chained bindings. Plain aliases share the target definition. */
export function rulePages(sources: Map<string, PageSource>, bindings: Map<string, string>) {
  const compiled = new Map<string, CompiledPage>();
  function get(name: string): CompiledPage {
    const cached = compiled.get(name);
    if (cached) return cached;
    const source = sources.get(name);
    if (!source) throw new Error(`Unknown rule page: ${name}`);
    const pages = [{ file: 'rules/predicates.md', text: '---\ndocument: prelude\n---\n' }];
    const target = bindings.get(name);
    if (target) {
      const block = sources.get(target);
      if (!block) throw new Error(`Missing block for ${name}: ${target}`);
      pages.push(block);
    }
    pages.push(source);
    const result = compilePublicLibrary(pages, () => ({ value: defaultCasePrelude(), diagnostics: [] }));
    const page = result.value?.rules.get(name);
    if (!result.value || !page) throw new Error(`Cannot compile ${name}: ${JSON.stringify(result.diagnostics)}`);
    for (const [kind, rule] of result.value.rules) {
      if (!compiled.has(kind)) compiled.set(kind, rule);
    }
    return page;
  }
  return { keys: () => sources.keys(), get };
}
