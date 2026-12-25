# Contributing

```sh
npm install
npm run verify              # types, lint, the tool on itself, and all tests, at the same time
npm run test:open-source    # two real apps from GitHub, cloned on the first run
npm run why -- size ../app  # why is `size` in that folder reported, or not?
```

The tests run in Bun, which `npm install` brings along. They start the real command in Node, because TypeScript's API does not run in Bun.

## Two checkers, one set of rules

The rules exist twice, and both must give the same findings:

- **In Rust** (`native/`). This is what people get on macOS and Linux, because it is several times faster.
- **In TypeScript** (`src/`). It runs on every other system, for `--compiler typescript`, and when the native checker stops unexpectedly.

A fresh clone has no native checker, so everything above works without Rust and tests the one in TypeScript. To work on the other one, install [Rust](https://rustup.rs):

```sh
npm run build:native   # puts the program in native/bin, about two minutes
npm run lint:native    # rustfmt, Clippy, and the same house rules
npm run verify         # now tests the native checker
```

The command uses the native checker as soon as `native/bin` has one for your system. Remove that folder to go back. When you change a rule, change it in both, and run the tests with and without it. CI does that too, on macOS and Linux.

## Speed

A pull request that changes `src` gets a comment that compares its speed with the branch it merges into. Both versions run on the same machine: once on one app, and once on a monorepo with 10 copies of it. The comment never blocks a merge.

To see what a change does for large codebases, compare it with another checkout:

```sh
git worktree add ../before main
(cd ../before && npm install && npm run build:native)
npm run benchmark -- --against ../before            # all of them
npm run benchmark -- excalidraw --against ../before # only one
```

It runs both versions three times on eight open-source codebases, from Excalidraw to VS Code, and shows the median time and whether the findings are equal. The timed runs pass `--no-cache`, so they measure a cold check; a `Warm` column measures the same codebase once the cache is filled, and a run that does not answer exactly like a cold one shows `DIFFERENT`. `scripts/codebases.ts` pins their commits. The first run clones them into `test/open-source/.cache`, which Git ignores. Together they take about 25 GB. Their install scripts do not run. Only n8n runs code of its dependencies: its check needs the Vue content mapper.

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
| `native.ts`       | Starting the native checker, and what to do when it is missing or stops       |
| `check.ts`        | One check with the checker in TypeScript                                      |
| `command/`        | Arguments, exit codes, and the text for people and agents                     |
| `workspace.ts`    | Git, tsconfig files, packages, and what counts as a test                      |
| `compiler/`       | The TypeScript API: types, batching, open projects, edits in memory           |
| `evidence/`       | Who calls, who supplies, which types can be trusted, and the decision from it |
| `crew/`           | Workers, how work is shared, and finding what TypeScript rejects              |
| `cache.ts`        | Reusing the last run when every watched file is unchanged                     |
| `cache-file.ts`   | The file under `node_modules/.cache`, its key, and reading it safely          |
| `fix.ts`          | Writing the changes, or nothing at all if a file is not as it was             |
| `suppressions.ts` | The file with accepted findings, and which findings it covers                 |

A run has three steps, and workers share each of them:

1. **Survey.** Read every file once and list what is optional, who can receive it, and which files depend on which.
2. **Investigate.** Three stages, from cheap to expensive: `link` follows the names of types, `screen` finds who calls and who supplies, and `trust` looks for values that TypeScript did not check. Each stage in `evidence/stages.ts` first drops every candidate that already has a reason to stay, so it only looks at what is left and at the files it can reach.
3. **Confirm.** Make the findings required in memory, and let TypeScript check the files that a change can reach.

A run whose workspace is unchanged skips all three steps. `cache.ts` hashes every source, `tsconfig.json`, manifest and lock file, and reuses the stored findings only when that whole set is unchanged and the key matches. The key covers the options and the stamps of the tool's own files, so a rebuilt checker never reuses older findings. Any change runs everything again, on purpose: running only the projects that loaded a changed file loses findings, because which project claims a file depends on which projects are open. The findings it hands back are the stored ones, so the output is the same bytes as a full run.

Opening a project costs the most. So `crew/share.ts` plans the work once: a worker keeps its files through every step, and only a project that is too large for one worker is split. Projects with equal settings and equal global types are opened as one (`compiler/programs.ts`), and questions to TypeScript go in batches. `test/reach.test.ts` holds a case for every way in which a type can reach another file. The findings may never depend on how the work was divided.

The native checker in `native/src` takes the same steps, and `evidence/` and `confirm/` make the same decisions. It differs in how it gets there:

- `loading/` opens all projects at once, in one process, and parses a file that several projects share only once.
- `threads/` gives each thread a type checker that keeps the files it knows. A thread without work takes over half of what the busiest one has left.
- `confirm/` tries a change by swapping the edited files in a program that is already open. What TypeScript reports can depend on the files it saw before, so an error only counts as new if the unchanged program does not give it for the same files in the same order.
- `protocol.rs` reads the settings as JSON from standard input and prints one line of JSON. The text for people is made in `src/command/`, for both checkers.

Two rules keep this simple:

- Only `compiler/` asks TypeScript questions, and lint checks that. The rest reads syntax and facts, and never sees a type: it asks `compiler/lookups.ts` a whole question about many places at once.
- The ledger in `evidence/ledger.ts` holds plain data, keyed by the place of a declaration. That is why evidence from several projects and workers can be merged.

## Code style

Lint enforces it, and each message says what to do instead:

- No comments, no `undefined`, no optional values, no casts, no `any`, no `!`.
- Files stay under 200 lines and functions under 60. That goes for Rust as well.

Only the options in `src/index.ts` may be optional, because they are for people who call the package. The markers in `test/codebases` look like comments, but the tests read them.

## Releasing

Merge the pull request named `chore(main): release …`. That is all.

[release-please](https://github.com/googleapis/release-please) keeps that pull request up to date after every push to `main`. The commit messages decide the version and fill `CHANGELOG.md`: `fix` and `perf` raise the last number, `feat` and breaking changes the middle one. After 1.0.0, a breaking change raises the first.

After the merge, the [release workflow](.github/workflows/publish.yml) builds the native checker for macOS and Linux, runs all checks, and puts the version on npm. It stores no token, because npm trusts the workflow by its file name, so do not rename it. If a check fails, nothing is published: run the failed job again, or fix the problem and release the next version.
