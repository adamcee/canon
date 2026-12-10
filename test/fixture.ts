// A project with one target for each state that status reports, shared by the status and tangle tests.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { canon, project, snapshot } from './helpers.ts'

// One target for each state, plus a shared file that only `stale` includes.
export const files = {
	'canon.yaml': 'canon: 1\nsources: [agents, shared]\ntargets: ["agents/*.md"]\nout: dist\n',
	'agents/current.md': 'Current.\n',
	'agents/edited.md': 'Edited.\n',
	'agents/gone.md': 'Gone.\n',
	'agents/missing.md': 'Missing.\n',
	'agents/stale.md': '<!-- canon-include: shared/rules -->\n\nStale.\n',
	'shared/rules.md': 'Rule.\n',
}

export const WROTE = 'canon: wrote 5 target(s) and canon.lock.json to dist/\n'
export const LOCK = 'dist/canon.lock.json'
export const RUN_LOCK = 'dist/.canon-lock'
/** What tangle and status say about the target `edited` once it was edited by hand. */
export const EDITED =
	'dist/agents/edited.md: edited since the last tangle; move your change into its source, or delete this file if it holds nothing to keep, then run canon tangle'

/** A project built once with tangle. */
export function built(): string {
	const root = project(files)
	expect(canon('tangle', root)).toEqual({ code: 0, stdout: WROTE, stderr: '' })
	return root
}

/** One line of status output. */
export const row = (state: string, path: string) => `${state.padEnd(15)} ${path}\n`

/** The status rows when every target is current, in path order. */
export const allCurrent = ['current', 'edited', 'gone', 'missing', 'stale'].map((name) =>
	row('current', `agents/${name}.md`),
)

export const at = (root: string, path: string) => join(root, path)
export const readLock = (root: string) => readFileSync(at(root, LOCK), 'utf8')
export const leftovers = (root: string) =>
	Object.keys(snapshot(root)).filter((path) => path.endsWith('.canon-tmp'))
