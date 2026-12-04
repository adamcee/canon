# Design: document types

Issue: https://github.com/adamcee/canon/issues/11

## Overview

A source file can name its type in its header with `canon-type: skill`. `canon.yaml` maps each type to a JSON Schema file. `canon check` checks every typed file against its type's schema. A missing key, a misspelled key or a wrong value fails, and the message gives the file, the line and the fix.

The schema checks a small JSON view of the file. In this change the view holds only the header. Later it can hold more of the file, such as its headings, without a new format.

## Problem

canon reads only its own `canon-` header keys and passes every other key through unchecked. A skill file whose header says `modle: opus`, or has no `description`, reaches the target and the agent that loads it. Nothing reports the mistake until an agent misbehaves.

canon's first real use is the skill and agent files of chameleon-harness. Claude Code needs `name` and `description` in a skill's header, and an agent file adds keys such as `model`, `effort` and `hooks`.

## Goals

- A typed file whose header misses a required key, holds a key its type does not allow, or holds a value its type does not allow fails `canon check`.
- Each message names the file, the line of the key (or of the header's closing `---` for a missing key) and the fix, with "did you mean" for a near-miss key.
- Types share rules through a base schema, so `description` is required once, not in every type.
- Schemas are standard JSON Schema, so editors and other tools understand them.
- A file with no `canon-type` is not checked.

## Non-goals

- Checking anything but the header. The view leaves room for headings later; nothing reads them now.
- Checking targets. A target's header is its source's header, byte for byte.
- Schemas fetched over the network, or shipped inside canon for skills and agents.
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

### The header key

`canon-type: skill` names the file's type. canon already reads every `canon-` key itself, and `canon-type` joins `canon-id` as a key it knows. Its value must be a name listed under `types`.

### The JSON view

canon checks this object, not the raw header:

```json
{ "header": { "name": "data-design", "description": "…" } }
```

`header` holds the header's keys as YAML reads them, minus canon's own `canon-` keys. canon checks those itself, so no schema has to list them. Putting the header under a `header` key means a later check, such as required headings, adds a sibling key and leaves existing schemas valid.

### Schemas and the base schema

Schemas use JSON Schema 2020-12. A type schema shares rules with a base schema through the standard `$ref`, by a path relative to the schema file:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "header": {
      "type": "object",
      "$ref": "base.json",
      "properties": { "name": { "type": "string" } },
      "required": ["name"],
      "unevaluatedProperties": false
    }
  },
  "required": ["header"]
}
```

`base.json` describes a header: here it requires `description`. `unevaluatedProperties: false` rejects any key that neither the type schema nor the base describes. The older `additionalProperties: false` cannot see keys described in a `$ref`, so it would reject the base's own keys; the README says to use `unevaluatedProperties`.

canon loads each schema named under `types`, then every file a schema names in a relative `$ref`, and so on. It registers each schema under its path from the project root, so ajv resolves `"$ref": "base.json"` in `schemas/skill.json` to `schemas/base.json`. A `$ref` to a file outside the project, or to a URL, fails with a message.

### Checking

canon uses ajv, the most widely used JSON Schema checker for JavaScript, through its 2020-12 class with every error collected. ajv's strict mode stays on, except for the rule that every keyword needs a `type` beside it. Strict mode reports a misspelled schema keyword, such as `requird`, which would otherwise be ignored.

canon writes its own message for each ajv error:

| ajv error | Line | Message |
|---|---|---|
| A key is missing | The header's closing `---` | a skill header needs `description`; add `description: …` above this line |
| An unknown key | That key's line | a skill header has no key `modle`; did you mean `model`? |
| A wrong value | That key's line, nested keys included | `model` must be one of opus, sonnet, haiku |

The line comes from the `yaml` package canon already uses: it gives the position of every key, at any depth. "Did you mean" compares the unknown key with the keys the type's schemas describe, using canon's existing closeness check.

### What fails besides a bad header

- `canon-type` names a type that `types` does not list, with "did you mean" when a listed type is close.
- `canon-type` is set but `canon.yaml` has no `types`.
- A schema file is missing, is not valid JSON, is not a valid schema, or has a `$ref` that cannot be loaded. These are reported on `canon.yaml`'s line for that type, or on the schema file.

### Where the code goes

`src/cli.ts` is the only part that touches the disk, so it reads the schema files and their `$ref` files and hands their text to the core. The core parses them, compiles them with ajv and checks each typed source. A check problem stops `tangle`, as every other problem does.

## Alternatives

- **A list of required and allowed keys in `canon.yaml`.** It needs no dependency and gives the same messages for keys. It cannot check values or grow to headings, and it is a format of canon's own. Dropped for JSON Schema files.
- **canon combines the base and the type itself,** from a `base:` key in `canon.yaml`, and adds `unevaluatedProperties: false` on its own. The schemas would be shorter, but canon would have its own rule for joining schemas, and a type could not choose to allow unknown keys. Standard `$ref` was chosen.
- **The type's name is its schema file's name,** so `schemas/skill.json` serves `canon-type: skill` and `canon.yaml` needs only a folder. It saves the `types` map, but the base schema then counts as a type too.
- **The view is the header itself,** `{ "name": … }`, not `{ "header": { … } }`. Schemas are one level shallower now, and every schema changes once body checks come.
- **remark-lint-frontmatter-schema or remark-lint-frontmatter-validation.** Both check a header against JSON Schema, but neither reports the key's line or names the misspelled key (issue 12).

## Open questions

Each has a default the plan follows.

1. **The view's shape:** `{ "header": { … } }` (default) or the header itself.
2. **Joining the base:** the user writes `$ref` and `unevaluatedProperties` (default), or canon joins a `base:` schema itself.
3. **Naming types:** a `types` map in `canon.yaml` (default), or the schema file's name.
4. **ajv's strict mode:** on, without the `type`-beside-keywords rule (default), or off.

## Cost

One new dependency, ajv, which adds 5 packages (2.8 MB installed, measured in issue 12). About one short coding run.
