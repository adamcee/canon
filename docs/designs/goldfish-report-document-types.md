**Ready with changes**

# Goldfish report: document types

The JSON Schema approach works. I ran the design's own example with ajv 8.20 and `yaml` 2.9.1, and a skill schema and an agent schema passed all 11 harness skills and both agents (`builder.md` with its description quoted). The core idea needs no change. The messages, the line rules and the example step are not finished, and one plan step breaks an existing test.

## Must fix

### 1. Step 4 breaks the example's test

**What is wrong.** The plan adds `canon-type` to the agent files in `examples/egm-reviewers`. A target keeps its source's header byte for byte, so the `canon-type:` line reaches `dist/`. The test "the example builds files identical to the originals" in `test/cli.test.ts` then fails, and the example's README promise ("Each built file is identical to its original") is no longer true.

**Why it matters.** `npm run check` fails at step 4, or the builder weakens a test that proves the byte-for-byte promise.

**Change.** Leave `egm-reviewers` alone. Add a new small example, such as `examples/typed-skill`, with one skill file, `schemas/base.json` and `schemas/skill.json`. The issue asks for a skill example anyway. Add a test that `canon check` passes on it.

### 2. The line rules are wrong in two cases

**What is wrong.**
- **A missing nested key.** The design puts every missing key on the closing `---`. A missing `command` under `hooks` then points at the end of the header with "add `command: …` above this line", which puts the key at the top level.
- **A wrong value whose value starts on a later line.** The `yaml` package gives the position of the value node. For `hooks:` with a block under it, the value node starts on the next line (tested: key on line 2, value node on line 3). The design says "that key's line".

**Why it matters.** AGENTS.md says every message names the right line and the fix.

**Change.** State these rules in the design:
- A missing top-level key goes on the closing `---`. A missing nested key goes on the line of the parent key or list item, with "add `command: …` under this line".
- An unknown key and a wrong value go on the line of the pair's key, read from the key node, not the value node. A list item with no key uses the item's own line.
- Every line is the YAML line plus 1, for the opening `---`.

Add tests for a missing nested key and an unknown nested key. The plan tests only a wrong nested value.

### 3. The message table covers three cases out of many

**What is wrong.** The table has one row each for a missing key, an unknown key with a near miss, and an `enum` value. It does not say what canon prints for:
- an unknown key with no near miss. There is no fix in the message.
- a wrong `type`, `pattern`, `minLength` or any other keyword.
- `anyOf` and `oneOf`, where ajv gives one error per branch plus a summary (tested: 3 errors for one bad value).
- an error that is not under `/header`. A user who writes the schema for the header itself, with no `header` wrapper, gets "a skill header needs `name`" on a header that has `name`.

**Why it matters.** The builder has to invent these, and the first user who writes a `type` or `pattern` rule sees them.

**Change.** Add to the design:
- Unknown key, no near miss: "a skill header has no key `foo`; remove it, or add it to schemas/skill.json".
- Any other keyword: the key in backticks, then ajv's own message, such as "`name` must be string". Keep the special wording only for `enum`.
- Report each ajv error as its own line. Do not try to merge `anyOf` branches.
- An error outside `/header` is a schema mistake. Report it on the schema file: "this schema must describe `header`; see the README". This case goes away if open question 1 changes (finding 7).

### 4. "The keys the type's schemas describe" has no rule

**What is wrong.** "Did you mean" needs a list of known keys. ajv does not give one. The keys sit under `properties`, in the type schema, in the base, behind `$ref`, and at any depth.

**Change.** State a simple rule: the known keys are every name under any `properties` in the type's schema file and in every file it reaches by `$ref`. Depth is ignored. A near miss from another depth is rare and harmless.

### 5. Schema failures need more care than "its message passed on"

I tested each of these.

| Schema mistake | What ajv does | Change |
|---|---|---|
| A misspelled keyword in `base.json` | Throws when `skill.json` is compiled. The message does not name `base.json`. | Compile every loaded file on its own, so the problem names the file that holds the mistake. |
| A cycle of only `$ref` (`a.json` refers to `b.json`, which refers to `a.json`) | Throws `RangeError: Maximum call stack size exceeded`. | Catch every throw, not only ajv's own errors. Print "this schema refers to itself through `$ref`". The loader in `cli.ts` also needs a seen-set so it does not loop. |
| `"$schema"` set to draft-07 | Throws `no schema with key or ref "http://json-schema.org/draft-07/schema#"`. | Print "canon reads JSON Schema 2020-12; set `$schema` to …". |
| A schema with its own `$id` URL | A relative `$ref` then resolves against the URL and fails with `can't resolve reference base.json from id https://…`. | Reject `$id` in a schema file with a message. canon names schemas by path. |
| `"format": "email"` | Throws `unknown format "email" ignored in schema`. | Passing the message on is enough. Say in the README that `format` is not supported. |

A sane recursive schema (a `$ref` to itself under `properties`) compiles and works.

The loader must also strip a fragment (`base.json#/$defs/hook` works in ajv, tested) and skip a `$ref` that starts with `#`.

Schema files have no key lines, so say where these go: line 1 of the schema file. A missing file goes on `canon.yaml`.

### 6. Tests the plan is missing

- **A typed file with `canon-id` and `unevaluatedProperties: false` passes.** This proves canon's own keys stay out of the view. It is the most likely bug.
- `canon-type: 42` and `canon-type: [a]` fail with a message.
- `types` that is a list, or a path that is not text, fails.
- Each row of the table in finding 5.
- A CLI test that a header problem stops `tangle` and writes nothing.
- A nested missing key and a nested unknown key (finding 2).

## Optional

### 7. Make the view the header itself (open question 1)

See the answer below. This removes the wrapper from every schema, removes the "error outside `/header`" case, and lets an editor use the same schema file.

### 8. The issue says the base schema "needs `canon-id`"; the design makes that impossible

The deciding comment on issue 11 gives `schemas/base.json`, "which needs `canon-id`", as its example. The design strips `canon-` keys from the view, so no schema can require `canon-id`. Stripping is the simpler rule and I agree with it. Say plainly in the design and the README that a schema cannot see or require `canon-` keys.

### 9. "a skill header" needs "an" for "agent"

The message would read "a agent header". Reword so no article is needed: "the agent header needs `description`; …" and "the agent header has no key `modle`; …".

### 10. README edits the plan does not list

- Remove "Checked headers" from the Planned list.
- Fix "the only one is `canon-id`" under Headers.
- Fix "The code is four files" if the check goes in a new file. Say in the plan which file holds it. A new `src/types.ts` is cleaner than growing `tangle.ts`.
- Use `readUtf8` and `within` for schema files, as for sources, so a schema that is not UTF-8 or links outside the project fails the same way.

### 11. Two things a harness user will meet

- `agents/builder.md` is still not valid YAML (its description holds `passes: high`). canon already fails on it before any type check. The plan's hand check handles this by quoting; the harness file needs the same edit before canon runs there.
- A skill file with no `canon-type` line is never checked, and nothing reports the missing line. This follows the issue ("a file with no type passes unchecked"), so it is not a fault. It does mean a new skill can skip the check without anyone noticing. No change now.

## The open questions

### 1. The view's shape: change the default to the header itself

- **For the wrapper:** a later headings check adds a sibling key and no schema changes.
- **Against it:**
  - Nothing reads headings now. AGENTS.md says a feature waits for a real file that needs it. The wrapper is the one part of this design built ahead of a need.
  - It breaks a stated goal. "Editors and other tools understand them" holds only when the schema describes what the editor sees, which is the header. A YAML language server or a front matter lint rule cannot use a schema wrapped in `header`.
  - It costs six lines in every type schema and one confusing failure (finding 3, last bullet).
  - Changing later is cheap. `canon.yaml` has a version number, and a project has a handful of schemas.
- **Answer:** the view is the header. The issue comment's wording, "that view holds only the header's keys", fits this reading.

### 2. Joining the base: agree with the default (`$ref` and `unevaluatedProperties`)

- **Against it:** a user who forgets `unevaluatedProperties: false` gets a schema that accepts `modle: opus` without a word, which is the problem in the issue. A user who writes `additionalProperties: false` gets "no key `description`" for a key the base requires (tested).
- **For it:** it is standard, it adds no joining rule of canon's own, and a type can choose to allow unknown keys. The second mistake above fails loudly. The first is a schema author's choice that canon cannot tell from a mistake.
- **Answer:** keep the default. The README example must show `unevaluatedProperties: false` and say what happens without it.

The base schema is the main cost of this design: the `$ref` loader, the path rules and most of finding 5 exist only for it. The issue comment decided it, so I do not argue it again.

### 3. Naming types: agree with the default (a `types` map)

- **Against it:** one more block in `canon.yaml`.
- **For it:** the base is not a type, the list of types for "did you mean" is explicit, and `canon.yaml` already names every other folder.

### 4. ajv's strict mode: agree with the default

- **Against it:** strict mode rejects `format` and editor-only keywords such as `markdownDescription`.
- **For it:** it catches `requird` (tested: `strict mode: unknown keyword: "requird"`). A schema with a misspelled keyword that checks nothing is the worst failure this feature can have.
- ajv's `strictTypes` default only prints a warning to the console (tested), so turning it off removes noise and loses no check.

## What I tested

All in `/private/tmp/claude-501/s/710826471884/scratchpad/goldfish-11/`, with ajv 8.20.0, `yaml` 2.9.1 and Node 26.

| Claim | Result |
|---|---|
| The design's `skill.json` and `base.json`, registered under `schemas/skill.json` and `schemas/base.json` with no `$id` | Works. `"$ref": "base.json"` resolves to `schemas/base.json`, also when a different `base.json` sits at the root. |
| `./base.json`, `../shared/base.json`, `base.json#/$defs/h` | All resolve. |
| `unevaluatedProperties: false` with a `$ref` base | Accepts the base's keys. Reports each unknown key by name in `params.unevaluatedProperty`. |
| `additionalProperties: false` with a `$ref` base | Rejects the base's own `description`, as the design says. |
| All errors collected | A header with two misspelled keys and two missing keys gives four errors. |
| A wrong value in the base does not make its key "unknown" | Correct: only the value error is reported. |
| Strict mode with `strictTypes: false` | Catches `requird`. Compiles `properties` with no `type` beside it. |
| Schema mistakes | See the table in finding 5. |
| Line numbers from `yaml` (`parseDocument` with a `LineCounter`) | A key at any depth has a position. A misspelled `type: comand` four levels under `hooks` was reported on its own line. The value node of a block starts one line below its key (finding 2). |
| The harness headers | A base (`name`, `description`), a skill schema (the base only) and an agent schema (`model`, `effort`, `tools`, `hooks`) pass all 11 skills, `pr-reviewer.md` and `builder.md` with its description quoted. `hooks` needs `additionalProperties` for the event names, then `items` and nested `properties`; about 12 lines. `builder.md` as written fails as invalid YAML. |
| A null value (`model:`) and a number (`effort: 3`) | Each is reported on its key's line as an `enum` error. |
| Cost | ajv adds 5 packages. One `Ajv` and one compile took about 7 ms. |
