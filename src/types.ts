// Document types: a source names its type with `canon-type: skill`, and the type's schema is
// schemas/skill.json. Nothing here touches the disk; the schema files come in as text.
import { closest, type Problem, type Source } from './source.ts'

/** The folder that holds each type's schema, from the project root. */
export const SCHEMAS = 'schemas'

/** Checks that each typed source names a type with a schema file. `schemas` maps a path from the project root to its text. */
export function checkTypes(
	sources: Iterable<Source>,
	schemas: Map<string, string>,
	problems: Problem[],
): void {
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
