import { expect, test } from 'bun:test';
import { rulePages } from '../../src/evaluator/library';
import { evaluatorLibrary } from '../../src/evaluator-library';
import { compilePublicLibrary } from '../../src/documents';
import { defaultCasePrelude } from '../../src/declaration-library';

async function source(name: string) {
  const file = `rules/${name}.md`;
  return { file, text: await Bun.file(file).text() };
}

test('looking up a bound rule compiles its block once and leaves unrelated pages untouched', async () => {
  const block = await source('difference-line');
  const bound = await source('whispers-5');
  const other = { file: 'rules/other.md', get text(): string { throw new Error('unrelated page'); } };
  const pages = rulePages(new Map([
    ['difference-line', block], ['whispers-5', bound], ['other', other],
  ]), new Map([['whispers-5', 'difference-line']]));
  expect([...pages.keys()]).toContain('other');
  const reference = compilePublicLibrary([
    { file: 'rules/predicates.md', text: '---\ndocument: prelude\n---\n' }, block, bound,
  ], () => ({ value: defaultCasePrelude(), diagnostics: [] }));
  expect(reference.diagnostics).toEqual([]);
  const page = pages.get('whispers-5');
  expect(page).toEqual(reference.value!.rules.get('whispers-5'));
  block.text = bound.text = '';
  expect(pages.get('whispers-5')).toBe(page);
  expect(pages.get('difference-line')).toEqual(reference.value!.rules.get('difference-line'));
  expect(() => pages.get('other')).toThrow('unrelated page');
});

test('all generated aliases resolve and each rule keeps its identity', () => {
  const { rules, aliases } = evaluatorLibrary();
  const names = new Set(rules.keys());
  for (const target of aliases.values()) expect(names.has(target)).toBe(true);
  for (const name of names) expect(rules.get(name)).toBe(rules.get(name));
});
