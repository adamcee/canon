# Plan: document types

Design: [document-types.md](document-types.md). Issue: https://github.com/adamcee/canon/issues/11

## Shape of the work

One pull request, built test first by one builder and reviewed by a fresh reviewer. The steps below are commits in that pull request, in order. Each step's tests fail before its code and pass after it. `npm run check` passes after every step.

## Steps

### 1. `types` in canon.yaml and `canon-type` in the header

- `readConfig` in `src/tangle.ts` accepts an optional `types` map of type name to schema path. A path is checked like a `sources` folder: inside the project, with `/` between folders. The unknown-key message lists `types`.
- `readHeader` in `src/source.ts` accepts `canon-type` and stores its value on the source. The unknown-`canon-`-key message names both keys.
- A `canon-type` that `types` does not list fails, with "did you mean". A `canon-type` with no `types` in `canon.yaml` fails.
- Tests: core tests for each message; a CLI test with a typed file and a `types` map that loads.

### 2. Loading schemas

- `src/cli.ts` reads each schema file named under `types`, then each file named in a relative `$ref`, and passes `{ path, text }` for each to `tangle()`.
- The core parses each as JSON and compiles it with ajv's 2020-12 class, registered under its path. Strict mode on, `strictTypes` off.
- Failures, each with the file and the fix: a missing schema file; text that is not JSON; a schema ajv rejects (its message passed on, such as an unknown keyword); a `$ref` to a URL or outside the project.
- Add `ajv` to `dependencies` in `package.json`.
- Tests: one per failure above, and a type schema that uses `"$ref": "base.json"`.

### 3. Checking a typed file

- For each source with a `canon-type`, build the view `{ header }` from the header's keys minus `canon-` keys, and check it.
- Map each ajv error to a line with the `yaml` package's positions: a missing key goes on the closing `---`; an unknown key and a wrong value go on that key's line, at any depth.
- Messages as in the design's table. "Did you mean" uses the existing `closest` helper against the keys the type's schemas describe.
- Tests: a misspelled key, a missing key from the base schema, a missing key from the type schema, a wrong value on a nested key (under `hooks`), a file with no `canon-type` and a bad header that passes, and a typed file in a list of several with only its own problems reported.
- The property test: a project whose files have no `canon-type` builds the same targets and lock as before.

### 4. README and example

- README, under Headers: `canon-type`, the `types` map, the view, one skill schema and one base schema, and why `unevaluatedProperties` and not `additionalProperties`.
- `examples/egm-reviewers`: add a `types` map and a schema for its agent files, built on a base schema. Rebuild the example; a test checks it is current.

## Verification

- `npm run check` and CI pass.
- By hand, with the built CLI: copy three chameleon-harness files (one skill, `agents/pr-reviewer.md`, and `agents/builder.md` with its description quoted) into a temporary project with a skill and an agent schema. `canon check` passes. Then misspell one key and remove another; `canon check` fails with both, on the right lines.
- The reviewer runs the same by hand and probes schema mistakes: a misspelled keyword, a `$ref` cycle, a `$ref` to a missing file.

## Cost

About one short coding run for the builder, plus one review and one or two fix rounds.

## Open

The design's four open questions each have a default this plan follows. A different answer changes step 3 (the view's shape) or steps 1 and 2 (how the base and the types are named).
