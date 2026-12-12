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
	renameSync,
	rmSync,
	type Stats,
	statSync,
	writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { dirname, isAbsolute, join, posix, relative, sep } from 'node:path'
import { LOCK_FILE, type LockTarget, lockText, readLock, sameLock, status } from './lock.ts'
import { byPlace, type Problem } from './source.ts'
import { CONFIG_FILE, type Config, type Result, readConfig, tangle } from './tangle.ts'
import { SCHEMAS } from './types.ts'

const USAGE = `usage: canon <command> [project folder]

  check    report every mistake; write nothing
  tangle   check, then write the targets and the lock
  status   say whether each target and the lock are current`

/** The run lock, in the output folder. Only a tangle that holds it writes there. */
const RUN_LOCK = '.canon-lock'

/** A file is written under its name plus this, then renamed over the real file. */
const TEMP = '.canon-tmp'

/** Whether a folder holds a path, or is that path. Both are real paths, with no links in them. */
function holds(folder: string, path: string): boolean {
	const rel = relative(folder, path)
	return rel.split(sep)[0] !== '..' && !isAbsolute(rel)
}

/**
 * The first symbolic link on the way from the project folder down to a path inside it, if there is one.
 * The project folder itself may be a link; only the path below it is checked.
 */
function firstLink(root: string, path: string): string | undefined {
	let current = ''
	for (const part of path.split('/')) {
		current = posix.join(current, part)
		if (lstatSync(join(root, current), { throwIfNoEntry: false })?.isSymbolicLink()) return current
	}
	return undefined
}

/**
 * The 1-based line of the first byte that is not UTF-8. Lines break at CRLF, CR and LF, as the sources
 * are split. Latin-1 keeps one character for each byte, and a line break byte is never part of a longer
 * character, so each line's bytes are checked on their own.
 */
function badLine(bytes: Buffer): number {
	const lines = bytes.toString('latin1').split(/\r\n?|\n/)
	return lines.findIndex((line) => !isUtf8(Buffer.from(line, 'latin1'))) + 1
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

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code

/** What a path is, in words, for a message that says canon needs something else there. */
function kind(stat: Stats): string {
	if (stat.isFile()) return 'a file'
	if (stat.isDirectory()) return 'a folder'
	if (stat.isSocket()) return 'a socket'
	return stat.isFIFO() ? 'a named pipe' : 'a device'
}

/**
 * The files in these folders of the project, and their subfolders, whose names end in `ext`, as paths
 * from the project root. A symbolic link is followed while it stays inside the project. A link out of the
 * project, to nothing, or back to a folder this walk is already in is a problem instead. A link to a
 * folder inside one of `folders` is not followed, as the walk reads that folder under its own path.
 */
function filesIn(root: string, folders: string[], ext: string, problems: Problem[]): string[] {
	const project = realpathSync(root)
	const found: string[] = []
	// A folder the walk cannot resolve is reported when the walk reaches it.
	const starts = folders.flatMap((folder) => {
		try {
			return [realpathSync(join(root, folder))]
		} catch {
			return []
		}
	})
	const problem = (path: string, message: string) => problems.push({ file: path, line: 1, message })
	// `above` holds the real path of each folder the walk is in, so a link back to one is a loop.
	const visit = (path: string, above: string[]): void => {
		const full = join(root, path)
		let real: string
		try {
			real = realpathSync(full)
		} catch (error) {
			if (errorCode(error) === 'ELOOP') problem(path, 'this symbolic link leads back to itself; delete it')
			else if (errorCode(error) !== 'ENOENT') throw error
			// A dead link may have been meant as a folder, so it fails whatever its name.
			else problem(path, 'this symbolic link points to nothing; fix it or delete it')
			return
		}
		const stat = statSync(full)
		const isFolder = stat.isDirectory()
		const start = above.length === 0
		if (!isFolder && !start && !path.endsWith(ext)) return
		if (!holds(project, real)) {
			// Inside the walk, the entry itself is the link. The folder the walk starts in can sit under a linked folder.
			const at = (start && firstLink(root, path)) || path
			problem(
				at,
				isFolder || at !== path
					? 'this links to a folder outside the project; copy the folder in'
					: 'this links to a file outside the project; copy the file in',
			)
		} else if (start && !isFolder) {
			problem(path, `this is ${kind(stat)}, but canon reads a folder here; move or delete it`)
		} else if (!isFolder && !stat.isFile()) {
			// Reading a socket fails, and reading a named pipe can wait forever.
			problem(path, `this is ${kind(stat)}, but canon reads a file here; move or delete it`)
		} else if (!isFolder) {
			found.push(path)
		} else if (above.some((outer) => holds(real, outer))) {
			problem(path, 'this symbolic link leads back to a folder that holds it, which makes a loop; delete it')
		} else {
			// Each file keeps the id its own path gives it, whatever links point at its folder.
			const readElsewhere =
				!start && lstatSync(full).isSymbolicLink() && starts.some((folder) => holds(folder, real))
			if (!readElsewhere)
				for (const name of readdirSync(full)) visit(posix.join(path, name), [...above, real])
		}
	}
	for (const folder of folders) visit(folder, [])
	return found
}

function load(root: string): { config?: Config; result?: Result; problems: Problem[] } {
	const problems: Problem[] = []
	let configStat: Stats | undefined
	try {
		configStat = statSync(join(root, CONFIG_FILE), { throwIfNoEntry: false })
	} catch (error) {
		if (errorCode(error) !== 'ELOOP') throw error
		problems.push({
			file: CONFIG_FILE,
			line: 1,
			message: 'this symbolic link leads back to itself; delete it',
		})
		return { problems }
	}
	if (!configStat) {
		// stat follows a link, so a link to nothing looks like no file. lstat sees the link itself.
		const message = lstatSync(join(root, CONFIG_FILE), { throwIfNoEntry: false })
			? 'this symbolic link points to nothing; fix it or delete it'
			: `no ${CONFIG_FILE} in ${root}; create one`
		problems.push({ file: CONFIG_FILE, line: 1, message })
		return { problems }
	}
	if (!configStat.isFile()) {
		const message = `this is ${kind(configStat)}, but canon reads a file here; move or delete it`
		problems.push({ file: CONFIG_FILE, line: 1, message })
		return { problems }
	}
	const configText = readUtf8(root, CONFIG_FILE, problems)
	if (problems.length > 0) return { problems }
	const config = readConfig(configText, problems)
	if (!config) return { problems }

	const folders: string[] = []
	for (const folder of config.sources) {
		if (existsSync(join(root, folder))) folders.push(folder)
		else
			problems.push({ file: CONFIG_FILE, line: 1, message: `the sources folder "${folder}" does not exist` })
	}
	const sources = filesIn(root, folders, '.md', problems)
	// Every schema is read, so a broken one fails even when no source uses it.
	// lstat, not exists, so a `schemas` link to nothing is walked and reported, not taken as no folder.
	const hasSchemas = lstatSync(join(root, SCHEMAS), { throwIfNoEntry: false }) !== undefined
	const schemaPaths = filesIn(root, hasSchemas ? [SCHEMAS] : [], '.json', problems)
	// A file or folder canon cannot read would give false problems in each file that uses it, so the check stops here.
	if (problems.length > 0) return { config, problems: problems.sort(byPlace) }

	const files = new Map(sources.map((path) => [path, readUtf8(root, path, problems)]))
	const schemas = new Map(schemaPaths.map((path) => [path, readUtf8(root, path, problems)]))
	const result = tangle(config, files, schemas)
	return { config, result, problems: [...problems, ...result.problems].sort(byPlace) }
}

const say = (problem: Problem) => `${problem.file}:${problem.line}: ${problem.message}`

/** A failed write in plain words, with what to do about it. `folder` is where canon tried to write. */
function cannotWrite(error: unknown, folder: string): string {
	const code = errorCode(error)
	if (code === 'EACCES' || code === 'EPERM') {
		return `canon has no permission to write in ${folder}; make it writable and run canon tangle again`
	}
	const reason = error instanceof Error ? error.message : String(error)
	return `canon could not write in ${folder} (${reason}); fix that and run canon tangle again`
}

/** Waits by blocking, so the command line stays one straight run of code. */
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Who holds a run lock. The file itself keeps runs apart; these values explain a lock that is in the way. */
interface Holder {
	pid: number
	host: string
	started: string
}

function parseHolder(text: string): Holder | undefined {
	try {
		const data = JSON.parse(text)
		const valid =
			Number.isInteger(data?.pid) &&
			data.pid > 0 &&
			typeof data.host === 'string' &&
			typeof data.started === 'string'
		return valid ? data : undefined
	} catch {
		return undefined
	}
}

/**
 * Reads the run lock: who holds it, 'unreadable', or undefined when there is none. A run that has just
 * created the lock may not have written it yet, so an unreadable lock gets a short second look.
 */
function readHolder(path: string): Holder | 'unreadable' | undefined {
	for (let look = 1; ; look++) {
		let text = ''
		try {
			text = readFileSync(path, 'utf8')
		} catch (error) {
			if (errorCode(error) === 'ENOENT') return undefined
		}
		const holder = parseHolder(text)
		if (holder) return holder
		if (look === 2) return 'unreadable'
		sleep(200)
	}
}

/** Whether a process on this host is running. One that belongs to another user still counts. */
function running(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return errorCode(error) === 'EPERM'
	}
}

/**
 * What a run lock in the way means, as a message that says what to do. Undefined for a tangle on this
 * host that is still running. canon never deletes another run's lock: between seeing that its owner
 * has ended and deleting it, a new run could take the lock.
 */
function blocked(rel: string, holder: Holder | 'unreadable'): string | undefined {
	if (holder === 'unreadable') {
		return `${rel}: this run lock cannot be read; if no canon tangle is running, delete it and run again`
	}
	const { pid, host, started } = holder
	if (host !== hostname()) {
		return `${rel}: a canon tangle on host ${host} (pid ${pid}) took this lock at ${started}; if no canon tangle is running there, delete it and run again`
	}
	if (!running(pid))
		return `${rel}: stale lock from pid ${pid}, which is no longer running; delete it and run again`
	return undefined
}

/**
 * Takes the run lock, writing `mine` into it, and waits while a tangle on this host holds it. Gives a
 * message when it cannot. `wait` is how long to wait, in seconds.
 */
function takeRunLock(path: string, rel: string, wait: number, mine: string): string | undefined {
	const start = Date.now()
	let told = false
	for (;;) {
		try {
			writeFileSync(path, mine, { flag: 'wx' })
			return undefined
		} catch (error) {
			if (errorCode(error) !== 'EEXIST') return `${rel}: ${cannotWrite(error, posix.dirname(rel))}`
		}
		const holder = readHolder(path)
		if (!holder) continue
		const reason = blocked(rel, holder)
		if (reason) return reason
		const { pid } = holder as Holder
		if (Date.now() - start > wait * 1000) {
			return `${rel}: another canon tangle has run for over ${wait} s (pid ${pid}); if none is running, delete this file and run again`
		}
		if (!told) console.error(`canon: waiting for another canon tangle (pid ${pid})`)
		told = true
		sleep(100)
	}
}

/** The temporary files in the output folder, as paths from the project root. Links are not followed. */
function leftovers(root: string, out: string): string[] {
	const found: string[] = []
	const visit = (folder: string) => {
		for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
			const path = posix.join(folder, entry.name)
			if (entry.isDirectory()) visit(path)
			else if (entry.name.endsWith(TEMP)) found.push(path)
		}
	}
	if (lstatSync(join(root, out), { throwIfNoEntry: false })?.isDirectory()) visit(out)
	return found.sort()
}

/**
 * What check and status say about a tangle that is running or that stopped partway. They never take
 * the run lock themselves.
 */
function runNotes(root: string, out: string): string[] {
	const rel = posix.join(out, RUN_LOCK)
	const holder = readHolder(join(root, rel))
	const notes: string[] = []
	if (holder) {
		notes.push(
			blocked(rel, holder) ??
				`${rel}: a canon tangle is running (pid ${(holder as Holder).pid}); run again when it ends`,
		)
	}
	for (const path of leftovers(root, out)) {
		notes.push(`${path}: a canon tangle stopped partway and left this file; run canon tangle to remove it`)
	}
	return notes
}

/**
 * The lock in the output folder: its targets, the message that stops canon trusting it, or undefined
 * when there is none.
 */
function oldLock(root: string, out: string): LockTarget[] | string | undefined {
	const rel = posix.join(out, LOCK_FILE)
	const stat = statSync(join(root, rel), { throwIfNoEntry: false })
	if (!stat) return undefined
	// A named pipe reads like a file. Reading a socket or a device fails or never ends.
	if (!stat.isFile() && !stat.isFIFO()) {
		return `${rel}: this is ${kind(stat)}, but canon writes a file here; move or delete it`
	}
	const lock = readLock(readFileSync(join(root, rel), 'utf8'), rel)
	return Array.isArray(lock) ? lock : say(lock)
}

/** Deletes the run lock, unless it no longer holds what this run wrote: then another run has taken it. */
function releaseRunLock(path: string, mine: string): void {
	try {
		if (readFileSync(path, 'utf8') === mine) rmSync(path)
	} catch (error) {
		if (errorCode(error) !== 'ENOENT') throw error
	}
}

/**
 * The bytes of each target file in the output folder. Bytes, so an edit that is not valid UTF-8 still
 * counts as an edit. A folder where a target should be is no file, so that target is missing.
 */
function onDisk(out: string, lock: LockTarget[]): Map<string, Uint8Array> {
	const files = new Map<string, Uint8Array>()
	for (const { path } of lock) {
		if (statSync(join(out, path), { throwIfNoEntry: false })?.isFile()) {
			files.set(path, readFileSync(join(out, path)))
		}
	}
	return files
}

/**
 * What to do about a target that matches neither its build nor the lock. A crash between renames or a
 * deleted lock can cause this too, so the message also offers deleting a file that holds nothing to keep.
 */
const editedNote = (target: string) =>
	`${target}: edited since the last tangle; move your change into its source, or delete this file if it holds nothing to keep, then run canon tangle`

/** Prints the problems that stopped a tangle, and says that nothing was written. */
function stop(lines: string[]): number {
	for (const line of lines) console.error(line)
	console.error(`canon: ${lines.length} problem(s); nothing written`)
	return 1
}

/**
 * Writes the targets and the lock. Every file is staged beside its target first, then all are renamed
 * into place, the lock last. A failure while staging leaves every target and the lock as they were.
 */
function write(root: string, config: Config, result: Result): number {
	// How long to wait for another tangle's run lock, in seconds.
	const wait = Number(process.env.CANON_LOCK_WAIT ?? 30)
	if (!(wait >= 0)) {
		console.error('canon: set CANON_LOCK_WAIT to a number of seconds, or unset it to wait 30 s')
		return 1
	}
	const rel = (path: string) => posix.join(config.out, path)
	const paths = [...result.targets.keys(), LOCK_FILE]
	const link = paths.map((path) => firstLink(root, rel(path))).find(Boolean)
	if (link) {
		const entry = paths.map(rel).includes(link) ? 'file' : 'folder'
		console.error(
			`${link}:1: this is a symbolic link, and canon does not write through links; replace it with a real ${entry}`,
		)
		return 1
	}
	const out = join(root, config.out)
	try {
		mkdirSync(out, { recursive: true })
	} catch (error) {
		return stop([`${config.out}: ${cannotWrite(error, posix.dirname(config.out))}`])
	}
	const runLock = join(out, RUN_LOCK)
	const mine = `${JSON.stringify({ pid: process.pid, host: hostname(), started: new Date().toISOString() })}\n`
	const blocker = takeRunLock(runLock, rel(RUN_LOCK), wait, mine)
	if (blocker) return stop([blocker])
	try {
		// Every run that writes holds the run lock first, so no other run is using these.
		for (const path of leftovers(root, config.out)) rmSync(join(root, path))

		const old = oldLock(root, config.out)
		if (typeof old === 'string') return stop([old])
		const states = status(result.lock, onDisk(out, result.lock), old ?? [])
		const edited = [...states].filter(([, state]) => state === 'edited')
		if (edited.length > 0) {
			return stop(edited.map(([path]) => editedNote(rel(path))))
		}
		const folders = paths.filter((path) =>
			lstatSync(join(out, path), { throwIfNoEntry: false })?.isDirectory(),
		)
		if (folders.length > 0) {
			return stop(
				folders.map(
					(path) => `${rel(path)}: this is a folder, but canon writes a file here; move or delete it`,
				),
			)
		}

		const files = new Map([...result.targets, [LOCK_FILE, lockText(result.lock)]])
		const staged: string[] = []
		for (const [path, text] of files) {
			try {
				mkdirSync(dirname(join(out, path)), { recursive: true })
				staged.push(join(out, path + TEMP))
				writeFileSync(join(out, path + TEMP), text)
			} catch (error) {
				for (const file of staged) rmSync(file, { force: true })
				return stop([`${rel(path)}: ${cannotWrite(error, posix.dirname(rel(path)))}`])
			}
		}
		for (const path of files.keys()) {
			try {
				renameSync(join(out, path + TEMP), join(out, path))
			} catch (error) {
				// Some files are new and some old now: status tells which, and the next tangle finishes the build.
				console.error(`${rel(path)}: ${cannotWrite(error, posix.dirname(rel(path)))}`)
				return 1
			}
		}
		for (const [path, state] of states) {
			if (state === 'no longer built') console.log(`canon: ${rel(path)} is no longer built; delete it`)
		}
		console.log(`canon: wrote ${result.targets.size} target(s) and ${LOCK_FILE} to ${config.out}/`)
		return 0
	} finally {
		releaseRunLock(runLock, mine)
	}
}

function main(): number {
	const args = process.argv.slice(2)
	if (args.includes('--help') || args.includes('-h')) {
		console.log(USAGE)
		return 0
	}
	const [command, root = '.', ...rest] = args
	// An option canon does not know is not a project folder, and neither is a second folder.
	const option = args.find((arg) => arg.startsWith('-'))
	if (option) console.error(`canon: unknown option ${option}`)
	else if (rest.length > 0) console.error(`canon: give one project folder; "${rest[0]}" is a second one`)
	if (!['check', 'tangle', 'status'].includes(command) || option || rest.length > 0) {
		console.log(USAGE)
		// A mistake on the command line is not a problem in the user's files, so it gets its own status.
		return command === undefined ? 0 : 2
	}
	const { config, result, problems } = load(root)
	for (const p of problems) console.error(say(p))
	if (problems.length > 0 || !config || !result) {
		console.error(`canon: ${problems.length} problem(s)${command === 'tangle' ? '; nothing written' : ''}`)
		return 1
	}
	if (command === 'tangle') return write(root, config, result)

	const notes = runNotes(root, config.out)
	for (const note of notes) console.error(note)
	if (command === 'check') {
		if (notes.length > 0) return 1
		console.log(`canon: ${result.targets.size} target(s), no problems`)
		return 0
	}

	const old = oldLock(root, config.out)
	if (typeof old === 'string') {
		console.error(old)
		return 1
	}
	const states = status(result.lock, onDisk(join(root, config.out), result.lock), old ?? [])
	const show = (state: string, path: string) => console.log(`${state.padEnd(15)} ${path}`)
	for (const [path, state] of states) show(state, path)
	const lock = old === undefined ? 'missing' : sameLock(old, result.lock) ? 'current' : 'out of date'
	if (lock !== 'current') show(lock, LOCK_FILE)
	for (const [path, state] of states) {
		if (state === 'edited') console.error(editedNote(posix.join(config.out, path)))
	}
	const settled = notes.length === 0 && lock === 'current'
	return settled && [...states.values()].every((state) => state === 'current') ? 0 : 1
}

// An error canon does not catch is a bug in canon, not a problem in the user's files. It exits with 2,
// so a script can tell the two apart, and the stack trace goes with it for the bug report.
try {
	process.exitCode = main()
} catch (error) {
	console.error(
		'canon: failed inside its own code; please report this bug, with the text below, at https://github.com/adamcee/canon/issues',
	)
	console.error(error)
	process.exitCode = 2
}
