# Design: document types

Issue: https://github.com/adamcee/canon/issues/11

## Overview

A source file can name its type in its header with `canon-type: skill`. `canon.yaml` maps each type to a JSON Schema file. `canon check` checks the header of every typed file against its type's schema. A missing key, a misspelled key or a wrong value fails, and the message gives the file, the line and the fix.

## Problem

canon reads only its own `canon-` header keys and passes every other key through unchecked. A skill file whose header says `modle: opus`, or has no `description`, reaches the target and the agent that loads it. Nothing reports the mistake until an agent misbehaves.

canon's first real use is the skill and agent files of chameleon-harness. Claude Code needs `name` and `description` in a skill's header, and an agent file adds keys such as `model`, `effort` and `hooks`.

## Goals

- A typed file whose header misses a required key, holds a key its type does not allow, or holds a value its type does not allow fails `canon check`.
- Each message names the file, the line and the fix, with "did you mean" for a near-miss key.
- Types share rules through a base schema, so `description` is required once, not in every type.
- Schemas are standard JSON Schema that describe the header itself, so an editor or another tool can use the same file.
- A file with no `canon-type` is not checked.

## Non-goals

- Checking anything but the header, such as headings. That waits for a real file that needs it.
- Checking targets. A target's header is its source's header, byte for byte.
- Schemas fetched over the network, schemas with their own `$id`, or schemas shipped inside canon.
- A schema format of canon's own.

## Design

### canon.yaml

A new optional key, `types`, maps each type name to a schema file, by path from the project root:

```yaml
canon: 1
sources: [agents, skills, shared]
targets: ["agents/*.md", "skills/*/SKILL.md"]
out: dist
types:
  skill: schemas/skill.json
  agent: schemas/agent.json
```

A path is checked like a `sources` folder: inside the project, with `/` between folders.

### The header key

`canon-type: skill` names the file's type. canon already reads every `canon-` key itself, and `canon-type` joins `canon-id` as a key it knows. Its value must be text naming a type listed under `types`.

### What a schema checks

A schema checks the header's keys as YAML reads them, minus canon's own `canon-` keys. canon checks those itself, so a schema cannot see or require `canon-id` or `canon-type`, and no schema has to list them.

### Schemas and the base schema

Schemas use JSON Schema 2020-12. A type schema shares rules with a base schema through the standard `$ref`, by a path relative to the schema file:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "$ref": "base.json",
  "properties": { "name": { "type": "string" } },
  "required": ["name"],
  "unevaluatedProperties": false
}
```

`base.json` here requires `description`. `unevaluatedProperties: false` rejects any key that neither the type schema nor the base describes. Without it, unknown keys pass. The older `additionalProperties: false` cannot see keys described in a `$ref`, so it rejects the base's own keys. The README shows `unevaluatedProperties: false` and says both.

canon loads each schema named under `types`, then every file a schema names in a `$ref`, following each file once. A `$ref` that starts with `#` stays inside its file, and a fragment such as `base.json#/$defs/hook` loads `base.json`. canon registers each schema under its path from the project root, so `"$ref": "base.json"` in `schemas/skill.json` resolves to `schemas/base.json`. Schema files are read as sources are: UTF-8 only, and inside the project.

### Checking

canon uses ajv, the most widely used JSON Schema checker for JavaScript, through its 2020-12 class with every error collected. ajv's strict mode stays on, so a misspelled schema keyword such as `requird` fails instead of checking nothing. Its `strictTypes` rule, which only prints warnings, is off. Strict mode also rejects `format`, which the README says canon does not support.

The check sits in a new file, `src/types.ts`.

### Messages for a header

Each ajv error becomes one problem. Errors are not merged, so an `anyOf` with two failing branches gives a problem for each.

| Error | Line | Message |
|---|---|---|
| A top-level key is missing | The header's closing `---` | the skill header needs `description`; add `description: …` above this line |
| A nested key is missing | The line of its parent key or list item | the skill header needs `command` under `hooks.PostToolBatch[0]`; add `command: …` under this line |
| An unknown key, near a known one | That key's line | the skill header has no key `modle`; did you mean `model`? |
| An unknown key, near none | That key's line | the skill header has no key `foo`; remove it, or add it to schemas/skill.json |
| A value not in an `enum` | That key's line | `model` must be one of opus, sonnet, haiku |
| Any other keyword | That key's line | the key in backticks, then ajv's own message, as in "`name` must be string" |

- **Lines.** A key's line is the line of the key itself, read from the YAML key node, not its value: a block value starts on the next line. A list item with no key uses the item's own line. Every line counts the header's opening `---`.
- **Known keys.** "Did you mean" compares an unknown key with every name under any `properties` in the type's schema file and every file it reaches by `$ref`, at any depth. It uses canon's existing closeness check.

### Messages for a schema or a type

| Mistake | Where | Message |
|---|---|---|
| `canon-type` names a type `types` does not list | The `canon-type` line | no type `skil`; did you mean `skill`? |
| `canon-type` is not text | The `canon-type` line | write the type as `canon-type: name` |
| `canon-type` is set and `canon.yaml` has no `types` | The `canon-type` line | canon.yaml lists no types; add `types:` with this one |
| `types` is not a map of names to paths | `canon.yaml` | set `types` to type names and schema paths, as in `skill: schemas/skill.json` |
| A schema file is missing | `canon.yaml` | the schema file `schemas/skil.json` does not exist |
| A schema file is not JSON, or ajv rejects it | Line 1 of that schema file | ajv's message, naming the file that holds the mistake |
| `$schema` names another draft | Line 1 of that schema file | canon reads JSON Schema 2020-12; set `$schema` to https://json-schema.org/draft/2020-12/schema |
| A schema has its own `$id` | Line 1 of that schema file | remove `$id`; canon names schemas by their path |
| A `$ref` to a URL or outside the project | Line 1 of that schema file | copy the schema into the project and refer to it by path |
| A `$ref` cycle with nothing in between | Line 1 of that schema file | this schema refers to itself through `$ref` |

Each loaded file is compiled on its own first, so a mistake in `base.json` names `base.json`, not the type that uses it. canon catches every error ajv throws, including a stack overflow from a `$ref` cycle.

### Where the code goes

`src/cli.ts` is the only part that touches the disk, so it reads the schema files and their `$ref` files and hands their text to the core. `src/types.ts` compiles them and checks each typed source. A problem stops `tangle`, as every other problem does.

## Alternatives

- **A `header` wrapper,** so a schema checks `{ "header": { … } }` and a later headings check adds a sibling key. Dropped: nothing reads headings yet, every schema gets one more level, an editor cannot use a wrapped schema for the header, and a schema written without the wrapper fails confusingly. canon is new, so the shape can change when a body check comes.
- **A list of required and allowed keys in `canon.yaml`.** It needs no dependency and gives the same messages for keys. It cannot check values, and it is a format of canon's own.
- **canon joins the base and the type itself,** from a `base:` key in `canon.yaml`, and adds `unevaluatedProperties: false` on its own. The schemas would be shorter, but canon would have its own rule for joining schemas, and a type could not choose to allow unknown keys.
- **The type's name is its schema file's name,** so `canon.yaml` needs only a folder. The base schema would then count as a type too.
- **remark-lint-frontmatter-schema or remark-lint-frontmatter-validation.** Both check a header against JSON Schema, but neither reports the key's line or names the misspelled key (issue 12).

## Open questions

Each has a default the plan follows.

1. **What a schema checks:** the header itself (default, changed after the goldfish review), or `{ "header": { … } }`.
2. **Joining the base:** the user writes `$ref` and `unevaluatedProperties` (default), or canon joins a `base:` schema itself.
3. **Naming types:** a `types` map in `canon.yaml` (default), or the schema file's name.
4. **ajv's strict mode:** on, with `strictTypes` off (default), or off.

## Cost

One new dependency, ajv, which adds 5 packages (2.8 MB installed). About one short coding run.
