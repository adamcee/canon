// Rules that hold for any input. fast-check tries random files and shrinks a failure to the smallest one.
import fc from 'fast-check'
import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { expect, test } from 'vitest'
import { lockText, readLock, sameLock, status } from '../src/lock.ts'
import { type Config, tangle } from '../src/tangle.ts'

const config: Config = { sources: ['src'], targets: ['src/*.md'], out: 'dist', lineEnding: 'lf' }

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

// Many runs each: a busy CI machine needs more than the default five seconds.
const SLOW = { timeout: 30_000 }

test('after a clean check, no target holds `canon-includ` outside code', SLOW, () => {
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

test('schemas change nothing for files with no `canon-type`', SLOW, () => {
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

test('any order of the input files gives the same lock bytes', SLOW, () => {
	const ordered = fc.tuple(file, file, file).chain(([entry, a, b]) => {
		const files: [string, string][] = [
			['src/entry.md', entry],
			['src/a.md', a],
			['src/b.md', b],
		]
		return fc.tuple(fc.constant(files), fc.shuffledSubarray(files, { minLength: files.length }))
	})
	fc.assert(
		fc.property(ordered, ([files, shuffled]) => {
			expect(lockText(tangle(config, new Map(shuffled)).lock)).toBe(
				lockText(tangle(config, new Map(files)).lock),
			)
		}),
		{ numRuns: 200 },
	)
})

/** The same JSON with each object's keys in the order `rank` gives them. */
function shuffleKeys(value: unknown, rank: (key: string) => number): unknown {
	if (Array.isArray(value)) return value.map((item) => shuffleKeys(item, rank))
	if (typeof value !== 'object' || value === null) return value
	return Object.fromEntries(
		Object.entries(value)
			.sort(([a], [b]) => rank(a) - rank(b))
			.map(([key, item]) => [key, shuffleKeys(item, rank)]),
	)
}

test('tangle then status reports every target current, even after the lock is reshaped', SLOW, () => {
	// Paragraphs and includes, each its own block. A file includes only files after it, so includes never loop.
	const text = fc.oneof(
		fc.constantFrom('Text.', '# Heading', '## Heading', '- item', 'Café ✓'),
		fc.stringMatching(/^[A-Za-z0-9 .,é✓]{1,30}$/),
	)
	const body = (includes: string[]) =>
		fc
			.array(
				fc.oneof(text, fc.constantFrom(...includes.map((id) => `<!-- canon-include: ${id} -->`), 'Text.')),
				{
					maxLength: 6,
				},
			)
			.map((blocks) => `${blocks.join('\n\n')}\n`)
	const sources = fc.record({
		'src/a.md': body(['src/b', 'src/c']),
		'src/b.md': body(['src/c']),
		'src/c.md': body([]),
	})
	fc.assert(
		fc.property(sources, fc.func(fc.integer()), fc.constantFrom(0, 1, 2, '\t'), (files, rank, indent) => {
			const result = tangle(config, new Map(Object.entries(files)))
			expect(result.problems).toEqual([])
			// The targets as tangle writes them, read back against a lock in this text.
			const allCurrent = (text: string) => {
				const old = readLock(text, 'dist/canon.lock.json')
				if (!Array.isArray(old)) throw new Error(old.message)
				expect(sameLock(old, result.lock)).toBe(true)
				expect([...status(result.lock, result.targets, old).values()]).toEqual([
					'current',
					'current',
					'current',
				])
			}
			const text = lockText(result.lock)
			allCurrent(text)
			allCurrent(JSON.stringify(shuffleKeys(JSON.parse(text), rank), null, indent))
		}),
		{ numRuns: 300 },
	)
})
