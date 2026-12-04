# Working in this repository

`canon` builds Markdown target files from source files that include each other. Read `README.md` first.

## The gate

**`npm run check` passes before you open a pull request.** It runs Biome, the type check and the tests.
`npm run format` applies Biome's fixes. The same check runs on every pull request.

## Rules

- **Test on real things, with nothing faked.** End-to-end tests run the real command line on real files in a
  temporary folder. Core tests call `tangle()` with file text.
- **Fail loudly.** Every problem message names the file, the line and the fix. Nothing is skipped or
  dropped without a message.
- **Comments say why,** in short, plain sentences. A comment never names a person and never holds history;
  that belongs in Git.
- **One concern per issue.** An issue says what is wrong and when it is done, and the done-when names a
  test that fails before the fix.
- **A fresh agent reviews each pull request,** one that did not write the code.
- **Remove dead code** when it is safe to.
- **Keep it small.** A new feature waits for a real file that needs it.

## How the code works

- **Never write Markdown back out from a parsed tree.** The parser only finds positions. Targets are made
  by copying source lines.
- **Only `src/cli.ts` touches the disk.** Everything else takes text in and gives text out.
- **After changing output, rebuild the example:** `npm run canon -- tangle examples/egm-reviewers`. A test
  checks that it is current.
