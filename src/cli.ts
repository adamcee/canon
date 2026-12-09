#!/usr/bin/env node
// The command line: reads the project from disk, runs the core, writes the result.
import { isUtf8 } from 'node:buffer'
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs'
import { dirname, join, posix, relative, sep } from 'node:path'
import type { Problem } from './source.ts'
import {
	CONFIG_FILE,
	type Config,
	LOCK_FILE,
	lockText,
	type Result,
	readConfig,
	status,
	tangle,
} from './tangle.ts'
import { SCHEMAS } from './types.ts'

const USAGE = `usage: canon <command> [project folder]

  check    report every mistake; write nothing
  tangle   check, then write the targets and the lock
  status   say whether each target is current, stale, edited or missing`

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)

/** Check if a path is inside a directory. Follows symbolic links. */
const within = (folder: string, path: string) =>
	!relative(realpathSync(folder), realpathSync(path)).startsWith('..')

/**
 * The first symbolic link on the way from the project folder down to a path inside it, if there is one.
 * The project folder itself may be a link; only the folders canon writes into are checked.
 */
function firstLink(root: string, path: string): string | undefined {
	let current = ''
	for (const part of path.split('/')) {
		current = posix.join(current, part)
		if (lstatSync(join(root, current), { throwIfNoEntry: false })?.isSymbolicLink()) return current
	}
	return undefined
}

/** The 1-based line of the first byte that is not UTF-8. A line break byte is never part of a longer character. */
function badLine(bytes: Buffer): number {
	let start = 0
	for (let line = 1; ; line++) {
		const end = bytes.indexOf(0x0a, start)
		if (end === -1 || !isUtf8(bytes.subarray(start, end))) return line
		start = end + 1
	}
}

/**
 * Reads a file of the project as UTF-8, and reports a problem when it is not valid UTF-8.
 * Valid UTF-8 decodes and encodes back to the same bytes, so hashes of the text are hashes of the file.
 * A file that is not UTF-8 still gives its text, so includes of its id do not add false problems.
 */
function readUtf8(root: string, path: string, problems: Problem[]): string {
	const bytes = readFileSync(join(root, path))
	if (!isUtf8(bytes)) {
		problems.push({
			file: path,
			line: badLine(bytes),
			message: 'this file is not valid UTF-8; canon reads UTF-8 only, so convert the file to UTF-8',
		})
	}
	return bytes.toString('utf8')
}

function load(root: string): { config?: Config; result?: Result; problems: Problem[] } {
	const problems: Problem[] = []
	if (!existsSync(join(root, CONFIG_FILE))) {
		problems.push({ file: CONFIG_FILE, line: 1, message: `no ${CONFIG_FILE} in ${root}; create one` })
		return { problems }
	}
	const configText = readUtf8(root, CONFIG_FILE, problems)
	if (problems.length > 0) return { problems }
	const config = readConfig(configText, problems)
	if (!config) return { problems }

	const files = new Map<string, string>()
	for (const folder of config.sources) {
		if (!existsSync(join(root, folder))) {
			problems.push({ file: CONFIG_FILE, line: 1, message: `the sources folder "${folder}" does not exist` })
			continue
		}
		for (const name of readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })) {
			if (!name.endsWith('.md')) continue
			const path = join(folder, name).split(sep).join('/')
			if (!within(root, join(root, path))) {
				problems.push({
					file: path,
					line: 1,
					message: 'this links to a file outside the project; copy the file in',
				})
				continue
			}
			files.set(path, readUtf8(root, path, problems))
		}
	}
	// Every schema is read, so a broken one fails even when no source uses it.
	const schemas = new Map<string, string>()
	if (existsSync(join(root, SCHEMAS))) {
		for (const name of readdirSync(join(root, SCHEMAS), { recursive: true, encoding: 'utf8' })) {
			if (!name.endsWith('.json')) continue
			const path = join(SCHEMAS, name).split(sep).join('/')
			if (!within(root, join(root, path))) {
				problems.push({
					file: path,
					line: 1,
					message: 'this links to a file outside the project; copy the file in',
				})
				continue
			}
			schemas.set(path, readUtf8(root, path, problems))
		}
	}
	const result = tangle(config, files, schemas)
	return { config, result, problems: [...problems, ...result.problems] }
}

function main(): number {
	const [command, root = '.'] = process.argv.slice(2)
	if (!['check', 'tangle', 'status'].includes(command)) {
		console.log(USAGE)
		return command === undefined || command === '--help' ? 0 : 1
	}

	const { config, result, problems } = load(root)
	for (const p of problems) console.error(`${p.file}:${p.line}: ${p.message}`)
	if (problems.length > 0 || !config || !result) {
		console.error(`canon: ${problems.length} problem(s); nothing written`)
		return 1
	}
	const out = join(root, config.out)
	const lockPath = join(out, LOCK_FILE)
	const oldLock = read(lockPath)

	if (command === 'check') {
		console.log(`canon: ${result.targets.size} target(s), no problems`)
		return 0
	}

	if (command === 'status') {
		// Targets are compared as bytes, so an edit that is not valid UTF-8 still counts as an edit.
		const written = new Map<string, Uint8Array>()
		for (const path of result.targets.keys()) {
			if (existsSync(join(out, path))) written.set(path, readFileSync(join(out, path)))
		}
		const states = status(result, written, oldLock)
		for (const [path, state] of states) console.log(`${state.padEnd(8)} ${path}`)
		return [...states.values()].every((state) => state === 'current') ? 0 : 1
	}

	// tangle: write the targets and the lock. It never deletes; it names files the last run wrote and this one did not.
	const paths = [...result.targets.keys(), LOCK_FILE]
	const outPaths = paths.map((path) => posix.join(config.out, path))
	const link = outPaths.map((path) => firstLink(root, path)).find(Boolean)
	if (link) {
		const kind = outPaths.includes(link) ? 'file' : 'folder'
		console.error(
			`${link}:1: this is a symbolic link, and canon does not write through links; replace it with a real ${kind}`,
		)
		return 1
	}
	if (oldLock) {
		for (const { path } of (JSON.parse(oldLock) as { targets: { path: string }[] }).targets) {
			if (!result.targets.has(path)) console.log(`canon: ${config.out}/${path} is no longer built; delete it`)
		}
	}
	for (const [path, text] of result.targets) {
		mkdirSync(dirname(join(out, path)), { recursive: true })
		writeFileSync(join(out, path), text)
	}
	writeFileSync(lockPath, lockText(result.lock))
	console.log(`canon: wrote ${result.targets.size} target(s) and ${LOCK_FILE} to ${config.out}/`)
	return 0
}

process.exitCode = main()
