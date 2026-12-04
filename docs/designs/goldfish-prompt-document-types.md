# Goldfish review: document types

You are a fresh reviewer with no history of this work. Review a design and its plan for one feature of canon, a small public TypeScript tool that builds Markdown target files from source files that include each other. Judge them from the documents and the code alone.

## Read, in this order

1. `README.md` and `AGENTS.md` at the root of the canon repository, to learn what canon does and its rules. Note "Keep it small. A new feature waits for a real file that needs it."
2. `docs/designs/document-types.md`, the design.
3. `docs/designs/document-types-plan.md`, the plan.
4. The code the plan changes: `src/source.ts` (`readHeader`), `src/tangle.ts` (`readConfig`, `tangle`), `src/cli.ts` (`load`).
5. Real headers the feature must check: the YAML headers at the top of `/Users/adamcee/ai/chameleon/chameleon-harness/skills/*/SKILL.md` and `/Users/adamcee/ai/chameleon/chameleon-harness/agents/*.md`. Read only.
6. Only at the end, issues 11 and 12 with their comments (`gh issue view 11 -R adamcee/canon --comments`, same for 12), to see what was asked and what a spike found.

The repository is at `/Users/adamcee/ai/chameleon/canon-worktrees/document-types`, branch `design/document-types`.

## Check

- **Problem and goals:** does the design solve the problem in the issue, and nothing more? Is anything built ahead of a real need?
- **Correctness:** will the JSON Schema approach work as written: `$ref` by relative path, `unevaluatedProperties`, ajv's 2020-12 class and strict mode, line numbers from the `yaml` package? You may run small scripts in `/private/tmp/claude-501/s/710826471884/scratchpad/goldfish-11/` (install packages there only) to test a claim.
- **The open questions:** for each, is the default right? Argue against it before agreeing.
- **Fit with the real headers:** can a skill and an agent schema describe the harness headers, including the nested `hooks` key? What would a user write?
- **Messages:** will each failure tell a user what to fix, on the right line?
- **Plan:** are the steps in a sensible order, test first, small enough for one pull request? Is anything missing from the tests or the verification?
- **Simplicity:** what could be cut or made simpler?

## Write

One file: `docs/designs/goldfish-report-document-types.md` in the repository above. Do not edit the design, the plan or any code, and do not commit or push.

The report holds:
- a verdict on its first line: **Ready**, **Ready with changes** or **Not ready**;
- numbered findings, each with what is wrong, why it matters and the change, must-fix apart from optional;
- your answer on each open question;
- anything you tested, with the result.

Write in plain language: short sentences, common words, the answer first. Then report back in under 150 words.
