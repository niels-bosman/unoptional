<p align="center">
  <img src=".github/assets/logo.svg" width="120" height="120" alt="">
</p>

<h1 align="center">unoptional</h1>

<p align="center">
  Find and fix optional TypeScript parameters, props and fields<br>that every caller already passes.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/unoptional"><img src="https://img.shields.io/npm/v/unoptional?color=3672e0" alt="npm version"></a>
  <a href="https://github.com/niels-bosman/unoptional/actions/workflows/ci.yml"><img src="https://github.com/niels-bosman/unoptional/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3672e0" alt="MIT license"></a>
</p>

An optional that nobody leaves out hides mistakes and adds safety checks that never run. Once it is required, the code gets simpler and TypeScript warns the next caller who forgets it.

```diff
- const formatPrice = (amount: number, currency?: string) => …
+ const formatPrice = (amount: number, currency: string) => …

  formatPrice(10, 'USD')
  formatPrice(25, 'GBP')
```

It does the same for a `| null` or `| undefined` that nobody passes:

```diff
- const greet = (name: string | null) => …
+ const greet = (name: string) => …

  greet('Ada')
```

Coding agents often add these to be safe, then copy the ones they find. unoptional stops that from spreading.

Most lint rules look at one file at a time, so they cannot see callers in other files. [Knip](https://knip.dev) finds code that nobody uses. [Fallow](https://fallow.tools/docs/rules/constant-parameter/) can find a parameter default that no call needs, if you turn on that rule and its type-aware analysis. unoptional also checks `?`, `| null`, props and fields, and can fix what it finds.

## Getting started

Run it in your TypeScript project. It needs no configuration.

```sh
npx unoptional
```

```
src/price.ts
  1:38  error  `currency` of `formatPrice`: remove the `?`, both callers pass it  src/cart.ts:12, src/invoice.ts:40  parameter

✖ 1 unnecessary optional in 1 file (1 fixable)
  Run with --fix to make it required, and remove the checks that this makes useless.
```

Let it fix what it finds:

```sh
npx unoptional --fix
```

A fallback or a check that only existed for the missing value goes too:

```diff
- const formatPrice = (amount: number, currency?: string) => `${amount} ${currency ?? 'EUR'}`
+ const formatPrice = (amount: number, currency: string) => `${amount} ${currency}`
```

It only removes a check when it is sure that it can never matter again. It [shows you the others](docs/how-it-works.md#checks-that-a-fix-makes-useless).

For a part of your project, name files or folders. It still looks for callers everywhere:

```sh
npx unoptional src/billing --fix
```

In a monorepo, run it from the root, so that it sees the callers in other packages.

It runs on macOS, Linux and Windows, and needs Node 22.18 or newer. Any TypeScript version in your project is fine.

## How often is it wrong?

We ran it on 12 open-source projects that it was not made for, and read 300 of its reports. 2 were wrong, both about a `| null` that a library makes. On 8 of those projects we also ran the tests before and after `--fix`. All 39,688 gave the same result. See [how we measured this](docs/accuracy.md).

Found a false alarm? [Tell us](https://github.com/niels-bosman/unoptional/issues/new?template=false-alarm.yml). A wrong report is the first thing we fix.

## Make it part of your checks

Install it in your project:

```sh
npm install --save-dev unoptional
```

Add the scripts to your `package.json`:

```json
{
	"scripts": {
		"unoptional": "unoptional",
		"unoptional:fix": "unoptional --fix"
	}
}
```

If you get too many findings to start with, see [existing projects](#existing-projects).

### CI

Run it after your dependencies are installed, because it reads their types. It exits with 1 when it finds something, which fails the check. In GitHub Actions, `setup-node` also turns the findings into annotations:

```yaml
- uses: actions/setup-node@v7
- run: npm ci
- run: npm run unoptional
```

### Before each commit

With [lint-staged](https://github.com/lint-staged/lint-staged), use a function in `lint-staged.config.mjs`:

```js
export default { '*.{ts,tsx}': () => 'npm run unoptional' }
```

Without the function, lint-staged names the changed files, and unoptional reports only on those. But a change in one file can make an optional in another file unnecessary.

### Coding agents

Add this to your `AGENTS.md` or `CLAUDE.md`:

```md
- After changing TypeScript, run `npm run unoptional` and fix what it reports.
- Only make a value optional when a caller really leaves it out.
- Ask before you add `// unoptional-ignore` or run it with `--suppress`.
```

## Features

- `--fix` updates your files, removes the checks that this makes useless, and leaves the unclear cases to you.
- To avoid false alarms, it stays silent when it cannot see every caller, and tests changes with TypeScript first.
- When only the types of a package say that a value is always there, it [asks you to check](docs/how-it-works.md#optionals-to-check) and never fixes it.
- It checks React and Vue props, functions, constructors, interfaces and type aliases.
- In a monorepo, it follows calls between packages.
- With `--tests`, it also warns about [optionals that only tests need](docs/how-it-works.md#optionals-that-only-tests-need).
- It is written in Rust around [tsrs](https://github.com/oxc-project/tsrs), the Rust version of the TypeScript compiler, and uses all your cores. Checking VS Code takes [less than 5 seconds on an Apple M5 Pro](docs/how-it-works.md#speed), and next to nothing when [nothing changed](docs/how-it-works.md#the-cache).
- The report is for people and agents. It looks like that of ESLint and says where, what to change and why, with the first places that pass the value. [`--json`](docs/how-it-works.md#json) gives the same as data.

## Existing projects

If there are too many findings to fix at once:

1. Fix what is safe to fix with `npx unoptional --fix`, one folder at a time if you like, or skip this step for now.
2. Accept the rest with `npx unoptional --suppress`, and commit the `unoptional-suppressions.json` that it writes.
3. Add it to [your checks](#make-it-part-of-your-checks). From now on, only new ones are reported.
4. Work through the accepted ones whenever you like, one folder at a time: `npx unoptional src/billing --fix --suppress` fixes what it can there, and accepts the rest again.

When you fix some by hand, run `npx unoptional --prune-suppressions`, so that they cannot come back unnoticed. That works only for the whole project. If you name a `tsconfig.json`, `--suppress` [only adds](docs/how-it-works.md#accepted-findings) to what was accepted before.

To keep a single optional, put `// unoptional-ignore` on the line above it.

## Use with Oxlint

You do not need this for the checks that `--fix` makes useless, because it removes those itself. But your code may have had other dead checks before. [Oxlint](https://oxc.rs/docs/guide/usage/linter/type-aware) finds those. Install it and add two rules to `.oxlintrc.json`:

```sh
npm install --save-dev oxlint tsrs
```

```json
{
	"options": { "typeAware": true },
	"rules": {
		"typescript/no-unnecessary-condition": "error",
		"typescript/no-useless-default-assignment": "error"
	}
}
```

Then run `npx oxlint --fix-suggestions`.

Review what Oxlint removes. Taking away a `?` changes nothing when your code runs, but deleting the check behind it does.

## Vue

unoptional skips `.vue` files until you install `@vue/content-mapper` and add it to your `tsconfig.json`:

```json
{ "contentMappers": [{ "package": "@vue/content-mapper", "extensions": [".vue"] }] }
```

## Options

| Option                 | What it does                                     |
| ---------------------- | ------------------------------------------------ |
| `--fix`                | Fix what is safe to fix                          |
| `--suppress`           | Accept current findings and report only new ones |
| `--prune-suppressions` | Stop accepting findings that are gone            |
| `--schemas`            | Also check TypeBox, Zod and Valibot schemas      |
| `--tests`              | Also warn about optionals that only tests need   |
| `--json`               | Print the result as JSON                         |
| `--no-cache`           | Check everything again                           |
| `--version`            | Print the version                                |
| `--help`               | Print all options, with examples                 |

Read [how it works](docs/how-it-works.md) for how it decides and what it does not report.

## Contributing

See the [contributing guide](CONTRIBUTING.md) to work on the code.

## License

[MIT](LICENSE)
