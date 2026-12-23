# Contributing

```sh
npm install
npm run verify              # types, lint, the tool on itself, and all tests, at the same time
npm run test:open-source    # two real apps from GitHub, cloned on the first run
npm run why -- size ../app  # why is `size` in that folder reported, or not?
```

The tests run in Bun, which `npm install` brings along. They start the real command in Node, because TypeScript's API does not run in Bun.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org), such as `fix: follow callers through default exports`. `npm install` sets up a git hook that checks each message, and CI checks them again.

## A wrong report is the worst bug

A missed optional costs nothing. A wrong one costs trust. When in doubt, the code stays silent, and every reason to stay silent has a test.

Tests go through the command only, so the inside can change freely. There are three kinds:

- **Small cases** (`test/*.test.ts`). `expectMarked` takes files in which a line that must be reported ends in `// ← name`. Nothing else may be reported. `expectSilencedBy` proves that a twist hides a finding: the example must be reported without the twist, and must be silent with it. A test can then never pass because the example did not work at all.
- **Example codebases** (`test/codebases`). Complete small apps. Every optional in them is either marked as a finding or says why it stays, as `// kept: reason`. A line with neither fails. Add a folder to add an app.
- **Real apps** (`test/open-source/apps.ts`). Pinned commits, with every finding checked by hand.

Found a wrong report? Add the smallest `expectSilencedBy` case that shows it, then fix it.

## How the code is organised

A folder in `src` is one module. Its `index.ts` is the only file that others may import, and lint checks that.

| Module            | What it hides                                                                 |
| ----------------- | ----------------------------------------------------------------------------- |
| `index.ts`        | The whole pipeline behind one function                                        |
| `command/`        | Arguments, exit codes, and the text for people and agents                     |
| `workspace.ts`    | Git, tsconfig files, packages, and what counts as a test                      |
| `compiler/`       | The TypeScript API: batching, caching, strict settings, edits in memory       |
| `evidence/`       | Who calls, who supplies, which types can be trusted, and the decision from it |
| `crew/`           | Workers, how work is shared, and finding what TypeScript rejects              |
| `fix.ts`          | Writing the changes, or nothing at all if a file is not as it was             |
| `suppressions.ts` | The file with accepted findings, and which findings it covers                 |

Two rules keep this simple:

- Only `compiler/` asks TypeScript questions. The rest reads syntax and facts.
- The ledger in `evidence/ledger.ts` holds plain data, keyed by the place of a declaration. That is why evidence from several projects and workers can be merged.

## Code style

Lint enforces it, and each message says what to do instead:

- No comments, no `undefined`, no optional values, no casts, no `any`, no `!`.
- Files stay under 200 lines and functions under 60.

Only the options in `src/index.ts` may be optional, because they are for people who call the package. The markers in `test/codebases` look like comments, but the tests read them.

## Releasing

1. Run `npm version minor` (or `patch`), then `git push --follow-tags`.
2. Publish a release on GitHub for the new tag.

The [publish workflow](.github/workflows/publish.yml) runs all checks and puts that version on npm. It stores no token: npm trusts the workflow itself.

The very first version is different, because npm can only trust a workflow for a package that exists. Do this once, from your own machine:

```sh
npm login
npm publish
npm trust github unoptional --file publish.yml --repo niels-bosman/unoptional --allow-publish
```
