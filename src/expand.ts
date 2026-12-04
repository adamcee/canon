// Replaces includes with the text they name. Text is copied line by
// line from the source files, and every line remembers which file it came from.
import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { IMAGE, INCLUDE, type Problem, type Section, type Source } from './source.ts'

export interface Line {
	text: string
	/** The id of the file this line's text came from. */
	source: string
	/** The line number in that file, 1-based. */
	line: number
}

export interface Context {
	sources: Map<string, Source>
	problems: Problem[]
	/** Ids of every file whose text was used. */
	used: Set<string>
}

const isBlank = (line: Line) => line.text.trim() === ''

/** Renders a file's body, or one section of it, with every include replaced. */
export function render(
	source: Source,
	ctx: Context,
	stack: string[] = [source.id],
	section?: Section,
): Line[] {
	ctx.used.add(source.id)
	const out: Line[] = []
	for (let i = section?.first ?? 0; i <= (section?.last ?? source.lines.length - 1); i++) {
		const text = source.lines[i]
		if (source.includes.has(i)) out.push(...include(source, i, text, ctx, stack))
		else out.push({ text, source: source.id, line: source.header.length + i + 1 })
	}
	return out
}

function include(source: Source, at: number, text: string, ctx: Context, stack: string[]): Line[] {
	const { id, heading } = source.includes.get(at)!
	const line = source.header.length + at + 1
	const fail = (message: string): Line[] => {
		ctx.problems.push({ file: source.path, line, message })
		return [{ text, source: source.id, line }]
	}

	const target = ctx.sources.get(id)
	if (!target) return fail(`no file has the id "${id}"${suggest(id, ctx.sources.keys())}`)
	// An include with no heading takes the whole file, so it looks for no section.
	const found = heading === undefined ? [] : target.sections.filter((section) => section.heading === heading)
	if (heading !== undefined && found.length === 0) {
		const known = [...new Set(target.sections.map((section) => section.heading))]
		// Obsidian writes a display name after `|`. Only when the part before it is a real
		// heading is that the likely mistake.
		const plain = heading.split('|')[0].trim()
		if (heading.includes('|') && known.includes(plain)) {
			return fail(
				`\`![[${id}#${heading}]]\` holds an alias after \`|\`, which canon does not support; write \`![[${id}#${plain}]]\``,
			)
		}
		if (known.length === 0) {
			return fail(
				`"${id}" has no heading "${heading}"; it has no top-level headings, so include the whole file`,
			)
		}
		const near = closest(heading, known)
		const headings = `headings are ${list(known.map((h) => `"${h}"`))}`
		return fail(
			`"${id}" has no heading "${heading}"; ${near ? `did you mean "${near}"? Its ${headings}` : `its ${headings}`}`,
		)
	}
	if (found.length > 1) {
		const lines = found.map((section) => target.header.length + section.first + 1)
		return fail(`"${id}" has the heading "${heading}" more than once, on lines ${list(lines)}; rename one`)
	}
	const key = heading === undefined ? id : `${id}#${heading}`
	if (stack.includes(key)) {
		return fail(
			`this include makes a cycle: ${[...stack.slice(stack.indexOf(key)), key].join(' → ')}; remove one of these includes`,
		)
	}

	let body = render(target, ctx, [...stack, key], found[0])
	while (body.length > 0 && isBlank(body[0])) body = body.slice(1)
	while (body.length > 0 && isBlank(body[body.length - 1])) body = body.slice(0, -1)

	// The first line takes the include's place; later lines are indented to match it.
	const prefix = text.slice(0, text.indexOf('![['))
	const indent = prefix.replace(/\S/g, ' ')
	const ending = /\r?\n$/.exec(text)?.[0] ?? ''
	return body.map((line, i) => {
		const lead = i === 0 ? prefix : isBlank(line) ? '' : indent
		const rest = i === body.length - 1 ? line.text.replace(/\r?\n$/, '') + ending : line.text
		return { text: lead + rest, source: line.source, line: line.line }
	})
}

/**
 * Reports every `![[` left outside code in a rendered file: its header lines, then its body lines.
 * It runs on the text a target gets, so an include that was not expanded never reaches a target unnoticed.
 * The body is parsed on its own, as tools that read the target set the header aside first.
 */
export function reportLeftovers(header: Line[], body: Line[], ctx: Context): void {
	const code: [number, number][] = []
	const visit = (node: Nodes): void => {
		if ((node.type === 'code' || node.type === 'inlineCode') && node.position) {
			code.push([node.position.start.offset!, node.position.end.offset!])
		}
		if ('children' in node) for (const child of node.children) visit(child)
	}
	visit(fromMarkdown(body.map((line) => line.text).join('')))

	// A line that already has a problem, such as an include of a missing file, needs no second one.
	const reported = new Set(ctx.problems.map((p) => `${p.file}:${p.line}`))
	const check = (line: Line, inCode: (at: number) => boolean, message = leftover) => {
		const file = ctx.sources.get(line.source)!.path
		for (let at = line.text.indexOf('![['); at !== -1; at = line.text.indexOf('![[', at + 1)) {
			if (inCode(at) || reported.has(`${file}:${line.line}`)) continue
			ctx.problems.push({ file, line: line.line, message: message(line.text.slice(at)) })
		}
	}
	// A header holds no code, and a line of its own would break its YAML, so the only fix is to remove it.
	for (const line of header)
		check(
			line,
			() => false,
			() => 'a header cannot hold `![[`; remove it',
		)
	let offset = 0
	for (const line of body) {
		check(line, (at) => code.some(([start, end]) => offset + at >= start && offset + at < end))
		offset += line.text.length
	}
}

/** The message for a `![[` that is not expanded. `rest` is the text from `![[` on. */
function leftover(rest: string): string {
	const text = rest.replace(/\r?\n$/, '')
	let close = text.indexOf(']]')
	// A heading may end in `]`, as in `![[id#Options [deprecated]]]`.
	if (close !== -1 && text[close + 2] === ']' && text.slice(0, close).includes('#')) close++
	const embed = close === -1 ? text.trimEnd() : text.slice(0, close + 2)
	// Obsidian writes an image's size after a `|`, as in `![[diagram.png|300]]`.
	const name = embed.slice(3, -2).split('|')[0]
	if (close !== -1 && IMAGE.test(name)) {
		return `\`${embed}\` is an image embed, which canon does not support yet; use a Markdown image, such as \`![text](${name})\``
	}
	if (INCLUDE.test(embed)) {
		return `\`${embed}\` is not expanded, because an include must stand alone; give it a line of its own with a blank line above and below, or put it in backticks to keep it as text`
	}
	return `\`${embed}\` is not an include: write \`![[id]]\` or \`![[id#Heading]]\`, with an id of letters, digits, ".", "-", "_" and "/"; or put it in backticks to keep it as text`
}

function suggest(name: string, known: Iterable<string>): string {
	const near = closest(name, known)
	return near ? `; did you mean "${near}"?` : '; check the spelling'
}

/** The known name closest to `name`, when one is only a typo or two away. */
function closest(name: string, known: Iterable<string>): string | undefined {
	let best: string | undefined
	let bestDistance = 3
	for (const candidate of known) {
		const d = distance(name, candidate)
		if (d < bestDistance) [best, bestDistance] = [candidate, d]
	}
	return best
}

/** Joins items as prose: "a", "a and b", "a, b and c". */
const list = (items: (string | number)[]): string =>
	items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

/** Edit distance between two strings (Levenshtein). */
function distance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, j) => j)
	for (let i = 1; i <= a.length; i++) {
		const next = [i]
		for (let j = 1; j <= b.length; j++) {
			next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
		}
		row = next
	}
	return row[b.length]
}
