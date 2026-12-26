import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		// A worktree here is another checkout with its own copy of every test, and Vitest does not read .gitignore.
		exclude: [...configDefaults.exclude, '.claude/worktrees/**'],
	},
})
