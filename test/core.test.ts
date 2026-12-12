import { describe, expect, test } from 'vitest'
import { lockText } from '../src/lock.ts'
import { type Config, tangle } from '../src/tangle.ts'

const config: Config = { sources: ['src'], targets: ['src/entry*.md'], out: 'dist', lineEnding: 'lf' }
const build = (files: Record<string, string>) => tangle(config, new Map(Object.entries(files)))
const messages = (files: Record<string, string>) =>
	build(files).problems.map((p) => `${p.file}:${p.line}: ${p.message}`)

test("a file that uses none of canon's syntax comes out byte for byte the same", () => {
	const text =
		'---\nname: a\n---\n# Title\n\n```\n<!-- canon-include: not-an-include -->\n```\n\nText with `<!-- canon-include: code -->`.'
	const result = build({ 'src/entry.md': text })
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe(text)
})

test('an include is replaced by the file it names, and the lock says which lines came from where', () => {
	const result = build({
		'src/entry.md': '---\nname: a\n---\n\n<!-- canon-include: rules -->\n\n# Role\n',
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
				'src/entry.md': '---\nname: a\n---\n\n<!-- canon-include: rules -->\n\n# Role\n',
				'src/shared.md': '---\ncanon-id: rules\n---\n\n# Rules\n\nBe kind.\n\n',
			}).lock,
		),
	)
})

test('includes nest and follow the indentation of the include', () => {
	const result = build({
		'src/entry.md': '- Step one\n\n  <!-- canon-include: outer -->\n',
		'src/outer.md': '---\ncanon-id: outer\n---\nOuter text.\n\n<!-- canon-include: inner#Tone -->\n',
		'src/inner.md':
			'---\ncanon-id: inner\n---\nNot included.\n\n## Tone\n\n- Be brief.\n- Be plain.\n\n## Not included\n',
	})
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe(
		'- Step one\n\n  Outer text.\n\n  ## Tone\n\n  - Be brief.\n  - Be plain.\n',
	)
})

test('an include needs only a line of its own, and can follow a list marker', () => {
	const result = build({
		'src/entry.md':
			'Intro.\n<!-- canon-include: src/a -->\n<!-- canon-include: src/a -->\n- <!-- canon-include: src/b#Tone -->\n',
		'src/a.md': 'A.\n',
		'src/b.md': '## Tone\nBe plain.\n',
	})
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe('Intro.\nA.\nA.\n- ## Tone\n  Be plain.\n')
})

test('the spaces inside an include are optional, and tabs work too', () => {
	const result = build({
		'src/entry.md':
			'<!--canon-include:src/a-->\n\n<!--\tcanon-include :\tsrc/b#Tone\t-->\n\n<!--canon-include:src/a--->\n',
		'src/a.md': 'A.\n',
		'src/a-.md': 'A dash.\n',
		'src/b.md': '## Tone\n',
	})
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe('A.\n\n## Tone\n\nA dash.\n')
})

test('mistakes are reported with the file, the line and a fix', () => {
	expect(
		messages({
			'src/entry.md':
				'---\nname: a\n---\n<!-- canon-include: rulez -->\n\n<!-- canon-include: src/loop#Loop -->\n',
			'src/rules.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/copy.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/loop.md': '# Loop\n\n<!-- canon-include: src/loop#Loop -->\n',
		}),
	).toEqual([
		'src/entry.md:4: no file has the id "rulez"; did you mean "rules"?',
		'src/loop.md:3: this include makes a cycle: src/loop#Loop → src/loop#Loop; remove one of these includes',
		'src/rules.md:2: src/copy.md already has the id "rules"; change one, or delete the link if one file links to the other',
	])
})

test('a second file with an id is reported at its canon-id line', () => {
	expect(
		messages({
			'src/entry.md': 'Text.\n',
			'src/a.md': '---\ncanon-id: rules\n---\nText.\n',
			'src/b.md': '---\nname: b\ndescription: B.\ncanon-id: rules\n---\nText.\n',
		}),
	).toEqual([
		'src/b.md:4: src/a.md already has the id "rules"; change one, or delete the link if one file links to the other',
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
		'<!-- canon-include: examples -->',
		'',
		'## Length',
		'',
		'Be brief.',
		'',
	].join('\n')

	test('the section runs from its heading to the next heading of the same level, subsections included', () => {
		const result = build({
			'src/entry.md': 'Intro.\n\n<!-- canon-include: rules#Tone -->\n\nEnd.\n',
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
		const result = build({
			'src/entry.md': `<!-- canon-include: src/rules#${heading} -->\n`,
			'src/rules.md': text,
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(expected)
	})

	test('an include that names no heading fails the check and says which headings there are', () => {
		expect(
			messages({
				'src/entry.md':
					'<!-- canon-include: rules#Tones -->\n\n<!-- canon-include: rules#Style -->\n\n<!-- canon-include: src/plain#Tone -->\n\n<!-- canon-include: src/quoted#Quoted -->\n\n<!-- canon-include: src/setext#Tone -->\n\n<!-- canon-include: src/pipe#A | C -->\n\n<!-- canon-include: rules#^tone -->\n',
				'src/rules.md': '---\ncanon-id: rules\n---\n# Rules\n\n## Tone\n\n> ## Quoted\n\n## Length\n',
				'src/plain.md': 'Text.\n',
				'src/quoted.md': '> ## Quoted\n\n- ## Listed\n',
				'src/setext.md': 'Tone and\nlength\n---\n',
				'src/pipe.md': '## A | B\n',
			}),
		).toEqual([
			'src/entry.md:1: "rules" has no heading "Tones"; did you mean "Tone"? Its headings are "Rules", "Tone" and "Length"',
			'src/entry.md:3: "rules" has no heading "Style"; its headings are "Rules", "Tone" and "Length"',
			'src/entry.md:5: "src/plain" has no heading "Tone"; it has no top-level headings, so include the whole file',
			'src/entry.md:7: "src/quoted" has no heading "Quoted"; it has no top-level headings, so include the whole file',
			'src/entry.md:9: "src/setext" has no heading "Tone"; its headings are "Tone and length"',
			'src/entry.md:11: "src/pipe" has no heading "A | C"; did you mean "A | B"? Its headings are "A | B"',
			'src/entry.md:13: "rules" has no heading "^tone"; did you mean "Tone"? Its headings are "Rules", "Tone" and "Length"',
		])
	})

	test('an include that names a heading used twice in a file fails the check', () => {
		expect(
			messages({
				'src/entry.md': '<!-- canon-include: rules#Tone -->\n',
				'src/rules.md': '---\ncanon-id: rules\n---\n## Tone\n\nBe plain.\n\n## Tone\n\nBe kind.\n',
			}),
		).toEqual(['src/entry.md:1: "rules" has the heading "Tone" more than once, on lines 4 and 8; rename one'])
	})
})

describe('every `canon-include` outside code that is not expanded fails the check', () => {
	const alone =
		'is not expanded, because an include must stand alone; give it a line of its own with a blank line above and below, or put it in backticks to keep it as text'
	const unreadable =
		'is not an include: write `<!-- canon-include: id -->` or `<!-- canon-include: id#Heading -->`, with an id of letters, digits, ".", "-", "_" and "/"; or put it in backticks to keep it as text'
	const after =
		'ends at its first `-->`, and text follows it on this line; move that text to a line of its own'
	const afterHeading = `${after}, or rename the heading if it holds \`-->\``
	const inBlock = (line: number) =>
		`this include is inside the HTML block that starts on line ${line}; put a blank line above and below it`
	const include = '<!-- canon-include: src/a -->'
	test.each([
		['an include inside a sentence', `See ${include} here.\n`, [`1: \`${include}\` ${alone}`]],
		['an include in a heading', `# ${include}\n`, [`1: \`${include}\` ${alone}`]],
		['an include in a table cell', `| x |\n|---|\n| ${include} |\n`, [`3: \`${include}\` ${alone}`]],
		['an include in an HTML block', `<div>\n${include}\n</div>\n`, [`2: ${inBlock(1)}`]],
		[
			'an include under a details line',
			`Text.\n\n<details>\n<summary>More</summary>\n${include}\n\n</details>\n`,
			[`5: ${inBlock(3)}`],
		],
		[
			'an include in the header',
			`---\nnote: "${include}"\n---\nText.\n`,
			['2: a header cannot hold `canon-include`; remove it'],
		],
		[
			'a misspelled include in the header',
			'---\nnote: "<!-- canon-includ: src/a -->"\n---\nText.\n',
			['2: a header cannot hold `canon-include`; remove it'],
		],
		[
			'an include after a header that holds a code fence',
			`---\nnote: |\n  \`\`\`\n---\nSee ${include}.\n`,
			[`5: \`${include}\` ${alone}`],
		],
		[
			'two section includes on one line',
			'<!-- canon-include: src/a#A --> <!-- canon-include: src/a#B -->\n',
			[
				`1: \`<!-- canon-include: src/a#A -->\` ${afterHeading}`,
				`1: \`<!-- canon-include: src/a#B -->\` ${alone}`,
			],
		],
		['text after an include', `${include} and more\n`, [`1: \`${include}\` ${after}`]],
		[
			'a heading that holds `-->`',
			'<!-- canon-include: src/a#Tone -- with --> arrow -->\n',
			[`1: \`<!-- canon-include: src/a#Tone -- with -->\` ${afterHeading}`],
		],
		[
			'an include under a comment left open',
			`<!-- note to self\n\n${include}\n`,
			['3: the comment opened on line 1 is not closed before this include; close it with `-->`'],
		],
		[
			'an include under a comment left open after a header',
			`---\nname: a\n---\nText.\n\n<!-- note\n${include}\n`,
			['7: the comment opened on line 6 is not closed before this include; close it with `-->`'],
		],
		[
			'an id with a space',
			'<!-- canon-include: my file -->\n',
			[`1: \`<!-- canon-include: my file -->\` ${unreadable}`],
		],
		[
			'an include with no closing `-->`',
			'<!-- canon-include: src/a\n',
			[`1: \`<!-- canon-include: src/a\` ${unreadable}`],
		],
		[
			'an include over several lines',
			'<!--\ncanon-include: src/a\n-->\n',
			[`2: \`canon-include: src/a\` ${unreadable}`],
		],
		[
			'an include in a block quote, reported once',
			`> ${include}\n`,
			['1: an include cannot sit inside a block quote; move it out of the quote'],
		],
	])('%s', (_, text, expected) => {
		expect(messages({ 'src/entry.md': text, 'src/a.md': 'A.\n' })).toEqual(
			expected.map((line) => `src/entry.md:${line}`),
		)
	})

	test('a `canon-include` in code is left as it is', () => {
		const text = `Text with \`${include}\`.\n\n\`\`\`\n${include}\n\`\`\`\n\n    ${include}\n`
		expect(messages({ 'src/entry.md': text, 'src/a.md': 'A.\n' })).toEqual([])
	})

	test('a mistake in a file that no target uses is still reported', () => {
		expect(
			messages({ 'src/entry.md': 'Text.\n', 'src/notes.md': `See ${include}.\n`, 'src/a.md': 'A.\n' }),
		).toEqual([`src/notes.md:1: \`${include}\` ${alone}`])
	})
})

describe('a comment that starts with a word close to `canon-include:` fails the check', () => {
	test.each([
		['`canon-includ:`', '<!-- canon-includ: src/a -->\n', 1, 'canon-includ:'],
		['`canon_include:`', '<!-- canon_include: src/a -->\n', 1, 'canon_include:'],
		['`canon-import:`', '<!-- canon-import: src/a -->\n', 1, 'canon-import:'],
		['`canon:`', '<!-- canon: src/a -->\n', 1, 'canon:'],
		['`canon-include` with no colon', '<!-- canon-include src/a -->\n', 1, 'canon-include'],
		['in a sentence', 'See <!-- Canon-Include: src/a --> here.\n', 1, 'Canon-Include:'],
		['with a space before the colon', '<!-- canon-includ : src/a -->\n', 1, 'canon-includ:'],
		['over two lines', '<!-- canon-includ:\nsrc/a -->\n', 1, 'canon-includ:'],
		['on the line after `<!--`', 'Text.\n\n<!--\ncanon-includ: src/a\n-->\n', 4, 'canon-includ:'],
		['in an HTML block', '<div>\n<!-- canon-includ: src/a -->\n</div>\n', 2, 'canon-includ:'],
		['in a details block', '<details>\n<!-- canon-includ: src/a -->\n', 2, 'canon-includ:'],
		['after another comment', 'Text.\n\n<!-- TODO --> <!-- canon-includ: src/a -->\n', 3, 'canon-includ:'],
	])('%s', (_, text, line, word) => {
		expect(messages({ 'src/entry.md': text, 'src/a.md': 'A.\n' })).toEqual([
			`src/entry.md:${line}: this comment starts with \`${word}\`; did you mean \`canon-include:\`?`,
		])
	})

	test('other comments are left alone', () => {
		const text =
			'<!-- TODO -->\n\n<!-- can we drop this? -->\n\n<!-- cannot: yet -->\n\nText <!-- note --> here.\n'
		const result = build({ 'src/entry.md': text })
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(text)
	})
})

test('`![[...]]` means nothing to canon and reaches the target as it is', () => {
	const text =
		'![[src/a]]\n\nSee ![[src/a#Tone]] here.\n\n![[diagram.png]]\n\n![[diagram.png|300]]\n\n![[nowhere]]\n'
	const result = build({ 'src/entry.md': text, 'src/a.md': '## Tone\n' })
	expect(result.problems).toEqual([])
	expect(result.targets.get('src/entry.md')).toBe(text)
})

test('a header with invalid YAML fails the check in that file', () => {
	expect(
		messages({
			'src/entry.md': '<!-- canon-include: src/rules -->\n',
			'src/rules.md': '---\nname: a: b\n---\nText.\n',
		}),
	).toEqual([
		'src/rules.md:2: the header is not valid YAML (nested mappings are not allowed in compact mappings); fix it',
	])
})

describe('a header that parses but cannot become data fails the check in that file', () => {
	test.each([
		['names no anchor', '---\nname: a\nkey: *x\n---\nText.\n'],
		['comes before its anchor', '---\nname: a\nkey: *x\nother: &x 1\n---\nText.\n'],
	])('an alias that %s gives one problem on its line', (_, text) => {
		expect(messages({ 'src/entry.md': text })).toEqual([
			'src/entry.md:3: the header is not valid YAML (unresolved alias *x); fix it',
		])
	})

	test('a header that expands to a huge value through aliases gives one problem', () => {
		const ten = (item: string) => `[${Array(10).fill(item).join(', ')}]`
		const text = `---\na: &a ${ten('1')}\nb: &b ${ten('*a')}\nc: ${ten('*b')}\n---\nText.\n`
		expect(messages({ 'src/entry.md': text })).toEqual([
			'src/entry.md:1: the header is not valid YAML (excessive alias count indicates a resource exhaustion attack); fix it',
		])
	})

	test('a typed file with an alias that names no anchor gives one problem', () => {
		const result = tangle(
			config,
			new Map([['src/entry.md', '---\ncanon-type: skill\nkey: *x\n---\nText.\n']]),
			new Map([['schemas/skill.json', '{ "required": ["name"] }']]),
		)
		expect(result.problems.map((p) => `${p.file}:${p.line}: ${p.message}`)).toEqual([
			'src/entry.md:3: the header is not valid YAML (unresolved alias *x); fix it',
		])
	})

	test('an alias whose anchor comes first still works', () => {
		const text = '---\nname: &x a\nother: *x\n---\nText.\n'
		const result = build({ 'src/entry.md': text })
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(text)
	})
})

describe('canon reads only header keys that start with `canon-`', () => {
	test('`canon-id` names the file, and the whole header reaches the target', () => {
		const result = build({
			'src/entry.md': '---\ncanon-id: entry\nid: 42\nname: a\n---\n\n<!-- canon-include: rules -->\n',
			'src/rules.md': '---\ncanon-id: rules\n---\nBe kind.\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(
			'---\ncanon-id: entry\nid: 42\nname: a\n---\n\nBe kind.\n',
		)
	})

	test('a plain `id:` key is not read, and the file keeps its path as its id', () => {
		expect(
			messages({
				'src/entry.md': '<!-- canon-include: rules -->\n',
				'src/rules.md': '---\nid: rules\n---\nBe kind.\n',
			}),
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
			'src/entry.md:4: unknown header key "canon-idd"; the canon keys are canon-id and canon-type',
		])
	})
})

test('problems sort by line number, so line 3 comes before line 13', () => {
	expect(
		messages({
			'src/entry.md': `${'Text.\n\n'.repeat(6)}<!-- canon-include: nowhere -->\n\n<!-- canon-include: nor-here -->\n`,
		}),
	).toEqual([
		'src/entry.md:13: no file has the id "nowhere"; check the spelling',
		'src/entry.md:15: no file has the id "nor-here"; check the spelling',
	])
	expect(
		messages({
			'src/entry.md': `Text.\n\n<!-- canon-include: nowhere -->\n${'\nText.\n'.repeat(5)}\n<!-- canon-include: nor-here -->\n`,
		}),
	).toEqual([
		'src/entry.md:3: no file has the id "nowhere"; check the spelling',
		'src/entry.md:15: no file has the id "nor-here"; check the spelling',
	])
})

test('a file that opens with a `---` rule, a line of prose and another `---` is read as a header, and fails the check', () => {
	expect(messages({ 'src/entry.md': '---\nA line of prose.\n---\nText.\n' })).toEqual([
		'src/entry.md:1: the header is not a list of `key: value` lines; fix its YAML',
	])
})

describe('a quoted-id hint quotes the id as YAML reads it, on the line of its key', () => {
	test.each([
		['a comment after the value', 'canon-id: 42 # note', 2, '42'],
		['a quoted key', 'name: a\n"canon-id": 42', 3, '42'],
		['a flow mapping over two lines', '{name: a,\n canon-id: true}', 3, 'true'],
	])('%s', (_, yaml, line, written) => {
		expect(messages({ 'src/entry.md': `---\n${yaml}\n---\nText.\n` })).toEqual([
			`src/entry.md:${line}: write the id in quotes, as in \`canon-id: "${written}"\``,
		])
	})

	test('a value whose text is not a good id gets the general id message', () => {
		expect(messages({ 'src/entry.md': '---\ncanon-id: +1\n---\nText.\n' })).toEqual([
			'src/entry.md:2: write the id as `canon-id: name`, using letters, digits, ".", "-", "_" and "/"',
		])
	})
})

describe('a byte-order mark', () => {
	test('does not hide the header, and the target keeps it', () => {
		const result = build({
			'src/entry.md': '\uFEFF---\ncanon-id: entry\n---\n<!-- canon-include: rules -->\n',
			'src/rules.md': '\uFEFF---\ncanon-id: rules\n---\nBe kind.\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe('\uFEFF---\ncanon-id: entry\n---\nBe kind.\n')
	})

	test('of an included file with no header is not copied into the target', () => {
		const result = build({
			'src/entry.md': 'Intro.\n\n<!-- canon-include: src/rules -->\n',
			'src/rules.md': '\uFEFFBe kind.\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe('Intro.\n\nBe kind.\n')
	})

	test('in a file with no header does not shift its headings, so a section is found by name', () => {
		const result = build({
			'src/entry.md': '<!-- canon-include: src/plain#Sub -->\n',
			'src/plain.md': '\uFEFF# Plain\n\nBody.\n\n## Sub\n\nText.\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe('## Sub\n\nText.\n')
	})

	test('before a block quote does not hide an include inside it', () => {
		expect(
			messages({ 'src/entry.md': '\uFEFF><!-- canon-include: src/r -->\n', 'src/r.md': 'R.\n' }),
		).toEqual(['src/entry.md:1: an include cannot sit inside a block quote; move it out of the quote'])
	})

	test('before an include stays on the first line of the included text only', () => {
		const result = build({
			'src/entry.md': '\uFEFF<!-- canon-include: src/r -->\n',
			'src/r.md': 'Line one.\nLine two.\n',
		})
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe('\uFEFFLine one.\nLine two.\n')
	})
})

describe('line endings', () => {
	const files = {
		'src/entry.md':
			'---\r\nname: a\r\n---\r\nIntro.\n\n<!-- canon-include: src/crlf -->\n\n<!-- canon-include: src/cr#Tone -->\n',
		'src/crlf.md': 'Line one.\r\nLine two.\r\n',
		'src/cr.md': '# Title\r\r## Tone\rBe plain.\r',
	}
	const target = '---\nname: a\n---\nIntro.\n\nLine one.\nLine two.\n\n## Tone\nBe plain.\n'

	test('a target gets LF only, whatever the line endings of its sources', () => {
		const result = build(files)
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(target)
	})

	test('with `lineEnding: crlf`, a target gets CRLF only', () => {
		const result = tangle({ ...config, lineEnding: 'crlf' }, new Map(Object.entries(files)))
		expect(result.problems).toEqual([])
		expect(result.targets.get('src/entry.md')).toBe(target.replaceAll('\n', '\r\n'))
	})

	test('a file with CR-only line endings is read line by line, and its problems name the right line', () => {
		expect(messages({ 'src/entry.md': 'Text.\r<!-- x -->\r\r<!-- canon-include: nowhere -->\r' })).toEqual([
			'src/entry.md:4: no file has the id "nowhere"; check the spelling',
		])
	})
})
