# Plan: document types

Design: [document-types.md](document-types.md). Issue: https://github.com/adamcee/canon/issues/11

## Shape of the work

One pull request, built test first by one builder and reviewed by a fresh reviewer. The steps below are commits in that pull request, in order. Each step's tests fail before its code and pass after it. `npm run check` passes after every step.

## Steps

### 1. `types` in canon.yaml and `canon-type` in the header

- `readConfig` in `src/tangle.ts` accepts an optional `types` map of type name to schema path, checked like a `sources` folder. The unknown-key message lists `types`.
- `readHeader` in `src/source.ts` accepts `canon-type` and stores its value on the source. The unknown-`canon-`-key message names both keys.
- Failures and tests, one each: an unknown type with "did you mean"; `canon-type: 42` and `canon-type: [a]`; `canon-type` with no `types` in `canon.yaml`; `types` given as a list; a path that is not text.

### 2. Loading schemas

- `src/cli.ts` reads each schema file named under `types`, then each file named in a `$ref`, once each, with `readUtf8` and `within` as for sources. It strips a fragment and skips a `$ref` that starts with `#`. It passes `{ path, text }` for each to `tangle()`.
- New `src/types.ts` parses each as JSON and compiles each file on its own with ajv's 2020-12 class, registered under its path. Strict mode on, `strictTypes` off. Every throw is caught.
- Add `ajv` to `dependencies` in `package.json`.
- Failures and tests, one each, as in the design's second message table: a missing file; text that is not JSON; a misspelled keyword in the base, reported on the base; another `$schema` draft; an `$id`; a `$ref` to a URL; a `$ref` outside the project; a `$ref` cycle.
- Test: a type schema that uses `"$ref": "base.json"` compiles.

### 3. Checking a typed file

- For each source with a `canon-type`, check its header's keys minus `canon-` keys.
- Lines from the `yaml` package's key nodes, as in the design. A missing top-level key goes on the closing `---`; a missing nested key goes on its parent's line.
- Messages as in the design's first table. "Did you mean" collects every name under any `properties` in the type's schema and the files it reaches.
- Tests:
  - a misspelled key, and an unknown key with no near miss;
  - a missing key from the base schema, and one from the type schema;
  - a missing nested key and an unknown nested key under `hooks`;
  - a wrong `enum` value on a key whose value is a block;
  - a wrong `type`;
  - a typed file with `canon-id` and `unevaluatedProperties: false` passes;
  - a file with no `canon-type` and an odd header passes;
  - with several typed files, each gets only its own problems;
  - a CLI test: a header problem stops `tangle`, and nothing is written.
- The property test: a project whose files have no `canon-type` builds the same targets and lock as before.

### 4. README and example

- README, under Headers: `canon-type`, the `types` map, one skill schema and one base schema, why `unevaluatedProperties` and what happens without it, that a schema cannot see `canon-` keys, and that `format` is not supported. Fix "the only one is `canon-id`", remove "Checked headers" from Planned, and update the line that counts the code's files.
- New example `examples/typed-skill`: one skill file, `schemas/base.json` and `schemas/skill.json`. Leave `examples/egm-reviewers` as it is, because its test checks that its targets match its originals byte for byte. Add a test that `canon check` passes on the new example.

## Verification

- `npm run check` and CI pass.
- By hand, with the built CLI: copy three chameleon-harness files (one skill, `agents/pr-reviewer.md`, and `agents/builder.md` with its description quoted) into a temporary project with a skill and an agent schema. The agent schema covers the nested `hooks` key. `canon check` passes. Then misspell one key, remove another and remove a nested one; `canon check` fails with all three, on the right lines.
- The reviewer runs the same by hand and probes the schema mistakes in the design's second table.

## Cost

About one short coding run for the builder, plus one review and one or two fix rounds.
