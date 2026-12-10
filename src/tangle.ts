// The core: source files and a config in; target files, a lock and problems out.
// Nothing here touches the disk.
import { posix } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { type Line, render, reportLeftovers } from './expand.ts'
import { hash, type LockTarget } from './lock.ts'
import { byPlace, type Problem, parseSource, type Source } from './source.ts'
import { checkTypes } from './types.ts'

export const CONFIG_FILE = 'canon.yaml'

export interface Config {
	/** Folders whose `.md` files are sources. */
	sources: string[]
	/** Glob patterns that pick the sources to build into targets. */
	targets: string[]
	/** The output folder. */
	out: string
	/** The line ending of every target. */
	lineEnding: 'lf' | 'crlf'
}

export interface Result {
	/** Target text by path under the output folder. */
	targets: Map<string, string>
	lock: LockTarget[]
	problems: Problem[]
}

export function readConfig(text: string, problems: Problem[]): Config | undefined {
	const fail = (message: string) => {
		problems.push({ file: CONFIG_FILE, line: 1, message })
		return undefined
	}
	let data: unknown
	try {
		data = parseYaml(text)
	} catch {
		return fail('this is not valid YAML')
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) {
		return fail('write the config as `key: value` lines')
	}
	const { canon, sources, targets, out, lineEnding = 'lf', ...unknown } = data as Record<string, unknown>
	const isList = (value: unknown): value is string[] =>
		Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')

	if (Object.keys(unknown).length > 0) {
		return fail(
			`unknown key "${Object.keys(unknown)[0]}"; the keys are canon, sources, targets, out and lineEnding`,
		)
	}
	if (canon !== 1) return fail('set `canon: 1`, the version of this format')
	if (!isList(sources)) return fail('set `sources` to a list of folders')
	if (!isList(targets)) return fail('set `targets` to a list of patterns, such as "agents/*.md"')
	if (typeof out !== 'string') return fail('set `out` to the output folder')
	if (lineEnding !== 'lf' && lineEnding !== 'crlf')
		return fail('set `lineEnding` to lf or crlf, or leave it out for lf')

	const config: Config = {
		sources: sources.map((s) => posix.normalize(s)),
		targets,
		out: posix.normalize(out),
		lineEnding,
	}
	const overlaps = (folder: string) =>
		folder === config.out || folder.startsWith(`${config.out}/`) || config.out.startsWith(`${folder}/`)
	const outside = (folder: string) =>
		folder.startsWith('..') || posix.isAbsolute(folder) || /[\\:]/.test(folder)
	if (config.sources.some(outside))
		return fail('write every `sources` folder as a path inside the project, with "/" between folders')
	if (config.out === '.' || outside(config.out) || config.sources.some(overlaps)) {
		return fail('`out` must be a folder of its own, outside every `sources` folder')
	}
	return config
}

/**
 * Builds every target in memory. `files` maps a path from the project root to that file's text,
 * and `schemas` does the same for each `.json` file in schemas/.
 */
export function tangle(
	config: Config,
	files: Map<string, string>,
	schemas = new Map<string, string>(),
): Result {
	const problems: Problem[] = []
	const sources = new Map<string, Source>()
	const parsed: Source[] = []
	for (const path of [...files.keys()].sort()) {
		const source = parseSource(path, files.get(path)!, problems)
		parsed.push(source)
		const clash = sources.get(source.id)
		if (clash) {
			problems.push({
				file: path,
				line: source.idLine,
				message: `${clash.path} already has the id "${source.id}"; change one, or delete the link if one file links to the other`,
			})
		} else {
			sources.set(source.id, source)
		}
	}

	checkTypes(parsed, schemas, problems)

	for (const pattern of config.targets) {
		if (![...files.keys()].some((path) => posix.matchesGlob(path, pattern))) {
			problems.push({
				file: CONFIG_FILE,
				line: 1,
				message: `the target pattern "${pattern}" matches no source file`,
			})
		}
	}

	const targets = new Map<string, string>()
	const lock: LockTarget[] = []
	const eol = config.lineEnding === 'crlf' ? '\r\n' : '\n'
	for (const source of sources.values()) {
		// Every source is rendered and checked, so a mistake in a file no target uses is still reported.
		const ctx = { sources, problems, used: new Set<string>() }
		const header: Line[] = source.header.map((text, i) => ({ text, source: source.id, line: i + 1 }))
		const body = render(source, ctx)
		reportLeftovers(header, body, ctx)
		if (!config.targets.some((pattern) => posix.matchesGlob(source.path, pattern))) continue

		const lines = [...header, ...body]
		// Every line ends in `\n` once read, so one ending is set for the whole target.
		const text = lines.map((line) => line.text.replace(/\n$/, eol)).join('')
		targets.set(source.path, text)
		lock.push({
			path: source.path,
			hash: hash(text),
			sources: [...ctx.used].sort().map((id) => {
				const from = sources.get(id)!
				return { id, path: from.path, hash: hash(from.text), lines: ranges(lines, id) }
			}),
		})
	}
	return { targets, lock, problems: unique(problems) }
}

/** The runs of consecutive lines that came from one source. */
function ranges(lines: Line[], id: string): [number, number][] {
	const out: [number, number][] = []
	lines.forEach((line, i) => {
		if (line.source !== id) return
		const open = out[out.length - 1]
		if (open && open[1] === i) open[1] = i + 1
		else out.push([i + 1, i + 1])
	})
	return out
}

function unique(problems: Problem[]): Problem[] {
	const seen = new Map(problems.map((p) => [`${p.file}:${p.line}: ${p.message}`, p]))
	return [...seen.values()].sort(byPlace)
}
