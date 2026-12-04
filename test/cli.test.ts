import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { canon, project } from './helpers.ts'

const config = 'canon: 1\nsources: [agents, shared]\ntargets: ["agents/*.md"]\nout: dist\n'

test('tangle writes the targets, and status then reports each one current', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': '---\nname: reviewer\n---\n\n![[shared/rules]]\n\n# Role\n',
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
	expect(canon('status', root)).toEqual({ code: 0, stdout: 'current  agents/reviewer.md\n', stderr: '' })
})

describe('tangle never writes through a symbolic link on the way to a target', () => {
	test.each([
		['a parent folder of out', 'link/dist', 'link', 'link'],
		['out itself', 'dist', 'dist', 'dist'],
		['a folder under out', 'dist', 'dist/agents', 'dist/agents'],
	])('a link at %s', (_, out, at, named) => {
		const outside = realpathSync(mkdtempSync(join(tmpdir(), 'canon-outside-')))
		const root = project({
			'canon.yaml': config.replace('out: dist', `out: ${out}`),
			'agents/reviewer.md': 'Text.\n',
		})
		mkdirSync(join(root, 'shared'))
		mkdirSync(join(root, at, '..'), { recursive: true })
		symlinkSync(outside, join(root, at))
		expect(canon('tangle', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: `${named}:1: this is a symbolic link, and canon does not write through links; replace it with a real folder\n`,
		})
		expect(readdirSync(outside)).toEqual([])
	})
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
	expect(canon('status', root)).toEqual({ code: 1, stdout: 'edited   agents/reviewer.md\n', stderr: '' })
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
