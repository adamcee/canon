// Shared tools for the end-to-end tests: a real project in a temporary folder and the real command line.
import { spawn, spawnSync } from 'node:child_process'
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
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

/** Every file under a folder, by path from it, with its text. Two calls compare to show what changed. */
export function snapshot(folder: string): Record<string, string> {
	const files: Record<string, string> = {}
	for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue
		const path = join(entry.parentPath, entry.name)
		files[path.slice(folder.length + 1)] = readFileSync(path, 'latin1')
	}
	return files
}

export interface Run {
	code: number | null
	stdout: string
	stderr: string
}

/** Every project path in the printed text becomes `<project>`, so a test can check the exact message. */
function clean(args: string[], run: Run): Run {
	const roots = args.filter((arg) => arg.startsWith(tmpdir()) || arg.startsWith(realpathSync(tmpdir())))
	const tidy = (text: string) => roots.reduce((out, root) => out.replaceAll(root, '<project>'), text)
	return { code: run.code, stdout: tidy(run.stdout), stderr: tidy(run.stderr) }
}

/** Runs `node src/cli.ts` with these arguments and waits for it. A run that hangs is stopped, so its test fails. */
export function canon(...args: string[]): Run {
	const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 20_000 })
	return clean(args, { code: run.status, stdout: run.stdout, stderr: run.stderr })
}

/**
 * Starts `node src/cli.ts` with these arguments, so several runs can go at once. `onStderr` gets the
 * stderr so far each time more arrives, so a test can act on a message while the run goes on.
 */
export function start(
	args: string[],
	env: Record<string, string> = {},
	onStderr?: (stderr: string) => void,
): Promise<Run> {
	const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } })
	let stdout = ''
	let stderr = ''
	child.stdout.on('data', (chunk) => {
		stdout += chunk
	})
	child.stderr.on('data', (chunk) => {
		stderr += chunk
		onStderr?.(stderr)
	})
	return new Promise((resolve) => child.on('close', (code) => resolve(clean(args, { code, stdout, stderr }))))
}
