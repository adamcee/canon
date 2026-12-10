// Document types: a file names its type with `canon-type`, and schemas/<type>.json checks its header.
import { describe, expect, test } from 'vitest'
import { type Config, tangle } from '../src/tangle.ts'

const config: Config = { sources: ['src'], targets: ['src/*.md'], out: 'dist', lineEnding: 'lf' }
const messages = (files: Record<string, string>, schemas: Record<string, string> = {}) =>
	tangle(config, new Map(Object.entries(files)), new Map(Object.entries(schemas))).problems.map(
		(p) => `${p.file}:${p.line}: ${p.message}`,
	)

describe('`canon-type` names a type that has a schema file', () => {
	test('a type with a schema file passes', () => {
		expect(
			messages(
				{ 'src/entry.md': '---\nname: a\ncanon-type: skill\n---\nText.\n' },
				{ 'schemas/skill.json': '{}' },
			),
		).toEqual([])
	})

	test('an unknown type suggests a near one', () => {
		expect(
			messages({ 'src/entry.md': '---\ncanon-type: skil\n---\nText.\n' }, { 'schemas/skill.json': '{}' }),
		).toEqual(['src/entry.md:2: no type `skil`: there is no schemas/skil.json; did you mean `skill`?'])
	})

	test('a type in a project with no schemas/ fails', () => {
		expect(messages({ 'src/entry.md': '---\nname: a\ncanon-type: skill\n---\nText.\n' })).toEqual([
			'src/entry.md:3: no type `skill`: there is no schemas/skill.json; create it, or check the spelling',
		])
	})

	test('a schema in a subfolder is not a type', () => {
		expect(
			messages(
				{ 'src/entry.md': '---\ncanon-type: base\n---\nText.\n' },
				{ 'schemas/shared/base.json': '{}' },
			),
		).toEqual([
			'src/entry.md:2: no type `base`: there is no schemas/base.json; create it, or check the spelling',
		])
	})

	test.each([
		['a number', '42'],
		['a list', '[a]'],
		['a path', 'shared/base'],
		['a file name', 'skill.json'],
	])('a type written as %s fails', (_, value) => {
		expect(
			messages({ 'src/entry.md': `---\ncanon-type: ${value}\n---\nText.\n` }, { 'schemas/skill.json': '{}' }),
		).toEqual(['src/entry.md:2: write the type as a name, as in `canon-type: skill`'])
	})
})

describe('every schema file is compiled, and a mistake names the file that holds it', () => {
	const draft = '"$schema": "https://json-schema.org/draft/2020-12/schema"'
	const base = `{ ${draft}, "type": "object", "properties": { "description": { "type": "string" } }, "required": ["description"] }`
	const skill = `{ ${draft}, "type": "object", "$ref": "base.json", "properties": { "name": { "type": "string" } }, "unevaluatedProperties": false }`
	const typed = { 'src/entry.md': '---\ncanon-type: skill\nname: a\ndescription: b\n---\nText.\n' }

	test('a type schema that refers to the base schema by path compiles', () => {
		expect(messages(typed, { 'schemas/base.json': base, 'schemas/skill.json': skill })).toEqual([])
	})

	test('a `$ref` reaches a file in a subfolder, and a fragment points into it', () => {
		const shared = '{ "$defs": { "text": { "type": "string" } } }'
		const ref = '{ "properties": { "name": { "$ref": "shared/defs.json#/$defs/text" } } }'
		expect(messages(typed, { 'schemas/shared/defs.json': shared, 'schemas/skill.json': ref })).toEqual([])
	})

	test.each([
		[
			'text that is not JSON',
			'{ "type": ',
			'this file is not valid JSON (unexpected end of JSON input); fix it',
		],
		['a list', '[]', 'this schema is not valid (schema must be object or boolean); fix it'],
		[
			'another draft',
			'{ "$schema": "http://json-schema.org/draft-07/schema#" }',
			'canon reads JSON Schema 2020-12; set `$schema` to https://json-schema.org/draft/2020-12/schema',
		],
		[
			'its own `$id`',
			'{ "$id": "https://example.com/skill.json" }',
			'remove `$id`; canon names schemas by their path',
		],
		[
			'a `$ref` to a URL',
			'{ "$ref": "https://example.com/base.json" }',
			'copy the schema into schemas/ and refer to it by path',
		],
		[
			'a `$ref` to a file outside schemas/',
			'{ "properties": { "a": { "$ref": "../base.json" } } }',
			'copy the schema into schemas/ and refer to it by path',
		],
		[
			'a `$ref` to a missing file',
			'{ "$ref": "bse.json" }',
			'copy the schema into schemas/ and refer to it by path',
		],
		['a `$ref` to itself', '{ "$ref": "#" }', 'this schema refers to itself through `$ref`'],
		['a `$ref` to its own file', '{ "$ref": "skill.json" }', 'this schema refers to itself through `$ref`'],
		[
			'a `$ref` cycle through `allOf`',
			'{ "$defs": { "a": { "allOf": [{ "$ref": "#/$defs/b" }] }, "b": { "not": { "$ref": "#/$defs/a" } } }, "$ref": "#/$defs/a" }',
			'this schema refers to itself through `$ref`',
		],
	])('a schema with %s fails on line 1', (_, text, message) => {
		expect(messages(typed, { 'schemas/skill.json': text })).toEqual([`schemas/skill.json:1: ${message}`])
	})

	test('a schema that refers to itself under a key is not a cycle', () => {
		const tree =
			'{ "type": "object", "properties": { "child": { "$ref": "#" } }, "unevaluatedProperties": false }'
		expect(
			messages(
				{ 'src/entry.md': '---\ncanon-type: tree\nchild:\n  child: {}\n---\n' },
				{ 'schemas/tree.json': tree },
			),
		).toEqual([])
	})

	test('a `$ref` cycle through two files fails in both', () => {
		expect(
			messages(typed, {
				'schemas/skill.json': '{ "$ref": "other.json" }',
				'schemas/other.json': '{ "$ref": "skill.json" }',
			}),
		).toEqual([
			'schemas/other.json:1: this schema refers to itself through `$ref`',
			'schemas/skill.json:1: this schema refers to itself through `$ref`',
		])
	})

	test('a misspelled keyword in the base schema is reported on the base, not on the type that uses it', () => {
		expect(
			messages(typed, {
				'schemas/base.json': base.replace('"required"', '"requird"'),
				'schemas/skill.json': skill,
			}),
		).toEqual([
			'schemas/base.json:1: this schema is not valid (strict mode: unknown keyword: "requird"); fix it',
		])
	})

	test('a `format` is not supported', () => {
		expect(
			messages(
				{ 'src/entry.md': 'Text.\n' },
				{ 'schemas/skill.json': '{ "type": "string", "format": "email" }' },
			),
		).toEqual([
			'schemas/skill.json:1: this schema is not valid (unknown format "email" ignored in schema at path "#"); fix it',
		])
	})

	test('a broken schema fails even when no source uses it', () => {
		expect(messages({ 'src/entry.md': 'Text.\n' }, { 'schemas/unused.json': '{ "type": 5 }' })).toEqual([
			'schemas/unused.json:1: this schema is not valid (schema is invalid: data/type must be equal to one of the allowed values, data/type must be array, data/type must match a schema in anyOf); fix it',
		])
	})
})

describe('a typed file is checked against its type', () => {
	const draft = '"$schema": "https://json-schema.org/draft/2020-12/schema"'
	const schemas = {
		'schemas/base.json': `{ ${draft}, "type": "object", "properties": { "description": { "type": "string" } }, "required": ["description"] }`,
		'schemas/skill.json': JSON.stringify({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			type: 'object',
			$ref: 'base.json',
			properties: {
				name: { type: 'string' },
				model: { enum: ['opus', 'sonnet', 'haiku'] },
				tools: { type: 'array', items: { type: 'string' } },
				hooks: {
					type: 'object',
					properties: {
						PostToolBatch: {
							type: 'array',
							items: {
								type: 'object',
								properties: { command: { type: 'string' }, timeout: { type: 'number' } },
								required: ['command'],
								unevaluatedProperties: false,
							},
						},
					},
					unevaluatedProperties: false,
				},
			},
			required: ['name'],
			unevaluatedProperties: false,
		}),
	}
	const check = (header: string, files: Record<string, string> = {}) =>
		messages({ 'src/entry.md': `---\ncanon-type: skill\n${header}---\nText.\n`, ...files }, schemas)

	test('a header that matches its type passes, `canon-` keys included', () => {
		expect(check('canon-id: entry\nname: a\ndescription: b\nmodel: opus\n')).toEqual([])
	})

	test('a misspelled key gets "did you mean", and an unknown key with no near one gets a fix', () => {
		expect(check('name: a\ndescription: b\nmodle: opus\nfoo: 1\n')).toEqual([
			'src/entry.md:5: the skill header has no key `modle`; did you mean `model`?',
			'src/entry.md:6: the skill header has no key `foo`; remove it, or add it to schemas/skill.json',
		])
	})

	test('a missing key, from the base schema or the type schema, goes on the closing `---`', () => {
		expect(check('model: opus\n')).toEqual([
			'src/entry.md:4: the skill header needs `description`; add `description: …` above this line',
			'src/entry.md:4: the skill header needs `name`; add `name: …` above this line',
		])
	})

	test('a missing or unknown nested key names where it is, on the line above it or its own', () => {
		expect(
			check('name: a\ndescription: b\nhooks:\n  PostToolBatch:\n    - timeout: 5\n      comand: x\n'),
		).toEqual([
			'src/entry.md:7: the skill header needs `command` under `hooks.PostToolBatch[0]`; add `command: …` under this line',
			'src/entry.md:8: the skill header has no key `comand` under `hooks.PostToolBatch[0]`; did you mean `command`?',
		])
	})

	test('a value not in an `enum` goes on the line of its key, not of its block value', () => {
		expect(check('name: a\ndescription: b\nmodel: >\n  gpt\n')).toEqual([
			'src/entry.md:5: `model` must be one of opus, sonnet, haiku',
		])
	})

	test("a value of the wrong type gives the key and ajv's message", () => {
		expect(check('name: 42\ndescription: b\ntools:\n  - Read\n  - 7\n')).toEqual([
			'src/entry.md:3: `name` must be string',
			'src/entry.md:7: `tools[1]` must be string',
		])
	})

	test('a file with no `canon-type` is not checked', () => {
		expect(messages({ 'src/entry.md': '---\nmodle: x\n---\nText.\n' }, schemas)).toEqual([])
	})

	test('each typed file gets only its own problems', () => {
		expect(
			check('name: a\ndescription: b\n', {
				'src/other.md': '---\ncanon-type: skill\nname: 1\ndescription: b\n---\n',
				'src/third.md': '---\ncanon-type: skill\nname: c\n---\n',
			}),
		).toEqual([
			'src/other.md:3: `name` must be string',
			'src/third.md:4: the skill header needs `description`; add `description: …` above this line',
		])
	})
})
