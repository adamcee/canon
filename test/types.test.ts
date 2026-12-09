// Document types: a file names its type with `canon-type`, and schemas/<type>.json checks its header.
import { describe, expect, test } from 'vitest'
import { type Config, tangle } from '../src/tangle.ts'

const config: Config = { sources: ['src'], targets: ['src/*.md'], out: 'dist' }
const messages = (files: Record<string, string>, schemas: Record<string, string> = {}) =>
	tangle(config, new Map(Object.entries(files)), new Map(Object.entries(schemas))).problems.map(
		(p) => `${p.file}:${p.line}: ${p.message}`,
	)

describe('`canon-type` names a type that has a schema file', () => {
	test('a type with a schema file passes', () => {
		expect(
			messages(
				{ 'src/entry.md': '---\nname: a\ncanon-type: skill\n---\nText.\n' },
				{ 'schemas/skill.json': '{}' },
			),
		).toEqual([])
	})

	test('an unknown type suggests a near one', () => {
		expect(
			messages({ 'src/entry.md': '---\ncanon-type: skil\n---\nText.\n' }, { 'schemas/skill.json': '{}' }),
		).toEqual(['src/entry.md:2: no type `skil`: there is no schemas/skil.json; did you mean `skill`?'])
	})

	test('a type in a project with no schemas/ fails', () => {
		expect(messages({ 'src/entry.md': '---\nname: a\ncanon-type: skill\n---\nText.\n' })).toEqual([
			'src/entry.md:3: no type `skill`: there is no schemas/skill.json; create it, or check the spelling',
		])
	})

	test('a schema in a subfolder is not a type', () => {
		expect(
			messages(
				{ 'src/entry.md': '---\ncanon-type: base\n---\nText.\n' },
				{ 'schemas/shared/base.json': '{}' },
			),
		).toEqual([
			'src/entry.md:2: no type `base`: there is no schemas/base.json; create it, or check the spelling',
		])
	})

	test.each([
		['a number', '42'],
		['a list', '[a]'],
		['a path', 'shared/base'],
		['a file name', 'skill.json'],
	])('a type written as %s fails', (_, value) => {
		expect(
			messages({ 'src/entry.md': `---\ncanon-type: ${value}\n---\nText.\n` }, { 'schemas/skill.json': '{}' }),
		).toEqual(['src/entry.md:2: write the type as a name, as in `canon-type: skill`'])
	})
})
