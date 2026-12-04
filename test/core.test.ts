import { describe, expect, test } from 'vitest'
import { type Config, lockText, status, tangle } from '../src/tangle.ts'

const config: Config = { sources: ['src'], targets: ['src/entry*.md'], out: 'dist' }
const build = (files: Record<string, string>) => tangle(config, new Map(Object.entries(files)))
const messages = (files: Record<string, string>) =>
	build(files).problems.map((p) => `${p.file}:${p.line}: ${p.message}`)

test('a file with no include comes out byte for byte the same', () => {
	const text = '---\nname: a\n---\n# Title\r\n\n```\n![[not-an-include]]\n```\n\nText with `![[code]]`.'
	const result = build({ 'src/entry.md': text })
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe(text)
})

test('an include is replaced by the file it names, and the lock says which lines came from where', () => {
	const result = build({
		'src/entry.md': '---\nname: a\n---\n\n![[rules]]\n\n# Role\n',
		'src/shared.md': '---\ncanon-id: rules\n---\n\n# Rules\n\nBe kind.\n\n',
	})
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe('---\nname: a\n---\n\n# Rules\n\nBe kind.\n\n# Role\n')
	expect(result.lock[0].sources.map((s) => [s.id, s.lines])).toEqual([
		['rules', [[5, 7]]],
		[
			'src/entry',
			[
				[1, 4],
				[8, 9],
			],
		],
	])
	expect(lockText(result.lock)).toBe(
		lockText(
			build({
				'src/entry.md': '---\nname: a\n---\n\n![[rules]]\n\n# Role\n',
				'src/shared.md': '---\ncanon-id: rules\n---\n\n# Rules\n\nBe kind.\n\n',
			}).lock,
		),
	)
})

test('includes nest, follow the indentation of the include, and can name one block', () => {
	const result = build({
		'src/entry.md': '- Step one\n\n  ![[outer]]\n',
		'src/outer.md': '---\ncanon-id: outer\n---\nOuter text.\n\n![[inner#^tone]]\n',
		'src/inner.md':
			'---\ncanon-id: inner\n---\nNot included.\n\n- Be brief.\n- Be plain.\n\n^tone\n\nAlso not included.\n',
	})
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe(
		'- Step one\n\n  Outer text.\n\n  - Be brief.\n  - Be plain.\n',
	)
})

test('anchor lines never reach a target', () => {
	const result = build({ 'src/entry.md': 'A paragraph.\n^para\n\n| a |\n|---|\n\n^table\n\nEnd.\n' })
	expect(result.targets.get('src/entry.md')).toBe('A paragraph.\n\n| a |\n|---|\n\nEnd.\n')
})

test('mistakes are reported with the file, the line and a fix', () => {
	expect(
		messages({
			'src/entry.md': '---\nname: a\n---\n![[rulez]]\n\n![[src/loop]]\n\n![[rules#^nope]]\n',
			'src/rules.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/copy.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/loop.md': '![[src/loop]]\n',
		}),
	).toEqual([
		'src/entry.md:4: no file has the id "rulez"; did you mean "rules"?',
		'src/entry.md:8: "rules" has no anchor ^nope; check the spelling',
		'src/loop.md:1: this include makes a cycle: src/loop → src/loop; remove one of these includes',
		'src/rules.md:1: src/copy.md already has the id "rules"; change one',
	])
})

test('status tells current, stale, edited and missing apart', () => {
	const before = build({
		'src/entry.md': '![[src/rules]]\n',
		'src/entry2.md': 'Two.\n',
		'src/entry3.md': 'Three.\n',
		'src/rules.md': 'Old.\n',
	})
	const after = build({
		'src/entry.md': '![[src/rules]]\n',
		'src/entry2.md': 'Two.\n',
		'src/entry3.md': 'Three.\n',
		'src/entry4.md': 'Four.\n',
		'src/rules.md': 'New.\n',
	})
	const written = new Map([...before.targets, ['src/entry3.md', 'Edited by hand.\n']])
	expect(Object.fromEntries(status(after, written, lockText(before.lock)))).toEqual({
		'src/entry.md': 'stale',
		'src/entry2.md': 'current',
		'src/entry3.md': 'edited',
		'src/entry4.md': 'missing',
	})
})

describe('every `![[` outside code that is not expanded fails the check', () => {
	const alone =
		'is not expanded, because an include must stand alone; give it a line of its own with a blank line above and below, or put it in backticks to keep it as text'
	const unreadable =
		'is not an include: write `![[id]]` or `![[id#^name]]`, with an id of letters, digits, ".", "-", "_" and "/"; or put it in backticks to keep it as text'
	test.each([
		[
			'two includes on adjacent lines',
			'![[src/a]]\n![[src/a]]\n',
			[`1: \`![[src/a]]\` ${alone}`, `2: \`![[src/a]]\` ${alone}`],
		],
		['an include on the line under a text line', 'Text.\n![[src/a]]\n', [`2: \`![[src/a]]\` ${alone}`]],
		['an include inside a sentence', 'See ![[src/a]] here.\n', [`1: \`![[src/a]]\` ${alone}`]],
		['an include in a heading', '# ![[src/a]]\n', [`1: \`![[src/a]]\` ${alone}`]],
		['an include in a table cell', '| x |\n|---|\n| ![[src/a]] |\n', [`3: \`![[src/a]]\` ${alone}`]],
		['an include in an HTML block', '<div>\n![[src/a]]\n</div>\n', [`2: \`![[src/a]]\` ${alone}`]],
		[
			'an include in the header',
			'---\nnote: "![[src/a]]"\n---\nText.\n',
			['2: a header cannot hold `![[`; remove it'],
		],
		[
			'an include after a header that holds a code fence',
			'---\nnote: |\n  ```\n---\nSee ![[src/a]].\n',
			[`5: \`![[src/a]]\` ${alone}`],
		],
		['an id with a space', '![[my file]]\n', [`1: \`![[my file]]\` ${unreadable}`]],
		['a section named by heading', '![[src/a#Heading]]\n', [`1: \`![[src/a#Heading]]\` ${unreadable}`]],
		['an include with no closing brackets', '![[src/a\n', [`1: \`![[src/a\` ${unreadable}`]],
		[
			'an image embed on its own line',
			'![[diagram.png]]\n',
			[
				'1: `![[diagram.png]]` is an image embed, which canon does not support yet; use a Markdown image, such as `![text](diagram.png)`',
			],
		],
		[
			'an image embed with a size',
			'![[diagram.png|300]]\n',
			[
				'1: `![[diagram.png|300]]` is an image embed, which canon does not support yet; use a Markdown image, such as `![text](diagram.png)`',
			],
		],
		[
			'an image embed in a sentence',
			'See ![[diagram.png]].\n',
			[
				'1: `![[diagram.png]]` is an image embed, which canon does not support yet; use a Markdown image, such as `![text](diagram.png)`',
			],
		],
		[
			'an include in a block quote, reported once',
			'> ![[src/a]]\n',
			['1: an include cannot sit inside a block quote; move it out of the quote'],
		],
	])('%s', (_, text, expected) => {
		expect(messages({ 'src/entry.md': text, 'src/a.md': 'A.\n' })).toEqual(
			expected.map((line) => `src/entry.md:${line}`),
		)
	})

	test('a `![[` in code is left as it is', () => {
		const text = 'Text with `![[src/a]]`.\n\n```\n![[src/a]]\n```\n\n    ![[src/a]]\n'
		expect(messages({ 'src/entry.md': text, 'src/a.md': 'A.\n' })).toEqual([])
	})

	test('a mistake in a file that no target uses is still reported', () => {
		expect(
			messages({ 'src/entry.md': 'Text.\n', 'src/notes.md': 'See ![[src/a]].\n', 'src/a.md': 'A.\n' }),
		).toEqual([`src/notes.md:1: \`![[src/a]]\` ${alone}`])
	})
})

test('a header with invalid YAML fails the check in that file', () => {
	expect(
		messages({
			'src/entry.md': '![[src/rules]]\n',
			'src/rules.md': '---\nname: a: b\n---\nText.\n',
		}),
	).toEqual([
		'src/rules.md:2: the header is not valid YAML (nested mappings are not allowed in compact mappings); fix it',
	])
})

describe('canon reads only header keys that start with `canon-`', () => {
	test('`canon-id` names the file, and the whole header reaches the target', () => {
		const result = build({
			'src/entry.md': '---\ncanon-id: entry\nid: 42\nname: a\n---\n\n![[rules]]\n',
			'src/rules.md': '---\ncanon-id: rules\n---\nBe kind.\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(
			'---\ncanon-id: entry\nid: 42\nname: a\n---\n\nBe kind.\n',
		)
	})

	test('a plain `id:` key is not read, and the file keeps its path as its id', () => {
		expect(
			messages({ 'src/entry.md': '![[rules]]\n', 'src/rules.md': '---\nid: rules\n---\nBe kind.\n' }),
		).toEqual(['src/entry.md:1: no file has the id "rules"; check the spelling'])
	})

	test('a `canon-id` that YAML reads as a number must be written in quotes', () => {
		expect(messages({ 'src/entry.md': '---\ncanon-id: 42\n---\nText.\n' })).toEqual([
			'src/entry.md:2: write the id in quotes, as in `canon-id: "42"`',
		])
	})

	test('a bad `canon-id` and an unknown `canon-` key fail the check', () => {
		expect(
			messages({ 'src/entry.md': '---\nname: a\ncanon-id: my file\ncanon-idd: x\n---\nText.\n' }),
		).toEqual([
			'src/entry.md:3: write the id as `canon-id: name`, using letters, digits, ".", "-", "_" and "/"',
			'src/entry.md:4: unknown header key "canon-idd"; the only canon key is canon-id',
		])
	})
})
