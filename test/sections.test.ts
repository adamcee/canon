// A type can list the `##` sections its files must have, and `canon check` then checks their bodies.
import { describe, expect, test } from 'vitest'
import { canon, project } from './helpers.ts'

const config = 'canon: 1\nsources: [agents, shared]\ntargets: ["agents/*.md"]\nout: dist\n'
const header = '---\ncanon-type: problem\n---\n'

/** Runs `canon check` on a project with one problem file, whose body is `body`. */
const check = (body: string, schema = '{ "x-canon-sections": ["Prompt", "Answer"] }') =>
	canon(
		'check',
		project({
			'canon.yaml': config,
			'agents/reviewer.md': 'Text.\n',
			'shared/problem.md': header + body,
			'schemas/problem.json': schema,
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

	test('a list that is not heading texts fails on the schema', () => {
		expect(check('# Sums\n', '{ "x-canon-sections": "Prompt" }').stderr).toMatch(
			/^schemas\/problem\.json:1: this schema is not valid \(.*\); fix it\n/,
		)
	})
})
