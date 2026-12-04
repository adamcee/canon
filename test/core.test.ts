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

test('includes nest and follow the indentation of the include', () => {
	const result = build({
		'src/entry.md': '- Step one\n\n  ![[outer]]\n',
		'src/outer.md': '---\ncanon-id: outer\n---\nOuter text.\n\n![[inner#Tone]]\n',
		'src/inner.md':
			'---\ncanon-id: inner\n---\nNot included.\n\n## Tone\n\n- Be brief.\n- Be plain.\n\n## Not included\n',
	})
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe(
		'- Step one\n\n  Outer text.\n\n  ## Tone\n\n  - Be brief.\n  - Be plain.\n',
	)
})

test('mistakes are reported with the file, the line and a fix', () => {
	expect(
		messages({
			'src/entry.md': '---\nname: a\n---\n![[rulez]]\n\n![[src/loop#Loop]]\n',
			'src/rules.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/copy.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/loop.md': '# Loop\n\n![[src/loop#Loop]]\n',
		}),
	).toEqual([
		'src/entry.md:4: no file has the id "rulez"; did you mean "rules"?',
		'src/loop.md:3: this include makes a cycle: src/loop#Loop → src/loop#Loop; remove one of these includes',
		'src/rules.md:1: src/copy.md already has the id "rules"; change one',
	])
})

describe('an include can name a section by its heading', () => {
	const rules = [
		'---',
		'canon-id: rules',
		'---',
		'# Rules',
		'',
		'## Tone',
		'',
		'Be plain.',
		'',
		'### Examples',
		'',
		'![[examples]]',
		'',
		'## Length',
		'',
		'Be brief.',
		'',
	].join('\n')

	test('the section runs from its heading to the next heading of the same level, subsections included', () => {
		const result = build({
			'src/entry.md': 'Intro.\n\n![[rules#Tone]]\n\nEnd.\n',
			'src/rules.md': rules,
			'src/examples.md': '---\ncanon-id: examples\n---\nSay "use", not "utilize".\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(
			'Intro.\n\n## Tone\n\nBe plain.\n\n### Examples\n\nSay "use", not "utilize".\n\nEnd.\n',
		)
		expect(result.lock[0].sources.map((s) => [s.id, s.lines])).toEqual([
			['examples', [[9, 9]]],
			['rules', [[3, 8]]],
			[
				'src/entry',
				[
					[1, 2],
					[10, 11],
				],
			],
		])
	})

	test.each([
		[
			'the last section runs to the end of the file',
			'# Rules\n\n## Tone\n\nBe plain.\n\n## Length\n\nBe brief.\n\n- Short lines.\n',
			'Length',
			'## Length\n\nBe brief.\n\n- Short lines.\n',
		],
		[
			'a section stops at a heading of a higher level',
			'## Tone\n\nBe plain.\n\n# Other\n\nText.\n',
			'Tone',
			'## Tone\n\nBe plain.\n',
		],
		[
			'a setext heading names a section',
			'Tone\n----\n\nBe plain.\n\nLength\n------\n\nBe brief.\n',
			'Tone',
			'Tone\n----\n\nBe plain.\n',
		],
		[
			'a heading is matched as written',
			'## The `check` command\n\nIt writes nothing.\n',
			'The `check` command',
			'## The `check` command\n\nIt writes nothing.\n',
		],
		[
			'a heading that ends in `]` can be named',
			'## Options [deprecated]\n\nOld.\n\n## Next\n',
			'Options [deprecated]',
			'## Options [deprecated]\n\nOld.\n',
		],
		[
			'a setext heading over two lines is named with its lines joined by a space',
			'Tone and\nlength\n---\n\nBe plain.\n',
			'Tone and length',
			'Tone and\nlength\n---\n\nBe plain.\n',
		],
	])('%s', (_, text, heading, expected) => {
		const result = build({ 'src/entry.md': `![[src/rules#${heading}]]\n`, 'src/rules.md': text })
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(expected)
	})

	test('an include that names no heading fails the check and says which headings there are', () => {
		expect(
			messages({
				'src/entry.md':
					'![[rules#Tones]]\n\n![[rules#Style]]\n\n![[src/plain#Tone]]\n\n![[src/quoted#Quoted]]\n\n![[src/setext#Tone]]\n\n![[rules#Length|length]]\n\n![[rules#Nope|alias]]\n\n![[src/pipe#A | C]]\n',
				'src/rules.md': '---\ncanon-id: rules\n---\n# Rules\n\n## Tone\n\n> ## Quoted\n\n## Length\n',
				'src/plain.md': 'Text.\n',
				'src/quoted.md': '> ## Quoted\n\n- ## Listed\n',
				'src/setext.md': 'Tone and\nlength\n---\n',
				'src/pipe.md': '## A | B\n',
			}),
		).toEqual([
			'src/entry.md:11: `![[rules#Length|length]]` holds an alias after `|`, which canon does not support; write `![[rules#Length]]`',
			'src/entry.md:13: "rules" has no heading "Nope|alias"; its headings are "Rules", "Tone" and "Length"',
			'src/entry.md:15: "src/pipe" has no heading "A | C"; did you mean "A | B"? Its headings are "A | B"',
			'src/entry.md:1: "rules" has no heading "Tones"; did you mean "Tone"? Its headings are "Rules", "Tone" and "Length"',
			'src/entry.md:3: "rules" has no heading "Style"; its headings are "Rules", "Tone" and "Length"',
			'src/entry.md:5: "src/plain" has no heading "Tone"; it has no top-level headings, so include the whole file',
			'src/entry.md:7: "src/quoted" has no heading "Quoted"; it has no top-level headings, so include the whole file',
			'src/entry.md:9: "src/setext" has no heading "Tone"; its headings are "Tone and length"',
		])
	})

	test('an include that names a heading used twice in a file fails the check', () => {
		expect(
			messages({
				'src/entry.md': '![[rules#Tone]]\n',
				'src/rules.md': '---\ncanon-id: rules\n---\n## Tone\n\nBe plain.\n\n## Tone\n\nBe kind.\n',
			}),
		).toEqual(['src/entry.md:1: "rules" has the heading "Tone" more than once, on lines 4 and 8; rename one'])
	})

	test('an include that names a `^name` block fails the check and says to name a heading', () => {
		expect(
			messages({
				'src/entry.md': '![[rules#^tone]]\n',
				'src/rules.md': '---\ncanon-id: rules\n---\nText.\n',
			}),
		).toEqual([
			'src/entry.md:1: `![[rules#^tone]]` names a `^name` block, which canon does not support; name a heading instead, as in `![[rules#Heading]]`',
		])
	})

	test('a `^name` line is ordinary text and reaches the target unchanged', () => {
		const text = 'A paragraph.\n^para\n\n| a |\n|---|\n\n^table\n\nEnd.\n'
		const result = build({ 'src/entry.md': text })
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(text)
	})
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
		'is not an include: write `![[id]]` or `![[id#Heading]]`, with an id of letters, digits, ".", "-", "_" and "/"; or put it in backticks to keep it as text'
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
		[
			'two section includes on one line',
			'![[src/a#A]] and ![[src/a#B]]\n',
			[`1: \`![[src/a#A]]\` ${alone}`, `1: \`![[src/a#B]]\` ${alone}`],
		],
		[
			'a section include ending in `]` inside a sentence',
			'Text ![[src/a#Options [deprecated]]] here.\n',
			[`1: \`![[src/a#Options [deprecated]]]\` ${alone}`],
		],
		['an id with a space', '![[my file]]\n', [`1: \`![[my file]]\` ${unreadable}`]],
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
