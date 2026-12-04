// Reads one Markdown file: its header, its id, and where its includes
// and anchors sit. It only finds positions; it never rewrites text.
import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { parse as parseYaml, YAMLParseError } from 'yaml'

export interface Problem {
	file: string
	line: number
	message: string
}

/** A stretch of body lines (0-based, inclusive) and the column its text starts at. */
export interface Block {
	first: number
	last: number
	column: number
}

export interface Include {
	id: string
	anchor?: string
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
	/** Named blocks, by anchor name. */
	anchors: Map<string, Block>
	/** Body lines left out of every target: the anchor lines. */
	removed: Set<number>
}

const ID = /^[\w./-]+$/
export const INCLUDE = /^!\[\[([\w./-]+)(?:#\^([A-Za-z0-9-]+))?\]\]$/
/** An id that names an image, as in Obsidian's `![[diagram.png]]`. canon does not embed images. */
export const IMAGE = /\.(?:png|jpe?g|gif|bmp|svg|webp|avif)$/i
const ANCHOR = /^\^([A-Za-z0-9-]+)$/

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
		anchors: new Map(),
		removed: new Set(),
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
	const { lines, includes, anchors, removed } = source
	const problem = (bodyLine: number, message: string) =>
		problems.push({ file: source.path, line: source.header.length + bodyLine + 1, message })

	const visit = (node: Nodes, siblings: Nodes[], index: number, inQuote: boolean): void => {
		if (node.type === 'paragraph' && node.position) {
			const first = node.position.start.line - 1
			const last = node.position.end.line - 1
			const oneLine = first === last
			const lastText = lines[last].slice(oneLine ? node.position.start.column - 1 : 0).trim()
			const anchor = ANCHOR.exec(lastText)
			const include = oneLine ? INCLUDE.exec(lastText) : null

			if (anchor) {
				// As a paragraph's last line it names that paragraph; alone, it names the block before it.
				const before = siblings[index - 1]?.position
				const block: Block | undefined = !oneLine
					? { first, last: last - 1, column: node.position.start.column }
					: before && { first: before.start.line - 1, last: before.end.line - 1, column: before.start.column }
				if (!block)
					problem(last, `the anchor ^${anchor[1]} names nothing; put it on the line after the block it names`)
				else if (anchors.has(anchor[1]))
					problem(last, `the anchor ^${anchor[1]} is used twice in this file; rename one`)
				else anchors.set(anchor[1], block)
				removed.add(last)
				if (oneLine && last > 0 && lines[last - 1].trim() === '') removed.add(last - 1)
			} else if (include && inQuote) {
				problem(first, 'an include cannot sit inside a block quote; move it out of the quote')
			} else if (include && !IMAGE.test(include[1])) {
				includes.set(first, { id: include[1], anchor: include[2] })
			}
		}
		if ('children' in node) {
			const quoted = inQuote || node.type === 'blockquote'
			for (const [i, child] of node.children.entries()) visit(child, node.children, i, quoted)
		}
	}
	visit(fromMarkdown(lines.join('')), [], 0, false)
}
