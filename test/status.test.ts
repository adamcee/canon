// status and the lock it compares, run end to end on real projects.
import { rmSync, writeFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { allCurrent, at, built, EDITED, LOCK, readLock, row, WROTE } from './fixture.ts'
import { canon } from './helpers.ts'

describe('status gives each target its state', () => {
	test('current', () => {
		const root = built()
		expect(canon('status', root)).toEqual({ code: 0, stdout: allCurrent.join(''), stderr: '' })
	})

	test('stale: the source changed and nobody touched the target', () => {
		const root = built()
		writeFileSync(at(root, 'shared/rules.md'), 'New rule.\n')
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [
				...allCurrent.slice(0, 4),
				row('stale', 'agents/stale.md'),
				row('out of date', 'canon.lock.json'),
			].join(''),
			stderr: '',
		})
	})

	test('edited: the target matches neither the rebuild nor the lock', () => {
		const root = built()
		writeFileSync(at(root, 'dist/agents/edited.md'), 'Edited by hand.\n')
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [allCurrent[0], row('edited', 'agents/edited.md'), ...allCurrent.slice(2)].join(''),
			stderr: `${EDITED}\n`,
		})
	})

	test('missing', () => {
		const root = built()
		rmSync(at(root, 'dist/agents/missing.md'))
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [...allCurrent.slice(0, 3), row('missing', 'agents/missing.md'), allCurrent[4]].join(''),
			stderr: '',
		})
	})

	test('no longer built: the lock lists a target the build no longer makes', () => {
		const root = built()
		rmSync(at(root, 'agents/gone.md'))
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [
				allCurrent[0],
				allCurrent[1],
				allCurrent[3],
				allCurrent[4],
				row('no longer built', 'agents/gone.md'),
				row('out of date', 'canon.lock.json'),
			].join(''),
			stderr: '',
		})
	})

	test('all five in one project', () => {
		const root = built()
		writeFileSync(at(root, 'shared/rules.md'), 'New rule.\n')
		writeFileSync(at(root, 'dist/agents/edited.md'), 'Edited by hand.\n')
		rmSync(at(root, 'dist/agents/missing.md'))
		rmSync(at(root, 'agents/gone.md'))
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [
				row('current', 'agents/current.md'),
				row('edited', 'agents/edited.md'),
				row('missing', 'agents/missing.md'),
				row('stale', 'agents/stale.md'),
				row('no longer built', 'agents/gone.md'),
				row('out of date', 'canon.lock.json'),
			].join(''),
			stderr: `${EDITED}\n`,
		})
	})

	test('a lock that is not there', () => {
		const root = built()
		rmSync(at(root, LOCK))
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [...allCurrent, row('missing', 'canon.lock.json')].join(''),
			stderr: '',
		})
	})
})

type Json = Record<string, unknown> & { targets: Record<string, unknown>[] }

/** Each object's keys in reverse order. */
const reversed = (value: object) => Object.fromEntries(Object.entries(value).reverse())

describe('a lock that only looks different is current, and tangle rewrites it in its own layout', () => {
	test.each<[string, (lock: Json) => string]>([
		['indentation changed', (lock) => JSON.stringify(lock, null, '\t')],
		['keys reordered at the top', (lock) => JSON.stringify(reversed(lock), null, 2)],
		[
			'keys reordered in a target entry',
			(lock) => JSON.stringify({ ...lock, targets: lock.targets.map(reversed) }, null, 2),
		],
		[
			'keys reordered in a source entry',
			(lock) =>
				JSON.stringify(
					{
						...lock,
						targets: lock.targets.map((t) => ({ ...t, sources: (t.sources as object[]).map(reversed) })),
					},
					null,
					2,
				),
		],
		[
			'an unknown key added at every level',
			(lock) =>
				JSON.stringify({
					note: 1,
					...lock,
					targets: lock.targets.map((t) => ({
						...t,
						note: 2,
						sources: (t.sources as object[]).map((s) => ({ ...s, note: 3 })),
					})),
				}),
		],
	])('%s', (_, reshape) => {
		const root = built()
		const exact = readLock(root)
		writeFileSync(at(root, LOCK), reshape(JSON.parse(exact)))
		expect(readLock(root)).not.toBe(exact)
		expect(canon('status', root)).toEqual({ code: 0, stdout: allCurrent.join(''), stderr: '' })
		expect(canon('tangle', root)).toEqual({ code: 0, stdout: WROTE, stderr: '' })
		expect(readLock(root)).toBe(exact)
	})
})

describe('a lock whose data changed is out of date', () => {
	const sourceOf = (lock: Json, path: string) =>
		lock.targets.find((t) => t.path === path)!.sources as object[]
	test.each<[string, (lock: Json) => void, string[]]>([
		[
			"a target's hash",
			(lock) => {
				lock.targets[0].hash = '0'.repeat(64)
			},
			allCurrent,
		],
		[
			'a source added',
			(lock) => {
				sourceOf(lock, 'agents/current.md').push({ id: 'x', path: 'shared/x.md', hash: '0', lines: [[1, 1]] })
			},
			allCurrent,
		],
		[
			'a source removed',
			(lock) => {
				sourceOf(lock, 'agents/stale.md').pop()
			},
			allCurrent,
		],
		[
			'a target added',
			(lock) => {
				lock.targets.push({ path: 'agents/extra.md', hash: '0', sources: [] })
			},
			[...allCurrent, row('no longer built', 'agents/extra.md')],
		],
	])('%s', (_, change, rows) => {
		const root = built()
		const lock = JSON.parse(readLock(root))
		change(lock)
		writeFileSync(at(root, LOCK), JSON.stringify(lock))
		expect(canon('status', root)).toEqual({
			code: 1,
			stdout: [...rows, row('out of date', 'canon.lock.json')].join(''),
			stderr: '',
		})
	})
})

test('the same project built twice gives the same lock bytes, with _readme first', () => {
	const root = built()
	const first = readLock(root)
	expect(
		first.startsWith('{\n  "_readme": "Generated by canon tangle. Do not edit.",\n  "canon": 1,\n'),
	).toBe(true)
	expect(canon('tangle', root)).toEqual({ code: 0, stdout: WROTE, stderr: '' })
	expect(readLock(root)).toBe(first)
	expect(readLock(built())).toBe(first)
})
