// A type can list the `##` sections its files must have, and `canon check` then checks their bodies.
import { describe, expect, test } from 'vitest'
import { canon, project } from './helpers.ts'

const config = 'canon: 1\nsources: [agents, shared]\ntargets: ["agents/*.md"]\nout: dist\n'
const header = '---\ncanon-type: problem\n---\n'

/** Runs `canon check` on a project with one problem file, whose body is `body`. */
const check = (
	body: string,
	schema = '{ "x-canon-sections": ["Prompt", "Answer"] }',
	others: Record<string, string> = {},
) =>
	canon(
		'check',
		project({
			'canon.yaml': config,
			'agents/reviewer.md': 'Text.\n',
			'shared/problem.md': header + body,
			'schemas/problem.json': schema,
			...others,
		}),
	)

const passes = { code: 0, stdout: 'canon: 1 target(s), no problems\n', stderr: '' }
const fails = (...messages: string[]) => ({
	code: 1,
	stdout: '',
	stderr: `${messages.map((message) => `shared/problem.md:${message}\n`).join('')}canon: ${messages.length} problem(s)\n`,
})

describe('a typed file has one title, and it is the first heading', () => {
	test('a file with no `#` heading fails', () => {
		expect(check('## Prompt\n\nAdd 2 and 3.\n\n## Answer\n\n5\n')).toEqual(
			fails('4: the problem file has no title; start its text with one `# ` heading'),
		)
	})

	test('a file with two `#` headings fails at the second', () => {
		expect(check('# Sums\n\n## Prompt\n\nAdd 2 and 3.\n\n## Answer\n\n5\n\n# More\n')).toEqual(
			fails('14: `# More` is a second title; a problem file has one `# ` heading'),
		)
	})

	test('a heading before the title fails', () => {
		expect(check('## Prompt\n\nAdd 2 and 3.\n\n# Sums\n\n## Answer\n\n5\n')).toEqual(
			fails('4: `## Prompt` comes before the title; put the `# ` heading first'),
		)
	})
})

describe('each listed section appears once, with text under it', () => {
	test('a missing section fails at the title', () => {
		expect(check('# Sums\n\n## Prompt\n\nAdd 2 and 3.\n')).toEqual(
			fails('4: the problem file has no `## Answer` section; add one'),
		)
	})

	test('a section listed twice fails at the second', () => {
		expect(check('# Sums\n\n## Prompt\n\nAdd 2 and 3.\n\n## Answer\n\n5\n\n## Answer\n\nFive\n')).toEqual(
			fails('14: `## Answer` appears twice; a problem file has one'),
		)
	})

	test('a section with only blank lines under it fails', () => {
		expect(check('# Sums\n\n## Prompt\n\n\n\n## Answer\n\n5\n')).toEqual(
			fails('6: `## Prompt` is empty; write its text under the heading'),
		)
	})

	test('a section with only a comment under it fails', () => {
		expect(check('# Sums\n\n## Prompt\n\n<!-- write the prompt here -->\n\n## Answer\n\n5\n')).toEqual(
			fails('6: `## Prompt` is empty; write its text under the heading'),
		)
	})

	test('a section whose only line is an include passes', () => {
		expect(
			check('# Sums\n\n## Prompt\n\n<!-- canon-include: shared/prompt -->\n\n## Answer\n\n5\n', undefined, {
				'shared/prompt.md': 'Add 2 and 3.\n',
			}),
		).toEqual(passes)
	})

	test('a section whose only text is in a subsection passes', () => {
		expect(check('# Sums\n\n## Prompt\n\n### Part one\n\nAdd 2 and 3.\n\n## Answer\n\n5\n')).toEqual(passes)
	})

	test('a heading inside a code block is not a heading', () => {
		expect(check('# Sums\n\n## Prompt\n\n```\n## Answer\n```\n')).toEqual(
			fails('4: the problem file has no `## Answer` section; add one'),
		)
	})

	test('a file that meets every rule passes, with sections the type does not list and in any order', () => {
		expect(check('# Sums\n\n## Answer\n\n5\n\n## Hints\n\n## Prompt\n\nAdd 2 and 3.\n')).toEqual(passes)
	})
})

describe('the schema lists the sections', () => {
	test('a type that lists no sections checks nothing in the body', () => {
		expect(check('## Prompt\n\n# One\n\n# Two\n', '{}')).toEqual(passes)
	})

	const misplaced = (file: string) => ({
		code: 1,
		stdout: '',
		stderr: `${file}:1: move \`x-canon-sections\` to the top of the type's own schema in schemas/; canon reads it only there\ncanon: 1 problem(s)\n`,
	})

	test('a list below the root of the schema fails on the schema', () => {
		expect(check('Add 2 and 3.\n', '{ "allOf": [{ "x-canon-sections": ["Prompt"] }] }')).toEqual(
			misplaced('schemas/problem.json'),
		)
	})

	test('a list in a schema the type refers to with `$ref` fails on that schema', () => {
		expect(
			check('Add 2 and 3.\n', '{ "$ref": "shared/base.json" }', {
				'schemas/shared/base.json': '{ "x-canon-sections": ["Prompt"] }',
			}),
		).toEqual(misplaced('schemas/shared/base.json'))
	})

	test('a type that takes its header from another type with a list, and has no list of its own, fails', () => {
		expect(
			check('Add 2 and 3.\n', '{ "$ref": "base.json" }', {
				'schemas/base.json': '{ "x-canon-sections": ["Prompt"] }',
			}),
		).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'schemas/problem.json:1: this schema takes no sections from schemas/base.json; copy its `x-canon-sections` list here\ncanon: 1 problem(s)\n',
		})
	})

	test('a type that uses a type with a list for one header key passes', () => {
		expect(
			check('Add 2 and 3.\n', '{ "properties": { "related": { "$ref": "base.json" } } }', {
				'schemas/base.json': '{ "x-canon-sections": ["Prompt"] }',
			}),
		).toEqual(passes)
	})

	test('a type that takes a list from `allOf` at its root fails', () => {
		expect(
			check('Add 2 and 3.\n', '{ "allOf": [{ "$ref": "base.json" }] }', {
				'schemas/base.json': '{ "x-canon-sections": ["Prompt"] }',
			}),
		).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'schemas/problem.json:1: this schema takes no sections from schemas/base.json; copy its `x-canon-sections` list here\ncanon: 1 problem(s)\n',
		})
	})

	test('a shared schema that refers to a type with a list passes', () => {
		expect(
			check('Add 2 and 3.\n', '{}', {
				'schemas/shared/h.json': '{ "$ref": "../base.json" }',
				'schemas/base.json': '{ "x-canon-sections": ["Prompt"] }',
			}),
		).toEqual(passes)
	})

	test('a type with its own list uses only its own, not the list of a type it refers to', () => {
		expect(
			check(
				'# Sums\n\n## Prompt\n\nAdd 2 and 3.\n',
				'{ "$ref": "base.json", "x-canon-sections": ["Prompt"] }',
				{
					'schemas/base.json': '{ "x-canon-sections": ["Answer"] }',
				},
			),
		).toEqual(passes)
	})

	test('a list that is not heading texts fails on the schema', () => {
		expect(check('# Sums\n', '{ "x-canon-sections": "Prompt" }').stderr).toMatch(
			/^schemas\/problem\.json:1: this schema is not valid \(.*\); fix it\n/,
		)
	})
})
