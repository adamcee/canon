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

- **Check that a target is current.** `canon status` reports any target that is out of date, was edited
  by hand, is missing or is no longer built.
- **Trace a line to its source.** Look up the line number in the lock to see which source it came from.

`canon` never changes your text, apart from line endings: it copies source lines and never reformats
them. A file that uses none of `canon`'s syntax comes out byte for byte the same, once its line endings are
the ones `canon` writes, so you can run `canon` on a folder of agent files you already have. That syntax is
includes, `canon-` header keys and comments, and a first line of `---`, which opens a
[header](#headers).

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
| `lineEnding` | Optional. The line ending of every target: `lf`, the default, or `crlf`. |

`canon` reads UTF-8 files only. A source or `canon.yaml` in another encoding fails the check; convert it
to UTF-8. A byte-order mark at the start of a file is allowed. The file's own target keeps it, and a file
that includes it does not copy it.

**Line endings.** `canon` writes every target with the line ending `lineEnding` names. A source with CRLF
or CR line endings is converted, so a target never mixes them. The lock always has LF line endings.

**Symbolic links.** A link in a `sources` folder or in `schemas` is followed while it stays inside the
project. A link to a file or folder outside the project, a link back to a folder that holds it, and a link
to nothing each fail the check. The check then stops, because the files that use them would report
problems that are not real.

- **A link to a folder inside a `sources` folder is not followed.** `canon` reads that folder under its
  own path, so each file in it keeps the id its path gives it. A file reached only through such a link is
  built under its own path: a `targets` pattern matches that path, not a path through the link.
- **A link to a file is a source of its own,** under the link's path. A target can be a link to a shared
  file. When the file has a `canon-id`, the link and the file both have that id, and the check fails.

**Folders and files only.** `canon.yaml` must be a file, each `sources` entry and `schemas` must be a
folder, and `canon` reads only regular files. A file where a folder belongs, and a socket, named pipe or
device named like a source or a schema, each fail the check.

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

A file whose first line is `---` has a header, which runs to the next `---` line and must be YAML
`key: value` lines. So a file that opens with a `---` rule, a line of text and another `---` fails the
check; to open a file with a horizontal rule, write `***` instead.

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

#### Sections

A type can also name the `##` sections its files must have. List their heading texts under
`x-canon-sections` at the top of the type's schema:

```json
{
  "type": "object",
  "x-canon-sections": ["Prompt", "Answer"]
}
```

`canon check` then checks the text of every file of that type:

- **One title:** the file has exactly one `#` heading, and it comes before every other heading.
- **Each listed section once:** each listed heading appears as a `##` heading exactly once.
- **No empty section:** each listed section has text under it before the next `##` or `#` heading. Text
  under a `###` heading inside it counts.

Order is not checked, and `##` headings the type does not list are allowed. A heading inside a code block,
a list item or a block quote is not a heading. A section that holds only an HTML comment is empty; one that
holds an include is not. A type with no `x-canon-sections` checks only the header.

A type does not take sections from a schema it `$ref`s; each type lists its own. So `x-canon-sections`
anywhere but the top of a type's schema fails the check. So does a type with no list whose top-level
`$ref`, or one in `allOf` and the like, names a schema that has one. A `$ref` for a single key is fine.

## Commands

| Command | What it does |
|---|---|
| `canon check [folder]` | Lists every mistake with its file, line and fix. It writes nothing. |
| `canon tangle [folder]` | Runs the check, then writes the targets and the lock. It stops and writes nothing when a target was edited by hand. It deletes nothing: when an old target is no longer built, it tells you to delete it. |
| `canon status [folder]` | Reports the state of each target and of the lock. It writes nothing. |

`canon --help` prints the usage. An error looks like this:

```
agents/reviewer.md:5: no file has the id "ground-rule"; did you mean "ground-rules"?
```

Each command exits with one of these statuses:

| Status | Meaning |
|---|---|
| 0 | No problems. For `status`, every target and the lock are current too. |
| 1 | A problem in your files, or for `status`, a target or the lock that is not current. |
| 2 | A mistake on the command line, such as an unknown option, or a bug in `canon`. A bug prints a line that asks you to report it, then the details for that report. |

## Status

`canon status` builds every target in memory and compares each with the file in the output folder:

| State | Meaning |
|---|---|
| `current` | The file is the same as the build. |
| `stale` | The file is as the last `tangle` wrote it, but its sources have changed since. Run `canon tangle`. |
| `edited` | The file changed since the last `tangle`. Move your change into its source, or delete the file if it holds nothing to keep. |
| `missing` | There is no file. |
| `no longer built` | The lock lists the target, but no source builds it now. |

The lock is `out of date` when its data differs from the lock the build would write, and `missing` when
there is none. For each `edited` target, `status` also prints what to do, as `tangle` does:

```
dist/a.md: edited since the last tangle; move your change into its source, or delete this file if it holds nothing to keep, then run canon tangle
```

`status` exits with 0 only when every target is current and the lock is up to date.

## The lock

The lock is `canon.lock.json`, in the output folder. For each target, it lists every source and the
ranges of target lines that source filled:

```json
{"id":"ground-rules","path":"shared/ground-rules.md","hash":"…","lines":[[5,11]]}
```

- **Its first key says it is generated:** `"_readme": "Generated by canon tangle. Do not edit."`. JSON
  has no comments, so a key carries the note.
- **`"canon": 1` is the format version.** A lock written by a newer `canon` fails with a message to
  upgrade.
- **Only its data counts.** `status` compares targets, hashes and sources as values, so a lock with
  other spacing, another key order or keys `canon` does not know is still up to date. `tangle` writes it
  back in its own layout, and tangling the same sources twice gives the same lock, byte for byte.
- **A lock that is not valid JSON, or not the shape `canon` writes,** stops `status` and `tangle` with
  the line and the fix: delete it and run `canon tangle`.

Mark the lock as generated, so GitHub collapses it in pull request diffs, by adding this line to
`.gitattributes`:

```
canon.lock.json linguist-generated=true
```

List the whole output folder, lock included, in your formatter's ignore file; see
[Formatters and linters](#formatters-and-linters).

## How tangle writes

`canon tangle` builds every target and the lock in memory first. It then stops, writing nothing, if a
target was edited by hand. Otherwise it writes each file beside its target as `<name>.canon-tmp`, and
only when all are written does it rename them over the targets, the lock last. If a temporary file
cannot be written, it deletes the ones it wrote, and no target and no lock has changed. If a rename fails
partway, `canon status` shows each target's state, and the next `tangle` finishes the build.

Two runs of `tangle` on one project take turns. A run holds the **run lock**, `.canon-lock` in the
output folder, while it writes. The file names the process, its host and its start time:

- **While another `tangle` on this computer holds it,** `tangle` waits, for up to 30 seconds. Set
  `CANON_LOCK_WAIT` to wait a different number of seconds.
- **When the process that took it has ended,** `tangle` stops and says the lock is stale. `canon` never
  deletes a run lock itself, as another run may have just taken it. Delete it, and run again.
- **When it comes from another computer, or cannot be read,** `tangle` stops and says what it can of who
  made it. If no `tangle` is running there, delete it and run again.

The next `tangle` that holds the run lock deletes any `*.canon-tmp` files a stopped run left behind.
`canon check` and `canon status` never take the run lock. They report one that is in the way, and any
`*.canon-tmp` files.

## Formatters and linters

Format and lint your sources only. A target is a copy of text from its sources, so formatted sources give
formatted targets. List the output folder in your formatter's and linter's ignore files, such as
`.prettierignore`. A formatter that changes a target makes it `edited`, and `canon tangle` then stops until
you move the change into its source or delete the target.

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

The code is six files in [`src`](src): `source.ts` reads one file, `expand.ts` replaces includes,
`types.ts` checks headers and sections against their types, `tangle.ts` builds targets, `lock.ts` writes and reads the
lock and compares a build with the output folder, and `cli.ts` is the only part that touches the disk.

## Licence

`canon` is under the [MIT licence](LICENSE). The agent files in
[`examples/egm-reviewers`](examples/egm-reviewers) come from another project and stay under the Apache
License 2.0.
