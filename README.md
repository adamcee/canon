# canon

**Write each rule once. Build the Markdown files your agents load.**

Coding agents load Markdown files: skills, agent definitions, rules and prompts. When several of these
files need the same paragraph, it gets pasted into each one, and the copies drift apart. With `canon`, you
write the paragraph in one file and include it in the others.

## What it does

You write **source** files. A source can include all of another file, or one section of it:

```markdown
---
name: reviewer
---

<!-- canon-include: ground-rules -->

# Role

You review pull requests.
```

`canon tangle` replaces each include with the text it names, and writes the result to an output folder as
a **target** file. A target needs no other file.

`canon` also writes a **lock** file next to the targets. For each target, the lock records the sources it
was built from, a content hash of each source, and which target lines came from which source. Use it to:

- **Check that a target is current.** `canon status` reports any target that is out of date or was edited
  by hand.
- **Trace a line to its source.** Look up the line number in the lock to see which source it came from.

`canon` copies source lines and never reformats them. A file with no includes comes out byte for byte
the same, and you can run `canon` on a folder of agent files you already have.

## Try it

`canon` needs Node 24 or later. Run it from a clone:

```sh
git clone https://github.com/adamcee/canon.git
cd canon
npm install
npm run canon -- tangle examples/egm-reviewers
npm run canon -- status examples/egm-reviewers
```

[`examples/egm-reviewers`](examples/egm-reviewers) holds three agent files that share one section.
Run `npm link` in the clone to use the `canon` command from any folder.

## Set up a project

A project is a folder with a `canon.yaml` file:

```yaml
canon: 1
sources: [agents, shared]
targets: ["agents/*.md"]
out: dist
```

| Key | Meaning |
|---|---|
| `canon` | The version of this format. Use `1`. |
| `sources` | The folders that hold files you can include. |
| `targets` | Patterns that choose which sources to build. Each target keeps its path under `out`. |
| `out` | The output folder. `canon` writes only to this folder, and never through a symbolic link. |

`canon` reads UTF-8 files only. A source or `canon.yaml` in another encoding fails the check; convert it
to UTF-8.

## Includes

To include text, write an **include**: an HTML comment that names a file's id after `canon-include:`.

| You write | The target gets |
|---|---|
| `<!-- canon-include: id -->` | The body of the file with that id |
| `<!-- canon-include: id#Heading -->` | The section under that heading in that file |

- **An include is a comment on a line of its own, and Markdown must see it as its own block.** Inside
  HTML such as `<details>`, put a blank line above and below it. Any other `canon-include`, or a
  misspelling that starts with `canon-includ`, outside code fails the check: an include inside a
  sentence, a heading, a table or an HTML block, or one that runs over several lines. To keep
  `canon-include` as text in the body, put it in backticks. A header cannot hold `canon-include` at all.
- **An HTML comment whose first word starts with `canon-` belongs to canon.** One that starts with a word
  close to `canon-include:`, such as `canon-includ:` or `canon-import:`, fails the check. Other comments
  are left alone.
- **A file's id** is the `canon-id:` key in its header. A file with no `canon-id:` key uses its path, minus
  `.md`. An include by id still works after you move the file.
- **Includes can nest.** An indented include indents the text it brings in, such as an include inside a
  list item.
- **An include is an HTML comment** so that Markdown formatters leave it alone. A page that renders the
  source shows nothing in its place.

### Sections

A section is a heading and every line under it, up to the next heading of the same or a higher level, or
the end of the file. Its subsections come with it. In this file, `<!-- canon-include: style#Tone -->`
brings in the `## Tone` heading, its text and the `### Examples` subsection, and stops before `## Length`:

```markdown
---
canon-id: style
---
# Style

## Tone

Be plain.

### Examples

Say "use", not "utilize".

## Length

Be brief.
```

- **Write the heading text exactly as it is in the file,** markup included: ``## The `check` command`` is
  named ``<!-- canon-include: id#The `check` command -->``. A heading that holds `-->` cannot be named.
- **Both heading forms work:** `#` headings, and a line of text underlined with `===` or `---`. When the
  underlined text runs over two lines, name it with the lines joined by a space.
- **Only top-level headings count.** A heading inside a list item or a block quote neither starts nor ends
  a section.
- **The section comes in as written,** heading included. `canon` does not change its heading level.
- **A heading must be unique in its file to be included.** When two headings have the same text, an
  include that names them fails the check; rename one.
- **Renaming a heading breaks the includes that name it.** The check reports each one, with the headings
  that file does have.

## Headers

`canon` reads only the header keys that start with `canon-`: `canon-id` and `canon-type`. Every other
key, a plain `id:` included, is left to the tools that read your files, unless the file has a type. A
target keeps its source's header as written, `canon-` lines included. A header that is not valid YAML
fails the check.

### Types

A file can name its type in its header with `canon-type: skill`. Its type's schema is
`schemas/skill.json`, a [JSON Schema](https://json-schema.org) file in the `schemas` folder at the project
root. `canon check` checks the header of every typed file against its schema, and reports a missing key, a
misspelled key or a wrong value with the file, the line and the fix:

```
skills/review.md:5: the skill header has no key `modle`; did you mean `model`?
```

A file with no `canon-type` is not checked. Types share rules through a base schema. `schemas/base.json`
requires a `description`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": { "description": { "type": "string" } },
  "required": ["description"]
}
```

`schemas/skill.json` adds `name` and `model` to it:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "$ref": "base.json",
  "properties": {
    "name": { "type": "string" },
    "model": { "enum": ["opus", "sonnet", "haiku"] }
  },
  "required": ["name"],
  "unevaluatedProperties": false
}
```

- **`unevaluatedProperties: false` rejects any key that neither schema describes.** Without it, an unknown
  key passes. `additionalProperties: false` cannot see the keys described in `base.json`, so it rejects
  them; use `unevaluatedProperties`.
- **A schema checks the header's keys as YAML reads them, minus the `canon-` keys.** `canon` checks those
  itself, so no schema lists or requires them.
- **A type is a plain name,** with no `/` and no `.`. Every `.json` file in `schemas/` and its subfolders is
  checked, even one that no file uses.
- **A `$ref` names another file in `schemas/` by its path from the schema that holds it,** as in
  `base.json` or `shared/hooks.json#/$defs/hook`. A schema cannot refer to a URL, and cannot have its own
  `$id`.
- **Schemas use JSON Schema 2020-12.** Leave out `$schema`, or set it to that draft. A misspelled keyword
  fails the check. `format` is not supported.

[`examples/typed-skill`](examples/typed-skill) holds one skill file and these two schemas.

## Commands

| Command | What it does |
|---|---|
| `canon check [folder]` | Lists every mistake with its file, line and fix. It writes nothing. |
| `canon tangle [folder]` | Runs the check, then writes the targets and the lock. It deletes nothing: when an old target is no longer built, it tells you to delete it. |
| `canon status [folder]` | Reports each target as `current`, `stale`, `edited` or `missing`. |

Each command exits with status 1 when it finds a problem. An error looks like this:

```
agents/reviewer.md:5: no file has the id "ground-rule"; did you mean "ground-rules"?
```

## The lock

The lock is `canon.lock.json`, in the output folder. For each target, it lists every source and the
ranges of target lines that source filled:

```json
{"id":"ground-rules","path":"shared/ground-rules.md","hash":"…","lines":[[5,11]]}
```

Tangling the same sources twice gives the same lock, byte for byte.

## Planned

`canon` adds each of these when a real file needs it:

- **Named values:** define a fact once and refer to it by name in prose.
- **Variants:** keep or drop text for each tool, from one source.
- **Pinned includes:** include a file as it was at one hash.
- **Source ids in targets:** the id of each source, written into the target beside its text.

## Development

```sh
npm run check    # lint, types and tests
npm run format   # apply lint and format fixes
```

The code is five files in [`src`](src): `source.ts` reads one file, `expand.ts` replaces includes,
`types.ts` checks headers against their types, `tangle.ts` builds targets and the lock, and `cli.ts` is
the only part that touches the disk.
