// Document types: a source names its type with `canon-type: skill`, and the type's schema is
// schemas/skill.json. Nothing here touches the disk; the schema files come in as text.
import { posix } from 'node:path'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { closest, type Problem, type Source } from './source.ts'

/** The folder that holds each type's schema, from the project root. */
export const SCHEMAS = 'schemas'

const DRAFT = 'https://json-schema.org/draft/2020-12/schema'

/**
 * Compiles every schema file, then checks that each typed source names a type with a schema file.
 * `schemas` maps a path from the project root to its text.
 */
export function checkTypes(
	sources: Iterable<Source>,
	schemas: Map<string, string>,
	problems: Problem[],
): void {
	compileSchemas(schemas, problems)
	// Only a file in schemas/ itself is a type; one in a subfolder can only be reached by `$ref`.
	const types = [...schemas.keys()].flatMap((path) => /^schemas\/([^/]+)\.json$/.exec(path)?.[1] ?? [])
	for (const source of sources) {
		if (!source.type) continue
		const { name, line } = source.type
		if (types.includes(name)) continue
		const near = closest(name, types)
		problems.push({
			file: source.path,
			line,
			message: `no type \`${name}\`: there is no schemas/${name}.json; ${near ? `did you mean \`${near}\`?` : 'create it, or check the spelling'}`,
		})
	}
}

/** Compiles each schema file on its own, and gives the check of every file that compiled. */
function compileSchemas(texts: Map<string, string>, problems: Problem[]): Map<string, ValidateFunction> {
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

	// A file that refers to a broken file fails too. Only the broken file is named, unless the two refer
	// to each other.
	for (const [path, message] of failed) {
		const own = [...reach(path, schemas)].every(
			(other) => !failed.has(other) || reach(other, schemas).has(path),
		)
		if (own) problems.push({ file: path, line: 1, message })
	}
	return checks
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
	walk(schema, (node) => {
		if ('$id' in node) mistake ??= 'remove `$id`; canon names schemas by their path'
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
	const fragment = decodeURIComponent(ref.split('#')[1] ?? '')
	if (fragment === '') return schema
	// An `$anchor` name is not followed; ajv finds it.
	if (!fragment.startsWith('/')) return undefined
	let node = schema
	for (const part of fragment.slice(1).split('/')) {
		const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
		node = typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined
	}
	return node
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
