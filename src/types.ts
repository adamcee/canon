// Document types: a source names its type with `canon-type: skill`, and the type's schema is
// schemas/skill.json. Nothing here touches the disk; the schema files come in as text.
import { posix } from 'node:path'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { isMap, isNode, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'
import { closest, type Problem, type Source } from './source.ts'

/** The folder that holds each type's schema, from the project root. */
export const SCHEMAS = 'schemas'

const DRAFT = 'https://json-schema.org/draft/2020-12/schema'
/** The schema keyword that lists the `##` sections each file of the type must have. */
const SECTIONS = 'x-canon-sections'

/**
 * Compiles every schema file, then checks the header of each typed source against its type.
 * `schemas` maps a path from the project root to its text.
 */
export function checkTypes(
	sources: Iterable<Source>,
	schemas: Map<string, string>,
	problems: Problem[],
): void {
	const { checks, parsed } = compileSchemas(schemas, problems)
	// Only a file in schemas/ itself is a type; one in a subfolder can only be reached by `$ref`.
	const types = [...schemas.keys()].flatMap((path) => /^schemas\/([^/]+)\.json$/.exec(path)?.[1] ?? [])
	for (const source of sources) {
		if (!source.type) continue
		const { name, line } = source.type
		if (!types.includes(name)) {
			const near = closest(name, types)
			problems.push({
				file: source.path,
				line,
				message: `no type \`${name}\`: there is no schemas/${name}.json; ${near ? `did you mean \`${near}\`?` : 'create it, or check the spelling'}`,
			})
			continue
		}
		const path = `schemas/${name}.json`
		// A schema that did not compile already has its own problem.
		const check = checks.get(path)
		if (!check) continue
		checkHeader(source, path, check, keyNames(path, parsed), problems)
		const schema = parsed.get(path)
		const sections =
			typeof schema === 'object' && schema !== null
				? (schema as Record<string, unknown>)[SECTIONS]
				: undefined
		if (sections) checkSections(source, sections as string[], problems)
	}
}

/**
 * Checks the body of a file whose type lists sections: one `#` title, first; each listed `##` section
 * once; and text under each listed section.
 */
function checkSections(source: Source, required: string[], problems: Problem[]): void {
	const type = source.type!.name
	const problem = (bodyLine: number, message: string) =>
		problems.push({ file: source.path, line: source.header.length + bodyLine + 1, message })
	const show = (section: { depth: number; heading: string }) =>
		`\`${'#'.repeat(section.depth)} ${section.heading}\``

	const titles = source.sections.filter((section) => section.depth === 1)
	const [first] = source.sections
	if (titles.length === 0) problem(0, `the ${type} file has no title; start its text with one \`# \` heading`)
	else if (first !== titles[0])
		problem(first.first, `${show(first)} comes before the title; put the \`# \` heading first`)
	for (const title of titles.slice(1)) {
		problem(title.first, `${show(title)} is a second title; a ${type} file has one \`# \` heading`)
	}

	for (const heading of required) {
		const found = source.sections.filter((section) => section.depth === 2 && section.heading === heading)
		if (found.length === 0) {
			problem(titles[0]?.first ?? 0, `the ${type} file has no \`## ${heading}\` section; add one`)
		}
		for (const extra of found.slice(1)) {
			problem(extra.first, `${show(extra)} appears twice; a ${type} file has one`)
		}
		for (const section of found) {
			if (section.empty) problem(section.first, `${show(section)} is empty; write its text under the heading`)
		}
	}
}

/** Checks a source's header, minus canon's own `canon-` keys, and turns each ajv error into a problem. */
function checkHeader(
	source: Source,
	schemaPath: string,
	check: ValidateFunction,
	known: Set<string>,
	problems: Problem[],
): void {
	const counter = new LineCounter()
	const doc = parseDocument(source.header.slice(1, -1).join(''), { lineCounter: counter })
	const data = Object.fromEntries(
		Object.entries(doc.toJS() as object).filter(([key]) => !key.startsWith('canon-')),
	)
	try {
		check(data)
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error)
		problems.push({ file: schemaPath, line: 1, message: `this schema is not valid (${reason}); fix it` })
		return
	}

	// Lines count the header's opening `---`, which comes before the YAML.
	const lineAt = (offset: number) => counter.linePos(offset).line + 1
	const closing = source.header.length
	/** The line of the key or list item at the end of `path`: the key itself, not its value. */
	const lineOf = (path: string[]): number => {
		let node: unknown = doc.contents
		let line = closing
		for (const part of path) {
			if (isMap(node)) {
				const pair = node.items.find((item) => isScalar(item.key) && String(item.key.value) === part)
				if (!pair || !isScalar(pair.key) || !pair.key.range) break
				line = lineAt(pair.key.range[0])
				node = pair.value
			} else if (isSeq(node)) {
				const item = node.items[Number(part)]
				if (!isNode(item) || !item.range) break
				line = lineAt(item.range[0])
				node = item
			} else break
		}
		return line
	}
	/** A path as the header reads: `hooks.PostToolBatch[0]`. */
	const show = (path: string[]): string => {
		let out = ''
		let value: unknown = data
		for (const part of path) {
			out = Array.isArray(value) ? `${out}[${part}]` : out ? `${out}.${part}` : part
			value = (value as Record<string, unknown> | undefined)?.[part]
		}
		return out
	}

	const header = `the ${source.type!.name} header`
	for (const error of check.errors ?? []) {
		const path = error.instancePath
			.split('/')
			.slice(1)
			.map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
		const where = show(path)
		const problem = (line: number, message: string) => problems.push({ file: source.path, line, message })
		if (error.keyword === 'required') {
			const key = error.params.missingProperty as string
			if (path.length === 0) problem(closing, `${header} needs \`${key}\`; add \`${key}: …\` above this line`)
			else
				problem(
					lineOf(path),
					`${header} needs \`${key}\` under \`${where}\`; add \`${key}: …\` under this line`,
				)
		} else if (error.keyword === 'unevaluatedProperties' || error.keyword === 'additionalProperties') {
			const key = (error.params.unevaluatedProperty ?? error.params.additionalProperty) as string
			const under = path.length > 0 ? ` under \`${where}\`` : ''
			const near = closest(
				key,
				[...known].filter((name) => name !== key),
			)
			problem(
				lineOf([...path, key]),
				`${header} has no key \`${key}\`${under}; ${near ? `did you mean \`${near}\`?` : `remove it, or add it to ${schemaPath}`}`,
			)
		} else {
			const subject = path.length > 0 ? `\`${where}\`` : header
			const message =
				error.keyword === 'enum'
					? `must be one of ${(error.params.allowedValues as unknown[]).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ')}`
					: error.message
			problem(lineOf(path), `${subject} ${message}`)
		}
	}
}

/** Every name under any `properties` in the schema at `path` and every file it reaches by `$ref`. */
function keyNames(path: string, parsed: Map<string, unknown>): Set<string> {
	const names = new Set<string>()
	for (const file of [path, ...reach(path, parsed)]) {
		walk(parsed.get(file), (node) => {
			if (typeof node.properties === 'object' && node.properties !== null) {
				for (const name of Object.keys(node.properties)) names.add(name)
			}
		})
	}
	return names
}

/** Compiles each schema file on its own, and gives the check of every file that compiled and every parsed file. */
function compileSchemas(
	texts: Map<string, string>,
	problems: Problem[],
): { checks: Map<string, ValidateFunction>; parsed: Map<string, unknown> } {
	const paths = [...texts.keys()].sort()
	const schemas = new Map<string, unknown>()
	const failed = new Map<string, string>()
	for (const path of paths) {
		const mistake = parse(path, texts.get(path)!, new Set(paths), schemas)
		if (mistake) failed.set(path, mistake)
	}

	// A fresh checker for each file, so one that failed part way leaves nothing behind for the next.
	const checks = new Map<string, ValidateFunction>()
	for (const path of schemas.keys()) {
		// ajv compiles such a cycle, and then recurses until the stack runs out when it checks a header.
		if (loops(path, schemas)) {
			failed.set(path, 'this schema refers to itself through `$ref`')
			continue
		}
		const ajv = new Ajv2020({ allErrors: true, strictTypes: false, strictTuples: false })
		// canon reads this keyword itself; ajv only checks that it is a list of heading texts.
		ajv.addKeyword({ keyword: SECTIONS, metaSchema: { type: 'array', items: { type: 'string' } } })
		try {
			for (const [other, schema] of schemas) {
				try {
					ajv.addSchema(schema as object, other)
				} catch (error) {
					if (other === path) throw error
				}
			}
			checks.set(path, ajv.getSchema(path)!)
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error)
			failed.set(path, `this schema is not valid (${reason}); fix it`)
		}
	}

	// A type takes no sections from a schema it refers to, so a list there would be dropped with no message.
	// Only a whole schema that checks the same header as the type counts; one used for a single key does not.
	const lists = (schema: unknown) => typeof schema === 'object' && schema !== null && SECTIONS in schema
	for (const path of checks.keys()) {
		if (!/^schemas\/[^/]+\.json$/.test(path) || lists(schemas.get(path))) continue
		const from = [...sameValue(path, schemas)].sort().find((other) => lists(schemas.get(other)))
		if (!from) continue
		checks.delete(path)
		failed.set(path, `this schema takes no sections from ${from}; copy its \`${SECTIONS}\` list here`)
	}

	// A file that refers to a broken file fails too. Only the broken file is named, unless the two refer
	// to each other.
	for (const [path, message] of failed) {
		const own = [...reach(path, schemas)].every(
			(other) => !failed.has(other) || reach(other, schemas).has(path),
		)
		if (own) problems.push({ file: path, line: 1, message })
	}
	return { checks, parsed: schemas }
}

/**
 * Parses a schema file and checks what ajv cannot: the draft, `$id` and where each `$ref` points.
 * A schema with no mistake goes into `schemas`; one with a mistake gives its message.
 */
function parse(
	path: string,
	text: string,
	paths: Set<string>,
	schemas: Map<string, unknown>,
): string | undefined {
	let schema: unknown
	try {
		schema = JSON.parse(text)
	} catch (error) {
		const reason = (error as Error).message
		return `this file is not valid JSON (${reason[0].toLowerCase()}${reason.slice(1)}); fix it`
	}
	if (
		typeof schema !== 'boolean' &&
		(typeof schema !== 'object' || schema === null || Array.isArray(schema))
	) {
		return 'this schema is not valid (schema must be object or boolean); fix it'
	}
	const draft = (schema as { $schema?: unknown }).$schema
	if (draft !== undefined && draft !== DRAFT && draft !== `${DRAFT}#`) {
		return `canon reads JSON Schema 2020-12; set \`$schema\` to ${DRAFT}`
	}
	let mistake: string | undefined
	// Sections are read only from the root of a type's own schema, so the keyword anywhere else would do nothing.
	const isType = /^schemas\/[^/]+\.json$/.test(path)
	walk(schema, (node) => {
		if ('$id' in node) mistake ??= 'remove `$id`; canon names schemas by their path'
		if (SECTIONS in node && (node !== schema || !isType)) {
			mistake ??= `move \`${SECTIONS}\` to the top of the type's own schema in schemas/; canon reads it only there`
		}
		if (typeof node.$ref === 'string' && !paths.has(refFile(path, node.$ref) ?? '')) {
			mistake ??= 'copy the schema into schemas/ and refer to it by path'
		}
	})
	if (!mistake) schemas.set(path, schema)
	return mistake
}

/** Calls `visit` on every object in a parsed JSON value. */
function walk(value: unknown, visit: (node: Record<string, unknown>) => void): void {
	if (typeof value !== 'object' || value === null) return
	if (!Array.isArray(value)) visit(value as Record<string, unknown>)
	for (const child of Object.values(value)) walk(child, visit)
}

/**
 * The schema file a `$ref` in the file at `from` points to, from the project root.
 * A `$ref` that starts with `#` stays in its file. A URL or an absolute path points to no file.
 */
function refFile(from: string, ref: string): string | undefined {
	const file = ref.split('#')[0]
	if (file === '') return from
	if (/^[a-z][a-z\d+.-]*:/i.test(file) || file.startsWith('/')) return undefined
	return posix.join(posix.dirname(from), file)
}

/** Keywords whose schemas check the same value as the schema that holds them, besides `$ref` and `dependentSchemas`. */
const IN_PLACE = ['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else']

/**
 * Whether checking a value against the file at `path` can come back to the same schema for the
 * same value: a `$ref` cycle with no key or list item in between, which never ends.
 */
function loops(path: string, schemas: Map<string, unknown>): boolean {
	const stack = new Set<unknown>()
	const visit = (file: string, node: unknown): boolean => {
		if (typeof node !== 'object' || node === null) return false
		if (stack.has(node)) return true
		stack.add(node)
		const { $ref, dependentSchemas, ...rest } = node as Record<string, unknown>
		const next: [string, unknown][] = []
		const target = typeof $ref === 'string' ? refFile(file, $ref) : undefined
		if (target !== undefined) next.push([target, pointer(schemas.get(target), $ref as string)])
		for (const key of IN_PLACE) for (const child of [rest[key]].flat()) next.push([file, child])
		if (typeof dependentSchemas === 'object' && dependentSchemas !== null) {
			for (const child of Object.values(dependentSchemas)) next.push([file, child])
		}
		const found = next.some(([nextFile, child]) => visit(nextFile, child))
		stack.delete(node)
		return found
	}
	return visit(path, schemas.get(path))
}

/** The part of a schema that the fragment of `ref` points to: the whole schema, or a JSON pointer such as `#/$defs/hook`. */
function pointer(schema: unknown, ref: string): unknown {
	const fragment = ref.split('#')[1] ?? ''
	if (fragment === '') return schema
	// An `$anchor` name, or a pointer with %-escapes, is not followed. Should one hide a cycle, the
	// check of a header catches the error it throws.
	if (!fragment.startsWith('/') || fragment.includes('%')) return undefined
	let node = schema
	for (const part of fragment.slice(1).split('/')) {
		const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
		node = typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined
	}
	return node
}

/**
 * Every schema file that checks, as a whole, the same value as the file at `path`: one named by a
 * `$ref` at its root or in `allOf`, `if` and the like there, and so on from that file.
 */
function sameValue(path: string, schemas: Map<string, unknown>): Set<string> {
	const found = new Set<string>()
	const visit = (file: string, node: unknown): void => {
		if (typeof node !== 'object' || node === null) return
		const { $ref, ...rest } = node as Record<string, unknown>
		const target = typeof $ref === 'string' && !$ref.includes('#/') ? refFile(file, $ref) : undefined
		if (target !== undefined && target !== file && !found.has(target)) {
			found.add(target)
			visit(target, schemas.get(target))
		}
		for (const key of IN_PLACE) for (const child of [rest[key]].flat()) visit(file, child)
	}
	visit(path, schemas.get(path))
	return found
}

/** Every schema file that the file at `from` reaches by `$ref`, at any depth, itself not included unless by a cycle. */
function reach(from: string, schemas: Map<string, unknown>): Set<string> {
	const seen = new Set<string>()
	const visit = (path: string) =>
		walk(schemas.get(path), (node) => {
			const file = typeof node.$ref === 'string' ? refFile(path, node.$ref) : undefined
			if (file === undefined || file === path || seen.has(file)) return
			seen.add(file)
			visit(file)
		})
	visit(from)
	return seen
}
