# unoptional

A command that finds optional TypeScript values that every caller supplies.

- `npm run verify` checks everything in about 20 seconds. Run it before you say you are done.
- `npm test -- test/fields.test.ts -t 'name'` runs one test.
- `npm run why -- <name> <folder>` tells why an optional is reported or not.
- `npm run build:native` builds the checker in `native/`, which the command and the tests use from then on. `npm run lint:native` checks its code.

The rules exist twice: in `src` and in `native/src`. Change both, and run the tests with `native/bin` and without it. The findings must be equal.

A wrong report is the worst bug. When in doubt, stay silent, and prove it with an `expectSilencedBy` test. A test goes through the command, never through a module inside `src`.

A folder in `src` is one module, and its `index.ts` is the only way in. See [the map](CONTRIBUTING.md#how-the-code-is-organised).

Lint messages tell you how to fix the code. Never turn a rule off to get past one.

Commits follow Conventional Commits. The reason for a change goes there, because the code has no comments.

Merging the release pull request puts a version on npm, which cannot be undone. Do that only when a person asks for that release. Never change the version or `CHANGELOG.md` by hand, and never run `npm publish`.
