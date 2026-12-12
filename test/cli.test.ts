import { spawnSync } from 'node:child_process'
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { basename, join } from 'node:path'
import { describe, expect, onTestFinished, test } from 'vitest'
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

test('a file with CR line endings that is not valid UTF-8 fails at the right line', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': 'Text.\n',
		'shared/latin.md': Buffer.from('Line one.\r\r\nCaf\xe9\r', 'latin1'),
	})
	expect(canon('check', root)).toEqual({
		code: 1,
		stdout: '',
		stderr:
			'shared/latin.md:3: this file is not valid UTF-8; canon reads UTF-8 only, so convert the file to UTF-8\ncanon: 1 problem(s)\n',
	})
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
		stderr:
			'dist/agents/reviewer.md: edited since the last tangle; move your change into its source, or delete this file if it holds nothing to keep, then run canon tangle\n',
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
			'shared/rules.md:2: no type `rule`: there is no schemas/rule.json; create it, or check the spelling\ncanon: 1 problem(s)\n',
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

describe('the command line reads its arguments', () => {
	const usage = canon().stdout

	test('`--help` after a command prints the usage, and is not read as the project folder', () => {
		expect(canon('check', '--help')).toEqual({ code: 0, stdout: usage, stderr: '' })
	})

	test('no arguments prints the usage and succeeds', () => {
		expect(canon()).toEqual({ code: 0, stdout: usage, stderr: '' })
	})

	test('a command canon does not know prints the usage and exits with 2', () => {
		expect(canon('frob')).toEqual({ code: 2, stdout: usage, stderr: '' })
	})

	test('an option canon does not know prints the usage and exits with 2', () => {
		expect(canon('check', '--quiet')).toEqual({
			code: 2,
			stdout: usage,
			stderr: 'canon: unknown option --quiet\n',
		})
	})

	test('a second project folder prints the usage and exits with 2', () => {
		expect(canon('check', 'one', 'two')).toEqual({
			code: 2,
			stdout: usage,
			stderr: 'canon: give one project folder; "two" is a second one\n',
		})
	})
})

test('an error canon does not catch exits with 2 and asks for a bug report before the stack trace', () => {
	const root = project({ 'canon.yaml': config, 'agents/a.md': 'A.\n', 'shared/locked/b.md': 'B.\n' })
	// canon has no message for a folder it may not read, so the walk's error goes uncaught.
	chmodSync(join(root, 'shared/locked'), 0o000)
	onTestFinished(() => chmodSync(join(root, 'shared/locked'), 0o755))
	const run = canon('check', root)
	expect(run.code).toBe(2)
	const [first, ...trace] = run.stderr.split('\n')
	expect(first).toBe(
		'canon: failed inside its own code; please report this bug, with the text below, at https://github.com/adamcee/canon/issues',
	)
	expect(trace.join('\n')).toContain('EACCES')
	expect(trace.join('\n')).toMatch(/at \S+ \(.*cli\.ts:\d+:\d+\)/)
})

describe('check and status never say "nothing written", as they never write', () => {
	const broken = () =>
		project({
			'canon.yaml': config,
			'agents/reviewer.md': '<!-- canon-include: nowhere -->\n',
			'shared/rules.md': 'Rule.\n',
		})
	const problem = 'agents/reviewer.md:1: no file has the id "nowhere"; check the spelling\n'

	test('check', () => {
		expect(canon('check', broken())).toEqual({
			code: 1,
			stdout: '',
			stderr: `${problem}canon: 1 problem(s)\n`,
		})
	})

	test('status', () => {
		expect(canon('status', broken())).toEqual({
			code: 1,
			stdout: '',
			stderr: `${problem}canon: 1 problem(s)\n`,
		})
	})

	test('tangle says it', () => {
		expect(canon('tangle', broken())).toEqual({
			code: 1,
			stdout: '',
			stderr: `${problem}canon: 1 problem(s); nothing written\n`,
		})
	})
})

test('problems found while reading files sort by line with the problems the build finds', () => {
	const root = project({
		'canon.yaml': config,
		'agents/reviewer.md': 'Text.\n',
		'shared/latin.md': Buffer.from(
			`A.\n\n<!-- canon-include: nowhere -->\n${'x\n'.repeat(8)}Caf\xe9\n`,
			'latin1',
		),
	})
	expect(canon('check', root)).toEqual({
		code: 1,
		stdout: '',
		stderr: [
			'shared/latin.md:3: no file has the id "nowhere"; check the spelling\n',
			'shared/latin.md:12: this file is not valid UTF-8; canon reads UTF-8 only, so convert the file to UTF-8\n',
			'canon: 2 problem(s)\n',
		].join(''),
	})
})

describe('a mistake in canon.yaml stops tangle, and nothing is written', () => {
	test.each([
		['no canon.yaml', undefined, 'no canon.yaml in <project>; create one'],
		['YAML that does not parse', 'canon: [1\n', 'this is not valid YAML'],
		['a list instead of keys', '- canon\n', 'write the config as `key: value` lines'],
		[
			'an unknown key',
			`${config}outt: x\n`,
			'unknown key "outt"; the keys are canon, sources, targets, out and lineEnding',
		],
		[
			'a format version that is not 1',
			config.replace('canon: 1', 'canon: 2'),
			'set `canon: 1`, the version of this format',
		],
		['no sources', config.replace('sources: [agents, shared]\n', ''), 'set `sources` to a list of folders'],
		['an empty sources list', config.replace('[agents, shared]', '[]'), 'set `sources` to a list of folders'],
		[
			'targets that are not a list',
			config.replace('["agents/*.md"]', '"agents/*.md"'),
			'set `targets` to a list of patterns, such as "agents/*.md"',
		],
		['no out', config.replace('out: dist\n', ''), 'set `out` to the output folder'],
		[
			'a line ending that is not lf or crlf',
			`${config}lineEnding: cr\n`,
			'set `lineEnding` to lf or crlf, or leave it out for lf',
		],
		[
			'a sources folder outside the project',
			config.replace('[agents, shared]', '[agents, ../shared]'),
			'write every `sources` folder as a path inside the project, with "/" between folders',
		],
		[
			'out inside a sources folder',
			config.replace('out: dist', 'out: agents/dist'),
			'`out` must be a folder of its own, outside every `sources` folder',
		],
		[
			'out as the project folder',
			config.replace('out: dist', 'out: .'),
			'`out` must be a folder of its own, outside every `sources` folder',
		],
		[
			'a sources folder that does not exist',
			config.replace('[agents, shared]', '[agents, shared, nowhere]'),
			'the sources folder "nowhere" does not exist',
		],
		[
			'a target pattern that matches no file',
			config.replace('["agents/*.md"]', '["agents/*.md", "skills/*.md"]'),
			'the target pattern "skills/*.md" matches no source file',
		],
	])('%s', (_, yaml, message) => {
		const root = project({ 'agents/reviewer.md': 'Text.\n', 'shared/rules.md': 'Rule.\n' })
		if (yaml !== undefined) writeFileSync(join(root, 'canon.yaml'), yaml)
		const before = readdirSync(root).sort()
		expect(canon('tangle', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: `canon.yaml:1: ${message}\ncanon: 1 problem(s); nothing written\n`,
		})
		expect(readdirSync(root).sort()).toEqual(before)
	})
})

describe('line endings', () => {
	test('`lineEnding: crlf` writes every target with CRLF, and status then reports it current', () => {
		const root = project({
			'canon.yaml': `${config}lineEnding: crlf\n`,
			'agents/reviewer.md': 'Intro.\n\n<!-- canon-include: shared/rules -->\n',
			'shared/rules.md': 'Be kind.\r\nBe brief.\n',
		})
		expect(canon('tangle', root).code).toBe(0)
		expect(readFileSync(join(root, 'dist/agents/reviewer.md'), 'utf8')).toBe(
			'Intro.\r\n\r\nBe kind.\r\nBe brief.\r\n',
		)
		expect(canon('status', root)).toEqual({
			code: 0,
			stdout: 'current         agents/reviewer.md\n',
			stderr: '',
		})
	})

	test('a file with CR-only line endings is checked and built with LF, with no crash', () => {
		const root = project({
			'canon.yaml': config,
			'agents/reviewer.md': 'Text.\r<!-- a comment -->\r',
			'shared/rules.md': 'Rule.\n',
		})
		expect(canon('check', root)).toEqual({ code: 0, stdout: 'canon: 1 target(s), no problems\n', stderr: '' })
		expect(canon('tangle', root).code).toBe(0)
		expect(readFileSync(join(root, 'dist/agents/reviewer.md'), 'utf8')).toBe('Text.\n<!-- a comment -->\n')
	})
})

describe('canon reads only folders and regular files', () => {
	const typed = { 'shared/rules.md': 'Rule.\n', 'agents/reviewer.md': '---\ncanon-type: skill\n---\nText.\n' }

	test.each([
		['a schemas file', 'schemas'],
		['a sources entry', 'shared'],
	])('%s that is not a folder fails, with no second message from the typed file', (_, path) => {
		const root = project({ 'canon.yaml': config, ...typed })
		rmSync(join(root, path), { recursive: true, force: true })
		writeFileSync(join(root, path), '{}')
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: `${path}:1: this is a file, but canon reads a folder here; move or delete it\ncanon: 1 problem(s)\n`,
		})
	})

	/** Makes a socket at `path`, open until the test ends. */
	const socket = async (path: string) => {
		const server = createServer()
		await new Promise<void>((resolve) => server.listen(path, resolve))
		onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
	}
	const pipe = async (path: string) => {
		expect(spawnSync('mkfifo', [path]).status).toBe(0)
	}
	const folder = async (path: string) => mkdirSync(path)
	const selfLink = async (path: string) => symlinkSync(basename(path), path)
	const deadLink = async (path: string) => symlinkSync('nowhere', path)
	const notFile = (kind: string) => `this is ${kind}, but canon reads a file here; move or delete it`

	test.skipIf(process.platform === 'win32').each([
		['a socket', 'canon.yaml', socket, notFile('a socket')],
		['a named pipe', 'canon.yaml', pipe, notFile('a named pipe')],
		['a folder', 'canon.yaml', folder, notFile('a folder')],
		['a link to itself', 'canon.yaml', selfLink, 'this symbolic link leads back to itself; delete it'],
		[
			'a link to nothing',
			'canon.yaml',
			deadLink,
			'this symbolic link points to nothing; fix it or delete it',
		],
		['a socket', 'shared/rules.md', socket, notFile('a socket')],
		['a socket', 'schemas/skill.json', socket, notFile('a socket')],
		['a named pipe', 'shared/rules.md', pipe, notFile('a named pipe')],
		['a named pipe', 'schemas/skill.json', pipe, notFile('a named pipe')],
	])('%s at %s fails, and canon does not read it', async (_, path, make, message) => {
		const root = project({ 'canon.yaml': config, 'agents/reviewer.md': 'Text.\n', 'schemas/base.json': '{}' })
		mkdirSync(join(root, 'shared'))
		rmSync(join(root, path), { force: true })
		await make(join(root, path))
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: `${path}:1: ${message}\ncanon: 1 problem(s)\n`,
		})
	})
})

describe('symbolic links in sources and schemas', () => {
	/** A project with a link at `path` that points to `to`. */
	const linked = (files: Record<string, string>, path: string, to: string) => {
		const root = project({ 'canon.yaml': config, 'agents/reviewer.md': 'Text.\n', ...files })
		mkdirSync(join(root, path, '..'), { recursive: true })
		symlinkSync(to, join(root, path))
		return root
	}

	test('a link to a file inside the project is followed', () => {
		const root = linked({ 'shared/rules.md': 'Rule.\n' }, 'agents/alias.md', '../shared/rules.md')
		expect(canon('tangle', root)).toEqual({
			code: 0,
			stdout: 'canon: wrote 2 target(s) and canon.lock.json to dist/\n',
			stderr: '',
		})
		expect(readFileSync(join(root, 'dist/agents/alias.md'), 'utf8')).toBe('Rule.\n')
	})

	test('a source that links out of the project fails, with no second message from the file that includes it', () => {
		const outside = tempFolder('canon-outside-')
		writeFileSync(join(outside, 'rules.md'), 'Rule.\n')
		const root = linked(
			{ 'agents/reviewer.md': '<!-- canon-include: shared/rules -->\n' },
			'shared/rules.md',
			join(outside, 'rules.md'),
		)
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'shared/rules.md:1: this links to a file outside the project; copy the file in\ncanon: 1 problem(s)\n',
		})
	})

	const typed = { 'shared/rules.md': 'Rule.\n', 'agents/reviewer.md': '---\ncanon-type: skill\n---\nText.\n' }

	test('a schemas folder that links out of the project fails, with no second message from the typed file', () => {
		const outside = tempFolder('canon-outside-')
		writeFileSync(join(outside, 'skill.json'), '{}')
		const root = linked(typed, 'schemas', outside)
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'schemas:1: this links to a folder outside the project; copy the folder in\ncanon: 1 problem(s)\n',
		})
	})

	test('a schema file that links out of the project fails, with no second message from the typed file', () => {
		const outside = tempFolder('canon-outside-')
		writeFileSync(join(outside, 'skill.json'), '{}')
		const root = linked(typed, 'schemas/skill.json', join(outside, 'skill.json'))
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'schemas/skill.json:1: this links to a file outside the project; copy the file in\ncanon: 1 problem(s)\n',
		})
	})

	test('a sources folder under a folder that links out of the project fails, at that link', () => {
		const outside = tempFolder('canon-outside-')
		mkdirSync(join(outside, 'rules'))
		writeFileSync(join(outside, 'rules/secret.md'), 'Secret.\n')
		const root = linked({}, 'vendor', outside)
		writeFileSync(join(root, 'canon.yaml'), config.replace('[agents, shared]', '[agents, vendor/rules]'))
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'vendor:1: this links to a folder outside the project; copy the folder in\ncanon: 1 problem(s)\n',
		})
	})

	test('a link back to a folder that holds it fails, and canon does not follow it', () => {
		const root = linked({ 'shared/rules.md': 'Rule.\n' }, 'agents/up', '..')
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'agents/up:1: this symbolic link leads back to a folder that holds it, which makes a loop; delete it\ncanon: 1 problem(s)\n',
		})
	})

	test('a link back to a folder that holds it fails, even inside a sources folder', () => {
		const root = linked({ 'shared/rules.md': 'Rule.\n' }, 'agents/self', '.')
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'agents/self:1: this symbolic link leads back to a folder that holds it, which makes a loop; delete it\ncanon: 1 problem(s)\n',
		})
	})

	test('a link to itself fails', () => {
		const root = linked({ 'shared/rules.md': 'Rule.\n' }, 'agents/self.md', 'self.md')
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: 'agents/self.md:1: this symbolic link leads back to itself; delete it\ncanon: 1 problem(s)\n',
		})
	})

	test.each([
		['a file name', 'agents/gone.md'],
		['a name with no extension', 'shared/deadfolder'],
	])('a link to nothing fails, with %s', (_, path) => {
		const root = linked({ 'shared/rules.md': 'Rule.\n' }, path, 'nowhere')
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: `${path}:1: this symbolic link points to nothing; fix it or delete it\ncanon: 1 problem(s)\n`,
		})
	})

	test('a schemas folder that links to nothing fails, with no second message from the typed file', () => {
		const root = linked(typed, 'schemas', 'nowhere')
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr: 'schemas:1: this symbolic link points to nothing; fix it or delete it\ncanon: 1 problem(s)\n',
		})
	})

	test.each([['[agents, shared]'], ['[shared, agents]']])(
		'a link to another sources folder is not followed, so each file keeps its id, with sources %s',
		(order) => {
			const root = linked(
				{
					'agents/reviewer.md': '<!-- canon-include: shared/rules -->\n\n<!-- canon-include: more -->\n',
					'shared/rules.md': 'Rule.\n',
					'shared/more.md': '---\ncanon-id: more\n---\nMore.\n',
				},
				'agents/shared',
				'../shared',
			)
			writeFileSync(join(root, 'canon.yaml'), config.replace('[agents, shared]', order))
			expect(canon('tangle', root)).toEqual({
				code: 0,
				stdout: 'canon: wrote 1 target(s) and canon.lock.json to dist/\n',
				stderr: '',
			})
			expect(readFileSync(join(root, 'dist/agents/reviewer.md'), 'utf8')).toBe('Rule.\n\nMore.\n')
			const lock = readFileSync(join(root, 'dist/canon.lock.json'), 'utf8')
			expect(lock).toContain('"path":"shared/rules.md"')
			expect(lock).toContain('"path":"shared/more.md"')
			expect(lock).not.toContain('agents/shared')
		},
	)

	test('a link to a file is a source of its own, and the file it links to keeps its id', () => {
		const root = linked(
			{ 'agents/reviewer.md': '<!-- canon-include: shared/rules -->\n', 'shared/rules.md': 'Rule.\n' },
			'agents/alias.md',
			'../shared/rules.md',
		)
		expect(canon('tangle', root)).toEqual({
			code: 0,
			stdout: 'canon: wrote 2 target(s) and canon.lock.json to dist/\n',
			stderr: '',
		})
		expect(readFileSync(join(root, 'dist/agents/reviewer.md'), 'utf8')).toBe('Rule.\n')
		expect(readFileSync(join(root, 'dist/agents/alias.md'), 'utf8')).toBe('Rule.\n')
	})

	test('a link to a file with a canon-id fails, as two files have that id', () => {
		const root = linked(
			{ 'shared/rules.md': '---\ncanon-id: rules\n---\nRule.\n' },
			'agents/alias.md',
			'../shared/rules.md',
		)
		expect(canon('check', root)).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'shared/rules.md:2: agents/alias.md already has the id "rules"; change one, or delete the link if one file links to the other\ncanon: 1 problem(s)\n',
		})
	})

	test('a link to a folder inside the project is followed', () => {
		const root = linked(
			{
				'agents/reviewer.md': '<!-- canon-include: agents/extra/more -->\n',
				'shared/rules.md': 'Rule.\n',
				'extra/more.md': 'More.\n',
			},
			'agents/extra',
			'../extra',
		)
		expect(canon('tangle', root)).toEqual({
			code: 0,
			stdout: 'canon: wrote 1 target(s) and canon.lock.json to dist/\n',
			stderr: '',
		})
		expect(readFileSync(join(root, 'dist/agents/reviewer.md'), 'utf8')).toBe('More.\n')
	})
})
