# unoptional

A command that finds optional TypeScript values that every caller supplies.

- `npm run build:checker` builds the checker in `checker/`. Do this first, and again after each change there. `PROFILE=fast` makes that take seconds.
- `npm run verify` checks everything in under a minute, and `npm run lint:checker` checks the Rust code. Run both before you say you are done.
- `npm test -- test/fields.test.ts -t 'name'` runs one test.

The rules are in `checker/src`, in Rust. `src` is the command around it, in TypeScript.

A wrong report is the worst bug. When in doubt, stay silent, and prove it with a program in `test/programs` or an `expectSilencedBy` test. A test goes through the command, never through a module inside `src` or `checker/src`.

See [the map](CONTRIBUTING.md#how-the-code-is-organised).

Lint messages tell you how to fix the code. Never turn a rule off to get past one.

Commits follow Conventional Commits. The reason for a change goes there, because the code has no comments.

Merging the release pull request puts a version on npm, which cannot be undone. Do that only when a person asks for that release. Never change the version or `CHANGELOG.md` by hand, and never run `npm publish`.
