// Reads one Markdown file: its header, its id, and where its includes
// and sections sit. It only finds positions; it never rewrites text.
import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { parse as parseYaml, YAMLParseError } from 'yaml'

export interface Problem {
	file: string
	line: number
	message: string
}

/** A heading and the body lines (0-based, inclusive) of its section, from the heading line on. */
export interface Section {
	heading: string
	first: number
	last: number
}

export interface Include {
	id: string
	heading?: string
}

export interface Source {
	path: string
	id: string
	text: string
	/** Header lines as written, `---` lines included. Empty when the file has no header. */
	header: string[]
	/** Body lines, each with its line ending. */
	lines: string[]
	/** Includes, by body line. */
	includes: Map<number, Include>
	/** Sections, in file order. Two can share a heading. */
	sections: Section[]
}

const ID = /^[\w./-]+$/
/** An include: `![[id]]`, or `![[id#Heading]]` with a heading that holds no `]]` but may end in `]`. */
export const INCLUDE = /^!\[\[([\w./-]+)(?:#((?:(?!\]\]).)+\]?))?\]\]$/
/** An id that names an image, as in Obsidian's `![[diagram.png]]`. canon does not embed images. */
export const IMAGE = /\.(?:png|jpe?g|gif|bmp|svg|webp|avif)$/i

/** Splits text into lines and keeps each line's ending, so joining them gives the text back. */
export const splitLines = (text: string): string[] => (text === '' ? [] : text.split(/(?<=\n)/))

export function parseSource(path: string, text: string, problems: Problem[]): Source {
	const all = splitLines(text)
	const header = splitHeader(all)
	const source: Source = {
		path,
		id: path.replace(/\.md$/, ''),
		text,
		header,
		lines: all.slice(header.length),
		includes: new Map(),
		sections: [],
	}
	readHeader(source, problems)
	readBody(source, problems)
	return source
}

function splitHeader(lines: string[]): string[] {
	if (lines[0]?.trimEnd() !== '---') return []
	const close = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---')
	return close > 0 ? lines.slice(0, close + 1) : []
}

/** Reads the header keys that belong to canon: those that start with `canon-`. Every other key is left alone. */
function readHeader(source: Source, problems: Problem[]): void {
	const { header, path } = source
	if (header.length === 0) return
	const problem = (line: number, message: string) => {
		problems.push({ file: path, line, message })
	}
	let data: unknown
	try {
		data = parseYaml(header.slice(1, -1).join('')) ?? {}
	} catch (error) {
		// The YAML starts on the file's second line, after the opening `---`.
		const line = error instanceof YAMLParseError ? (error.linePos?.[0].line ?? 0) + 1 : 1
		const reason = String((error as Error).message).split(' at line')[0]
		problem(line, `the header is not valid YAML (${reason[0].toLowerCase()}${reason.slice(1)}); fix it`)
		return
	}
	if (typeof data !== 'object' || Array.isArray(data)) {
		problem(1, 'the header is not a list of `key: value` lines; fix its YAML')
		return
	}
	const lineOf = (key: string) => header.findIndex((line) => line.startsWith(`${key}:`)) + 1 || 1
	for (const [key, value] of Object.entries(data as object)) {
		if (!key.startsWith('canon-')) continue
		if (key !== 'canon-id') {
			problem(lineOf(key), `unknown header key "${key}"; the only canon key is canon-id`)
		} else if (typeof value === 'string' && ID.test(value)) {
			source.id = value
		} else if (typeof value === 'number' || typeof value === 'boolean') {
			// YAML reads `42` or `true` as a value that is not text; quotes keep it as written.
			const written = header[lineOf(key) - 1].slice(`${key}:`.length).trim()
			problem(lineOf(key), `write the id in quotes, as in \`canon-id: "${written}"\``)
		} else {
			problem(lineOf(key), 'write the id as `canon-id: name`, using letters, digits, ".", "-", "_" and "/"')
		}
	}
}

function readBody(source: Source, problems: Problem[]): void {
	const { lines, includes } = source
	const body = lines.join('')
	const problem = (bodyLine: number, message: string) =>
		problems.push({ file: source.path, line: source.header.length + bodyLine + 1, message })

	const visit = (node: Nodes, inQuote: boolean): void => {
		const { start, end } = node.position!
		const at = start.line - 1
		const include =
			node.type === 'paragraph' && start.line === end.line
				? INCLUDE.exec(lines[at].slice(start.column - 1).trim())
				: null
		// Anything else with `![[` in it is reported once the target is rendered.
		if (include && !IMAGE.test(include[1])) {
			if (inQuote) {
				problem(at, 'an include cannot sit inside a block quote; move it out of the quote')
			} else if (include[2]?.startsWith('^')) {
				problem(
					at,
					`\`${include[0]}\` names a \`^name\` block, which canon does not support; name a heading instead, as in \`![[${include[1]}#Heading]]\``,
				)
			} else {
				includes.set(at, { id: include[1], heading: include[2] })
			}
		}
		if ('children' in node) {
			for (const child of node.children) visit(child, inQuote || node.type === 'blockquote')
		}
	}
	const root = fromMarkdown(body)
	visit(root, false)

	// Only headings at the top level start a section; one inside a list or a quote does not.
	const headings = root.children.filter((node) => node.type === 'heading')
	source.sections = headings
		.map((node, i) => {
			const next = headings.slice(i + 1).find((later) => later.depth <= node.depth)
			const [start, end] = [node.children[0]?.position, node.children.at(-1)?.position]
			return {
				// The heading's text exactly as written, markup included. A setext heading
				// can run over lines; a space joins them, as an include fits on one line.
				heading:
					start && end
						? body.slice(start.start.offset, end.end.offset).replace(/[ \t]*\r?\n[ \t]*/g, ' ')
						: '',
				first: node.position!.start.line - 1,
				last: next ? next.position!.start.line - 2 : lines.length - 1,
			}
		})
		// An empty heading can still end a section, but no include can name it.
		.filter((section) => section.heading !== '')
}
