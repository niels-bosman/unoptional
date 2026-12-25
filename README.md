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

An optional that nobody leaves out **hides mistakes and adds safety checks that never run**. Making it required leads to simpler code, and TypeScript warns the next caller who forgets it.

```diff
- const formatPrice = (amount: number, currency?: string) => …
+ const formatPrice = (amount: number, currency: string) => …

  formatPrice(10, 'USD')
  formatPrice(25, 'GBP')
```

Coding agents often add a `?` to be safe, then copy the ones they find. unoptional stops that from spreading.

A linter looks at one file at a time, so it cannot find these. [Knip](https://knip.dev) finds code that nobody uses. unoptional finds optionals that everybody uses.

## Getting started

Run it in your TypeScript project. No configuration is required.

```sh
npx unoptional
```

```
src/price.ts
  1:38  error  `currency` of `formatPrice`: remove the `?`, both callers pass it  parameter

✖ 1 unnecessary optional in 1 file (1 fixable)
  Run with --fix to make it required.
```

Let it fix what it finds:

```sh
npx unoptional --fix
```

For a part of your project, name files or folders. It still looks for callers everywhere:

```sh
npx unoptional src/billing --fix
```

In a monorepo, run it from the root, so that it sees the callers in other packages.

It runs on macOS, Linux and Windows, and needs Node 22.18 or newer. Any TypeScript version in your project is fine.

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

Too many findings to start with? See [existing projects](#existing-projects).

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
- Ask before you add `// unoptional-ignore`.
```

## Features

- **Fixes for you.** `--fix` updates your files and leaves the unclear cases to you.
- **Few false alarms.** It stays silent when it cannot see every caller, and tests changes with TypeScript first.
- **React and Vue props**, functions, constructors, interfaces and type aliases.
- **Monorepos.** It follows calls between packages.
- **Fast.** It checks on all your cores, in Rust, with [tsrs](https://github.com/oxc-project/tsrs), the Rust version of the TypeScript compiler. VS Code takes 5 seconds, and next to nothing when [nothing changed](docs/how-it-works.md#the-cache).
- **Made for people and agents.** The report looks like that of ESLint and says where, what to change and why. [`--json`](docs/how-it-works.md#json) gives the same as data, with the places that pass each value.

## Existing projects

Too many findings to fix at once?

1. Fix what is safe to fix with `npx unoptional --fix`, one folder at a time if you like, or skip this step for now.
2. Accept the rest with `npx unoptional --suppress`, and commit the `unoptional-suppressions.json` that it writes.
3. Add it to [your checks](#make-it-part-of-your-checks). From now on, only new ones are reported.

To keep a single optional, put `// unoptional-ignore` on the line above it.

## Use with Oxlint

Once a value is required, checks like `currency ?? 'EUR'` are dead code. [Oxlint](https://oxc.rs/docs/guide/usage/linter/type-aware) finds those. Install it and add two rules to `.oxlintrc.json`:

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

Run `npx unoptional --fix` first, then `npx oxlint --fix-suggestions`.

## Vue

Without this, `.vue` files are not checked. Install `@vue/content-mapper` and add it to your `tsconfig.json`:

```json
{ "contentMappers": [{ "package": "@vue/content-mapper", "extensions": [".vue"] }] }
```

## Options

| Option       | What it does                                     |
| ------------ | ------------------------------------------------ |
| `--fix`      | Fix what is safe to fix                          |
| `--suppress` | Accept current findings and report only new ones |
| `--schemas`  | Also check TypeBox, Zod and Valibot schemas      |
| `--json`     | Print the result as JSON                         |
| `--no-cache` | Check everything again                           |
| `--version`  | Print the version                                |
| `--help`     | Print all options, with examples                 |

Want to know more? Read [how it works](docs/how-it-works.md), including what it does not report.

## Contributing

Found a false alarm? Please [open an issue](https://github.com/niels-bosman/unoptional/issues). See the [contributing guide](CONTRIBUTING.md) to work on the code.

## License

[MIT](LICENSE)
