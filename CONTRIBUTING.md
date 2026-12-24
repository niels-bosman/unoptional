# Contributing

Install [Rust](https://rustup.rs), because the checker is written in it. Then:

```sh
npm install
npm run build:checker        # puts the checker in checker/bin, about two minutes
npm run verify              # types, lint, the tool on itself, and all tests, at the same time
npm run lint:checker         # rustfmt, Clippy, and the same house rules
npm run test:open-source    # two real apps from GitHub, cloned on the first run
```

Build the checker again after each change in `checker/`. `PROFILE=fast npm run build:checker` does that in seconds. The tests run in Bun, which `npm install` brings along.

CI tests a pull request on Linux, and `main` on macOS and Windows as well.

## Speed

A pull request that changes `src` or `checker` gets a comment that compares its speed with the branch it merges into. Both versions run on the same machine: once on one app, and once on a monorepo with 10 copies of it. The comment never blocks a merge.

To see what a change does for large codebases, compare it with another checkout:

```sh
git worktree add ../before main
(cd ../before && npm install && npm run build:checker)
npm run benchmark -- --against ../before            # all of them
npm run benchmark -- excalidraw --against ../before # only one
```

It runs both versions three times on eight open-source codebases, from Excalidraw to VS Code, and shows the median time and whether the findings are equal. `scripts/codebases.ts` pins their commits. The first run clones them into `test/open-source/.cache`, which Git ignores. Together they take about 25 GB. Their install scripts do not run. Only n8n runs code of its dependencies: its check needs the Vue content mapper.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org), such as `fix: follow callers through default exports`. `npm install` sets up a git hook that checks each message, and CI checks them again.

## A wrong report is the worst bug

A missed optional costs nothing. A wrong one costs trust. When in doubt, the code stays silent, and every reason to stay silent has a test.

Tests go through the command only, so the inside can change freely. There are four kinds:

- **Small cases** (`test/*.test.ts`). `expectMarked` takes files in which a line that must be reported ends in `// ← name`. Nothing else may be reported. `expectSilencedBy` proves that a twist hides a finding: the example must be reported without the twist, and must be silent with it. A test can then never pass because the example did not work at all.
- **Known gaps** (`test/gaps.test.ts`). What the checker still misses or gets wrong. Bun tells you when one of them starts to work, and then it moves to a normal test.
- **Example codebases** (`test/codebases`). Complete small apps. Every optional in them is either marked as a finding or says why it stays, as `// kept: reason`. A line with neither fails. Add a folder to add an app.
- **Real apps** (`test/open-source/apps.ts`). Pinned commits, with every finding checked by hand.

Found a wrong report? Add the smallest `expectSilencedBy` case that shows it, then fix it.

## How the code is organised

`src/` is the command, in TypeScript. It has no rules of its own:

| Module            | What it hides                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `index.ts`        | The function for people who call the package                                             |
| `command/`        | Arguments, exit codes, and the text for people and agents                                |
| `checker.ts`      | Finding, starting and stopping the checker, how much memory it gets, and what goes wrong |
| `suppressions.ts` | The file with accepted findings                                                          |

`checker/src/` is the checker, in Rust:

| Module        | What it hides                                                                  |
| ------------- | ------------------------------------------------------------------------------ |
| `protocol.rs` | Settings as JSON from standard input, and the answer as one line of JSON       |
| `workspace/`  | Git, tsconfig files, packages, paths, and what counts as a test                |
| `loading/`    | Opening all projects at once, and reading a file that they share only once     |
| `threads/`    | How work is shared. A thread without work takes over half of the busiest one's |
| `evidence/`   | Who calls, who supplies, which types can be trusted, and the decision from it  |
| `confirm/`    | Trying the changes in memory, and finding what TypeScript rejects              |
| `fix.rs`      | Writing the changes, or nothing at all if a file is not as it was              |

A run has three steps:

1. **Survey.** Read every file once and list what is optional, who can receive it, and which files depend on which.
2. **Investigate.** Four stages, from cheap to expensive: `link` follows the names of types, `screen` finds who calls and who supplies, `trust` looks for values that TypeScript did not check, and `doubt` follows what is left back to where each value was made. Each stage only looks at what the one before it left, and at the files that can reach it.
3. **Confirm.** Make the findings required in memory, and let TypeScript check the files that a change can reach. What TypeScript reports can depend on the files it saw before, so an error is only a reason to look closer. A new type checker that sees nothing but that file decides, with the change and without it.

A change to a parameter reaches every call and stops there, unless the result of the function can depend on it. A change to a private member stays inside its class, unless something reads it by name from outside. `test/reach.test.ts` and `test/reach-functions.test.ts` hold a case for every way in which a type can still reach another file.

The findings may never depend on how the work was divided.

## Code style

Lint enforces it, and each message says what to do instead:

- No comments, no `undefined`, no optional values, no casts, no `any`, no `!`.
- Files stay under 200 lines and functions under 60. That goes for Rust as well.

Only the options in `src/index.ts` may be optional, because they are for people who call the package. The markers in `test/codebases` look like comments, but the tests read them.

## Releasing

Merge the pull request named `chore(main): release …`. That is all.

[release-please](https://github.com/googleapis/release-please) keeps that pull request up to date after every push to `main`. The commit messages decide the version and fill `CHANGELOG.md`: `fix` and `perf` raise the last number, `feat` and breaking changes the middle one. After 1.0.0, a breaking change raises the first.

After the merge, the [release workflow](.github/workflows/publish.yml) builds the checker for macOS, Linux and Windows, tests it on each, runs all checks, and puts the version on npm. Each system gets its own version of the package, such as `0.3.0-linux-x64`, that holds only its checker. `unoptional` itself names them as optional dependencies, so npm downloads only the one that fits. It is published last, when npm shows the others. The workflow stores no token, because npm trusts the workflow by its file name, so do not rename it. If a check fails, nothing is published: run the failed job again, or fix the problem and release the next version. If publishing itself fails halfway, run that job again. It skips what is already on npm.
