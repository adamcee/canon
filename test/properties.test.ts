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
		'![[src/a]]',
		'![[src/b]]',
		'![[src/a#^n]]',
		'![[my file]]',
		'![[src/a#Heading]]',
		'![[src/b#Heading]]',
		'# Heading',
		'## Heading',
		'Heading',
		'-------',
		'![[diagram.png]]',
		'See ![[src/b]] here.',
		'`![[src/a]]` in code',
		'    ![[src/b]]',
		'# ![[src/a]]',
		'- ![[src/b]]',
		'  ![[src/a]]',
		'> ![[src/a]]',
		'| ![[src/a]] |',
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

test('after a clean check, no target holds `![[` outside code', () => {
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
				expect(header).not.toContain('![[')
				expect(outsideCode(text.slice(header.length))).not.toContain('![[')
			}
		}),
		{ numRuns: 500 },
	)
})
