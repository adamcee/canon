// Shared tools for the end-to-end tests: a real project in a temporary folder and the real command line.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { onTestFinished } from 'vitest'

const CLI = join(import.meta.dirname, '../src/cli.ts')

/** A new temporary folder, removed when the test ends. */
export function tempFolder(prefix: string): string {
	// The real path, so a link in the temporary folder's own path never shows in a message.
	const folder = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
	onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
	return folder
}

/** Writes the files into a new temporary folder and returns its path. Text or raw bytes. */
export function project(files: Record<string, string | Uint8Array>): string {
	const root = tempFolder('canon-test-')
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true })
		writeFileSync(join(root, path), content)
	}
	return root
}

export interface Run {
	code: number | null
	stdout: string
	stderr: string
}

/**
 * Runs `node src/cli.ts` with these arguments. Every project path in the
 * printed text becomes `<project>`, so a test can check the exact message.
 */
export function canon(...args: string[]): Run {
	const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })
	const roots = args.filter((arg) => arg.startsWith(tmpdir()) || arg.startsWith(realpathSync(tmpdir())))
	const clean = (text: string) => roots.reduce((out, root) => out.replaceAll(root, '<project>'), text)
	return { code: run.status, stdout: clean(run.stdout), stderr: clean(run.stderr) }
}
