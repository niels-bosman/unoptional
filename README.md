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

<pre align="center">npx <b>unoptional</b></pre>

Optionals that nobody leaves out lower the quality of your code. The next caller can forget the value and TypeScript says nothing, and every function that handles it carries a fallback that never runs.

Coding agents make it worse. They add a `?` to be safe, then find it in your code and repeat it. unoptional looks at every caller, finds the optionals that are never left out, and makes them required.

```diff
- type Options = { currency?: string }
+ type Options = { currency: string }

- const formatPrice = (amount: number, { currency }: Options, digits = 2) => …
+ const formatPrice = (amount: number, { currency }: Options, digits: number) => …

  formatPrice(10, { currency: 'USD' }, 0)
  formatPrice(25, { currency: 'GBP' }, 2)
```

## Features

- **Fixes what it finds.** `--fix` edits your files, and repeats until nothing is left that it can fix.
- **Checked by TypeScript.** Changes are first tried in memory. What would not compile is not reported.
- **Quiet when unsure.** If a caller could be hidden, it says nothing. [See what it skips](#what-it-does-not-report).
- **React and Vue props**, functions, constructors, private methods, interfaces and type aliases.
- **TypeBox, Zod and Valibot** schemas, with `--schemas`.
- **Monorepos.** It reads every `tsconfig.json` and follows calls between packages.
- **Works in an old codebase.** `--suppress` accepts what is there today, so [the number can only go down](#stop-the-growth).
- **Pairs with Oxlint**, which then finds the [safety checks that are no longer needed](#use-it-together-with-oxlint).
- **Clear output** for people and coding agents: the place, the change and the reason on one line.

## Usage

```sh
npm install --save-dev unoptional

npx unoptional          # report
npx unoptional --fix    # report and fix
```

```
src/price.ts:1:18  field `currency`: remove the `?`, both places pass it
src/price.ts:3:61  parameter `digits`: replace the default by `: number`, both callers pass it

Found 2 unnecessary optionals. Add --fix to make them required.
If one must stay optional, put `// unoptional-ignore` on the line above it.
A fallback for a required value, such as `?? 1`, is never used and can go.
```

It needs Node 22.18 or newer. Your project can use any version of TypeScript, because unoptional brings its own.

### Options

```
unoptional [tsconfig.json …] [options]
```

| Option              | What it does                                                            |
| ------------------- | ----------------------------------------------------------------------- |
| `--fix`             | Makes the findings required in your files, where that is safe           |
| `--suppress`        | Accepts all current findings, so that only new ones are reported        |
| `--schemas`         | Also checks optional properties of TypeBox, Zod and Valibot schemas     |
| `--runExternalCode` | Lets content mappers from your dependencies run, [needed for Vue](#vue) |
| `--compiler tsrs`   | Uses the Rust port of TypeScript, which is [faster](#speed)             |
| `--json`            | Prints the findings as JSON                                             |

| Exit code | Meaning                                           |
| --------- | ------------------------------------------------- |
| 0         | Nothing new to change                             |
| 1         | Something to change                               |
| 2         | The check could not run, and the message says why |

Without arguments it reads every `tsconfig.json` in the folder. If you name one, the rest of a monorepo counts as unknown code, so run it from the root when packages use each other.

### What `--fix` leaves to you

- **Defaults without a clear type.** `size = 2` becomes `size: number`, but `sizes = [1]` needs a type from you.
- **Schemas.** Clients outside your repository may leave the value out, and only you can know.
- **Safety checks.** `currency ?? 'EUR'` still works after the fix, but the `'EUR'` is never used. [Oxlint finds these](#use-it-together-with-oxlint).

If a file changes during the check, it stops before writing.

### Use it together with Oxlint

Once a value is required, the safety checks around it are dead code: `currency ?? 'EUR'`, `note?.text`, `if (!note) return`. unoptional makes the value required, and two [type-aware Oxlint rules](https://oxc.rs/docs/guide/usage/linter/type-aware) then find those checks. Run them as a pair:

```sh
npm install --save-dev oxlint oxlint-tsgolint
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

```sh
npx unoptional --fix
npx oxlint --fix-suggestions
```

Oxlint removes unused defaults and `?.` by itself. It reports `??` and `if` checks for you or your coding agent to remove. The order matters: while the `?` is there, Oxlint has to assume that the check is needed.

### Stop the growth

Too many findings to fix at once? Accept them for now, and commit the file that this writes:

```sh
npx unoptional --suppress          # writes unoptional-suppressions.json
npx unoptional                     # from now on, reports only new ones
npx unoptional --fix --suppress    # later: fixes all it can, accepts the rest
```

The file counts names per file, without line numbers, so it does not change when code moves within a file. After you rename a file, run `--suppress` again. `--fix` alone leaves accepted findings as they are, so fixing one new finding never turns into a large change.

### In CI

```yaml
- run: npx unoptional
```

It takes a few times as long as a type check, so a nightly job may suit a large repository better than every commit.

### Vue

TypeScript 7 reads `.vue` files through a content mapper. Add one to your `tsconfig.json` and pass `--runExternalCode`, because a mapper is code from your dependencies:

```json
{ "contentMappers": [{ "package": "@vue/content-mapper", "extensions": [".vue"] }] }
```

`@chatium/vue-ts-mapper-rs` works too.

### Speed

A small app takes about a second. A large monorepo is spread over several threads, and can take a minute or more. `--fix` checks again after each round of changes, so it takes at least twice as long.

`--compiler tsrs` gives the same findings in about a third less time in our measurements. Install `tsrs` in your project for that.

### From code

```ts
import { findUnnecessaryOptionals } from 'unoptional'

const findings = await findUnnecessaryOptionals({ root: process.cwd() })
```

TypeScript's API does not run in Bun, so use Node for this.

## How it decides

An optional is reported only when all of this holds:

1. Production code supplies it in at least one place. Tests do not count.
2. No place leaves it out or passes something that can be `undefined`. Here, tests do count. Every project is read in strict mode, so `list[0]` can be `undefined` even if your own settings say otherwise.
3. No caller can be hidden. See below.
4. TypeScript accepts all reported optionals as required, tried in memory. A default without a written type cannot be tried that way, and is judged by the first three.

## What it does not report

Silence is not proof that an optional is needed. When unoptional cannot see every caller, it says nothing:

- **Unchecked data:** a type that is filled by `JSON.parse`, `any`, `as`, a type guard, a library's generic, or code under `@ts-ignore`, and every type inside it.
- **Hidden callers:** functions passed around as a value (`items.map(format)`), decorated classes, pages rendered by a router, and modules loaded as a whole through `import()`, `import.meta.glob` or `import * as`.
- **Other people's code:** exports of a package without `"private": true`, and names used in files that no tsconfig covers.
- **Public methods and functions inside objects:** an interface or a base class can call them.
- **Overloads and function types.**

### Known limits

- `import(name)` with only a variable is not followed. ``import(`./pages/${name}.ts`)`` is.
- Values that contradict their type can fool it, for example from a wrong `.d.ts` file.
- A published HTTP route is only as safe as its schema. `--schemas` cannot see clients outside the repository, so treat those findings as questions.

## Contributing

Found a wrong report? That is the worst kind of bug here, so please [open an issue](https://github.com/niels-bosman/unoptional/issues). [CONTRIBUTING.md](CONTRIBUTING.md) explains the tests and the code.

## License

[MIT](LICENSE)
