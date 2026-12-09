// Rules that hold for any input. fast-check tries random files and shrinks a failure to the smallest one.
import fc from 'fast-check'
import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { expect, test } from 'vitest'
import { type Config, tangle } from '../src/tangle.ts'

const config: Config = { sources: ['src'], targets: ['src/*.md'], out: 'dist' }

/** The text with every code span and code block blanked out, as a Markdown reader sees it. */
function outsideCode(text: string): string {
	let out = text
	const visit = (node: Nodes): void => {
		if ((node.type === 'code' || node.type === 'inlineCode') && node.position) {
			const { start, end } = node.position
			out = out.slice(0, start.offset) + ' '.repeat(end.offset! - start.offset!) + out.slice(end.offset)
		}
		if ('children' in node) for (const child of node.children) visit(child)
	}
	visit(fromMarkdown(text))
	return out
}

// Lines that mix includes, near-includes, headings, code and other blocks, plus any random text.
const line = fc.oneof(
	fc.constantFrom(
		'<!-- canon-include: src/a -->',
		'<!-- canon-include: src/b -->',
		'<!-- canon-include: src/a#^n -->',
		'<!-- canon-include: my file -->',
		'<!-- canon-include: src/a#Heading -->',
		'<!-- canon-include: src/b#Heading -->',
		'# Heading',
		'## Heading',
		'Heading',
		'-------',
		'![[src/a]]',
		'See <!-- canon-include: src/b --> here.',
		'`<!-- canon-include: src/a -->` in code',
		'    <!-- canon-include: src/b -->',
		'# <!-- canon-include: src/a -->',
		'- <!-- canon-include: src/b -->',
		'  <!-- canon-include: src/a -->',
		'> <!-- canon-include: src/a -->',
		'| <!-- canon-include: src/a --> |',
		'<!-- canon-includ: src/a -->',
		'<!--',
		'-->',
		'<div>',
		'</div>',
		'```',
		'~~~',
		'---',
		'^n',
		'Text.',
		'Café ✓',
		'',
	),
	fc.string(),
)
const file = fc.array(line, { maxLength: 10 }).map((lines) => lines.join('\n'))

test('after a clean check, no target holds `canon-includ` outside code', () => {
	fc.assert(
		fc.property(file, file, file, (entry, a, b) => {
			const result = tangle(
				config,
				new Map([
					['src/entry.md', entry],
					['src/a.md', a],
					['src/b.md', b],
				]),
			)
			if (result.problems.length > 0) return
			for (const text of result.targets.values()) {
				// Tools that read a target set its header aside and parse the rest as Markdown.
				const header = /^---[ \t]*\r?\n(?:.*\r?\n)*?---[ \t]*(?:\r?\n|$)/.exec(text)?.[0] ?? ''
				expect(header).not.toContain('canon-includ')
				expect(outsideCode(text.slice(header.length))).not.toContain('canon-includ')
			}
		}),
		{ numRuns: 500 },
	)
})

test('schemas change nothing for files with no `canon-type`', () => {
	const schemas = new Map([
		['schemas/base.json', '{ "type": "object", "required": ["description"] }'],
		['schemas/skill.json', '{ "$ref": "base.json", "unevaluatedProperties": false }'],
	])
	// A header with keys that the skill type would reject, as in a file that is not typed.
	const header = fc.constantFrom('', '---\nmodle: opus\n---\n', '---\ncanon-id: x\nname: 1\n---\n')
	fc.assert(
		fc.property(header, file, file, (top, entry, a) => {
			const files = new Map([
				['src/entry.md', top + entry],
				['src/a.md', a],
			])
			expect(tangle(config, files, schemas)).toEqual(tangle(config, files))
		}),
		{ numRuns: 200 },
	)
})
