// Reads one Markdown file: its header, its id, and where its includes
// and sections sit. It only finds positions; it never rewrites text.
import type { Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { type Alias, type Document, isMap, isScalar, LineCounter, parseDocument, visit } from 'yaml'

export interface Problem {
	file: string
	line: number
	message: string
}

/** Orders problems by file, then by line number, then by message. */
export const byPlace = (a: Problem, b: Problem): number =>
	(a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
	a.line - b.line ||
	(a.message < b.message ? -1 : a.message > b.message ? 1 : 0)

/** A heading and the body lines (0-based, inclusive) of its section, from the heading line on. */
export interface Section {
	heading: string
	/** 1 for `#`, 2 for `##` and so on. */
	depth: number
	first: number
	last: number
	/** True when only headings, or nothing, sit under the heading, its subsections included. */
	empty: boolean
}

export interface Include {
	id: string
	heading?: string
}

export interface Source {
	path: string
	id: string
	/** The 1-based line of the `canon-id` key, or 1 when the id is the path. */
	idLine: number
	/** The file's text as read, for its hash. */
	text: string
	/** Header lines as written, `---` lines included. Empty when the file has no header. */
	header: string[]
	/** Body lines, each ending in `\n` but the last, which may have no line ending. */
	lines: string[]
	/** Includes, by body line. */
	includes: Map<number, Include>
	/** Sections, in file order. Two can share a heading. */
	sections: Section[]
	/** The type the header names with `canon-type`, and the 1-based line of that key. */
	type?: { name: string; line: number }
	/**
	 * The header read as YAML: the parsed document, its line counter and its data. Set only when the header
	 * is valid YAML made of `key: value` lines. Checks use it; targets copy the header's lines instead.
	 */
	yaml?: { doc: Document.Parsed; counter: LineCounter; data: Record<string, unknown> }
}

const ID = /^[\w./-]+$/
/** A type is a plain name, so `schemas/<type>.json` is one file in `schemas/` itself. */
const TYPE = /^[\w-]+$/
/**
 * An include: `<!-- canon-include: id -->`, or `<!-- canon-include: id#Heading -->` with a heading
 * that holds no `-->`. No Markdown formatter changes an HTML comment on a line of its own.
 */
export const INCLUDE = /^<!--[ \t]*canon-include[ \t]*:[ \t]*([\w./-]+)(?:#((?:(?!-->).)+?))?[ \t]*-->$/
/** Each `<!--` and the first word after it, with the `:` that ends it, which may follow a space. */
const COMMENT_WORD = /<!--\s*([^\s:]*)[ \t]*(:?)/g

/**
 * Splits text into lines, each ending in `\n`. A CRLF or a lone CR ends a line too, as in Markdown, and
 * becomes `\n`, so a target never mixes line endings.
 */
const splitLines = (text: string): string[] =>
	text === '' ? [] : text.replace(/\r\n?/g, '\n').split(/(?<=\n)/)

export function parseSource(path: string, text: string, problems: Problem[]): Source {
	const all = splitLines(text)
	const header = splitHeader(all)
	const source: Source = {
		path,
		id: path.replace(/\.md$/, ''),
		idLine: 1,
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
	// A byte-order mark may come before the header. It stays in the line, so the target keeps it.
	if (lines[0]?.replace(/^\uFEFF/, '').trimEnd() !== '---') return []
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
	const yaml = header.slice(1, -1).join('')
	const counter = new LineCounter()
	const doc = parseDocument(yaml, { lineCounter: counter })
	const [error] = doc.errors
	if (error) {
		// The YAML starts on the file's second line, after the opening `---`.
		const line = (error.linePos?.[0].line ?? 0) + 1
		const reason = error.message.split(' at line')[0]
		problem(line, `the header is not valid YAML (${reason[0].toLowerCase()}${reason.slice(1)}); fix it`)
		return
	}
	let data: unknown
	try {
		data = doc.toJS() ?? {}
	} catch (error) {
		// The parser accepts some headers that still cannot become data, such as an alias with no anchor
		// before it. Any such error is a problem in this file, so none of them can crash canon.
		const alias = unresolvedAlias(doc)
		if (alias?.range) {
			problem(
				counter.linePos(alias.range[0]).line + 1,
				`the header is not valid YAML (unresolved alias *${alias.source}); fix it`,
			)
		} else {
			const reason = error instanceof Error ? error.message : String(error)
			problem(1, `the header is not valid YAML (${reason.charAt(0).toLowerCase()}${reason.slice(1)}); fix it`)
		}
		return
	}
	if (typeof data !== 'object' || Array.isArray(data)) {
		problem(1, 'the header is not a list of `key: value` lines; fix its YAML')
		return
	}
	const fields = data as Record<string, unknown>
	source.yaml = { doc, counter, data: fields }
	const pairs = isMap(doc.contents) ? doc.contents.items : []
	const pair = (key: string) => pairs.find((item) => isScalar(item.key) && String(item.key.value) === key)
	// The line of the key itself, which may be quoted or inside `{...}`.
	const lineOf = (key: string) => {
		const name = pair(key)?.key
		return isScalar(name) && name.range ? counter.linePos(name.range[0]).line + 1 : 1
	}
	const generalId = 'write the id as `canon-id: name`, using letters, digits, ".", "-", "_" and "/"'
	for (const [key, value] of Object.entries(fields)) {
		if (!key.startsWith('canon-')) continue
		if (key === 'canon-type') {
			if (typeof value === 'string' && TYPE.test(value)) source.type = { name: value, line: lineOf(key) }
			else problem(lineOf(key), 'write the type as a name, as in `canon-type: skill`')
		} else if (key !== 'canon-id') {
			problem(lineOf(key), `unknown header key "${key}"; the canon keys are canon-id and canon-type`)
		} else if (typeof value === 'string' && ID.test(value)) {
			source.id = value
			source.idLine = lineOf(key)
		} else if (typeof value === 'number' || typeof value === 'boolean') {
			// YAML reads `42` or `true` as a value that is not text; quotes keep it as written.
			// The hint quotes the value's own text, without a comment after it, when that makes a good id.
			const node = pair(key)?.value
			const written = isScalar(node) && node.range ? yaml.slice(node.range[0], node.range[1]) : ''
			problem(
				lineOf(key),
				ID.test(written) ? `write the id in quotes, as in \`canon-id: "${written}"\`` : generalId,
			)
		} else {
			problem(lineOf(key), generalId)
		}
	}
}

/** The first alias that names no anchor set before it, if there is one. */
function unresolvedAlias(doc: Document.Parsed): Alias | undefined {
	let found: Alias | undefined
	visit(doc, {
		Alias(_, node) {
			if (node.resolve(doc)) return
			found = node
			return visit.BREAK
		},
	})
	return found
}

function readBody(source: Source, problems: Problem[]): void {
	const { lines, includes } = source
	// The parser skips a byte-order mark, so its offsets and its columns on line 1 count from after it.
	// This text and lineAt do the same.
	const body = lines.join('').replace(/^\uFEFF/, '')
	const lineAt = (i: number) => (i === 0 ? lines[0].replace(/^\uFEFF/, '') : lines[i])
	const problem = (bodyLine: number, message: string) =>
		problems.push({ file: source.path, line: source.header.length + bodyLine + 1, message })

	const visit = (node: Nodes, parent: Nodes | undefined, inQuote: boolean): void => {
		const { start, end } = node.position!
		const at = start.line - 1
		if (node.type === 'html') {
			// A comment inside a paragraph, a heading or a table is inline, so it is not on a line of its own.
			const own = parent?.type === 'root' || parent?.type === 'listItem' || parent?.type === 'blockquote'
			const include =
				own && start.line === end.line
					? INCLUDE.exec(
							lineAt(at)
								.slice(start.column - 1)
								.trim(),
						)
					: null
			// Anything else with `canon-include` in it is reported once the target is rendered.
			if (include) {
				if (inQuote) {
					problem(at, 'an include cannot sit inside a block quote; move it out of the quote')
				} else {
					includes.set(at, { id: include[1], heading: include[2] })
				}
			}
			// An HTML block runs on to a blank line, and a comment left open runs on to the next `-->`,
			// so either can swallow an include below its first line.
			const first = source.header.length + at + 1
			for (let i = at + 1; i < Math.min(end.line, lines.length); i++) {
				if (!INCLUDE.test(lines[i].trim())) continue
				problem(
					i,
					node.value.startsWith('<!--')
						? `the comment opened on line ${first} is not closed before this include; close it with \`-->\``
						: `this include is inside the HTML block that starts on line ${first}; put a blank line above and below it`,
				)
			}
			// A misspelled include is still a valid comment, so it would be dropped with no message.
			// A first word that starts with `canon-` is meant for canon too, as in `canon-import:`.
			// An HTML block can hold several comments, so each one is checked.
			for (const match of node.value.matchAll(COMMENT_WORD)) {
				const word = match[1] + match[2]
				if (
					word &&
					word !== 'canon-include:' &&
					(closest(word, ['canon-include:']) || /^canon[-_:]/i.test(word))
				) {
					// The word can sit on a later line than the node starts on.
					const line = at + node.value.slice(0, match.index + match[0].length).split('\n').length - 1
					problem(line, `this comment starts with \`${word}\`; did you mean \`canon-include:\`?`)
				}
			}
		}
		if ('children' in node) {
			for (const child of node.children) visit(child, node, inQuote || node.type === 'blockquote')
		}
	}
	const root = fromMarkdown(body)
	visit(root, undefined, false)

	// Only headings at the top level start a section; one inside a list or a quote does not.
	const headings = root.children.filter((node) => node.type === 'heading')
	source.sections = headings
		.map((node, i) => {
			const next = headings.slice(i + 1).find((later) => later.depth <= node.depth)
			const under = root.children.slice(
				root.children.indexOf(node) + 1,
				next ? root.children.indexOf(next) : undefined,
			)
			const [start, end] = [node.children[0]?.position, node.children.at(-1)?.position]
			return {
				// The heading's text exactly as written, markup included. A setext heading
				// can run over lines; a space joins them, as an include fits on one line.
				heading:
					start && end ? body.slice(start.start.offset, end.end.offset).replace(/[ \t]*\n[ \t]*/g, ' ') : '',
				depth: node.depth,
				first: node.position!.start.line - 1,
				last: next ? next.position!.start.line - 2 : lines.length - 1,
				empty: under.every((child) => child.type === 'heading' || isComment(child)),
			}
		})
		// An empty heading can still end a section, but no include can name it.
		.filter((section) => section.heading !== '')
}

/** An HTML block of comments only, such as a placeholder in a template. An include brings in text, so it is not one. */
const isComment = (node: Nodes): boolean =>
	node.type === 'html' &&
	!INCLUDE.test(node.value.trim()) &&
	node.value.replace(/<!--[\s\S]*?-->/g, '').trim() === ''

/** The known name closest to `name`, when one is only a typo or two away. */
export function closest(name: string, known: Iterable<string>): string | undefined {
	let best: string | undefined
	let bestDistance = 3
	for (const candidate of known) {
		const d = distance(name, candidate)
		if (d < bestDistance) [best, bestDistance] = [candidate, d]
	}
	return best
}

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
