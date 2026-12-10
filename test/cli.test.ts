import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { canon, project, tempFolder } from './helpers.ts'

const config = 'canon: 1\nsources: [agents, shared]\ntargets: ["agents/*.md"]\nout: dist\n'

test('tangle writes the targets, and status then reports each one current', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': '---\nname: reviewer\n---\n\n<!-- canon-include: shared/rules -->\n\n# Role\n',
		'shared/rules.md': 'Be kind.\n',
	})
	expect(canon('tangle', root)).toEqual({
		code: 0,
		stdout: 'canon: wrote 1 target(s) and canon.lock.json to dist/\n',
		stderr: '',
	})
	expect(readFileSync(join(root, 'dist/agents/reviewer.md'), 'utf8')).toBe(
		'---\nname: reviewer\n---\n\nBe kind.\n\n# Role\n',
	)
	expect(canon('status', root)).toEqual({
		code: 0,
		stdout: 'current         agents/reviewer.md\n',
		stderr: '',
	})
})

describe('tangle never writes through a symbolic link on the way to a target', () => {
	test.each([
		['a parent folder of out', 'link/dist', 'link', 'folder'],
		['out itself', 'dist', 'dist', 'folder'],
		['a folder under out', 'dist', 'dist/agents', 'folder'],
		['a target file', 'dist', 'dist/agents/reviewer.md', 'file'],
		['the lock file', 'dist', 'dist/canon.lock.json', 'file'],
	])('a link at %s', (_, out, at, kind) => {
		const outside = tempFolder('canon-outside-')
		const root = project({
			'canon.yaml': config.replace('out: dist', `out: ${out}`),
			'agents/reviewer.md': 'Text.\n',
		})
		mkdirSync(join(root, 'shared'))
		mkdirSync(join(root, at, '..'), { recursive: true })
		// A link to a file points at one that does not exist yet, so a write through it would create it.
		symlinkSync(kind === 'file' ? join(outside, 'file.md') : outside, join(root, at))
		expect(canon('tangle', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: `${at}:1: this is a symbolic link, and canon does not write through links; replace it with a real ${kind}\n`,
		})
		expect(readdirSync(outside)).toEqual([])
	})
})

test('a canon.yaml that is not valid UTF-8 fails the check, and nothing is written', () => {
	const root = project({
		'canon.yaml': Buffer.from(config.replace('out: dist', 'out: d\xefst'), 'latin1'),
		'agents/reviewer.md': 'Text.\n',
		'shared/rules.md': 'Rule.\n',
	})
	expect(canon('tangle', root)).toEqual({
		code: 1,
		stdout: '',
		stderr:
			'canon.yaml:4: this file is not valid UTF-8; canon reads UTF-8 only, so convert the file to UTF-8\ncanon: 1 problem(s); nothing written\n',
	})
	expect(readdirSync(root).sort()).toEqual(['agents', 'canon.yaml', 'shared'])
})

test('a file that is not valid UTF-8 fails the check, and the message names it', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': 'Text.\n',
		'shared/latin.md': Buffer.from('Line one.\nCaf\xe9\n', 'latin1'),
	})
	expect(canon('tangle', root)).toEqual({
		code: 1,
		stdout: '',
		stderr:
			'shared/latin.md:2: this file is not valid UTF-8; canon reads UTF-8 only, so convert the file to UTF-8\ncanon: 1 problem(s); nothing written\n',
	})
	expect(existsSync(join(root, 'dist'))).toBe(false)
})

test('status reports a target edited into bytes that are not UTF-8 as edited', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': 'Text \uFFFD.\n',
		'shared/rules.md': 'Rule.\n',
	})
	expect(canon('tangle', root).code).toBe(0)
	writeFileSync(join(root, 'dist/agents/reviewer.md'), Buffer.from('Text \xff.\n', 'latin1'))
	expect(canon('status', root)).toEqual({
		code: 1,
		stdout: 'edited          agents/reviewer.md\n',
		stderr: '',
	})
})

test('the example builds files identical to the originals, and its committed output is current', () => {
	const example = join(import.meta.dirname, '../examples/egm-reviewers')
	expect(canon('status', example).code).toBe(0)
	for (const name of readdirSync(join(example, 'original'))) {
		expect(readFileSync(join(example, 'dist/agents', name), 'utf8')).toBe(
			readFileSync(join(example, 'original', name), 'utf8'),
		)
	}
})

test('check reads the schemas in schemas/ and its subfolders', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': '---\ncanon-type: agent\n---\nText.\n',
		'shared/rules.md': '---\ncanon-type: rule\n---\nRule.\n',
		'schemas/agent.json': '{}',
		'schemas/types/rule.json': '{}',
	})
	expect(canon('check', root)).toEqual({
		code: 1,
		stdout: '',
		stderr:
			'shared/rules.md:2: no type `rule`: there is no schemas/rule.json; create it, or check the spelling\ncanon: 1 problem(s); nothing written\n',
	})
})

test('a header that breaks its type stops tangle, and nothing is written', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': '---\ncanon-type: agent\nname: reviewer\nmodle: opus\n---\nText.\n',
		'shared/rules.md': 'Rule.\n',
		'schemas/agent.json':
			'{ "properties": { "name": { "type": "string" }, "model": { "type": "string" } }, "unevaluatedProperties": false }',
	})
	expect(canon('tangle', root)).toEqual({
		code: 1,
		stdout: '',
		stderr:
			'agents/reviewer.md:4: the agent header has no key `modle`; did you mean `model`?\ncanon: 1 problem(s); nothing written\n',
	})
	expect(existsSync(join(root, 'dist'))).toBe(false)
})

test('the typed example passes the check', () => {
	expect(canon('check', join(import.meta.dirname, '../examples/typed-skill'))).toEqual({
		code: 0,
		stdout: 'canon: 1 target(s), no problems\n',
		stderr: '',
	})
})
