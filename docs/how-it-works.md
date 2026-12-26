# How it works

## How it decides

An optional is reported only when all of this holds:

1. Production code supplies it in at least one place. Tests do not count, and neither does code that only changes an object it got, as in `{ ...box, height: 2 }`.
2. No place leaves it out or passes something that can be `undefined`. Here, tests do count, also tests that no tsconfig covers. So do stories, and code samples in Markdown and in comments. Every project is read in strict mode, so `list[0]` can be `undefined` even if your own settings say otherwise.
3. No caller can be hidden. See below.
4. TypeScript accepts all reported optionals as required, tried in memory.

The type of a value is not enough, because a type can say that a value is there when it is not. So unoptional follows each value back through your own functions, callbacks and classes, to see where it comes from. Removing a `?` never changes what your code does, but removing a default can. So a default also stays when only a test needs it, because the test passes an incomplete stand-in.

### `| null` and `| undefined`

These are checked in the same way on parameters, props and fields, each on its own. So one value can be reported twice: `id?: string | null` once for the `?` and once for the `| null`. For `null`, only a value that can be `null` counts against it. Leaving the value out does not, because that gives `undefined`. A `| undefined` next to a `?` or a default is not reported, because it adds nothing there.

### Optionals that only tests need

Tests count as callers, so an optional that only a test leaves out is not reported. `--tests` shows those as warnings, with the places in the tests that need them:

```
src/price.ts
  1:38  warning  `currency` of `formatPrice`: remove the `?`, only tests leave it out, as in src/price.test.ts:4:1  parameter
```

A warning means that production code is kept loose for its tests. The production code is held to the same rules as for any other finding. TypeScript then tries the change on that code alone, because the tests are what has to change. Warnings never fail the check, and `--fix` and `--suppress` leave them alone. Pass the value in those tests, and it becomes a normal finding that `--fix` can fix.

## What it does not report

Silence is not proof that an optional is needed. When unoptional cannot see every caller, it says nothing:

- **Unchecked data:** a type that is filled by `JSON.parse`, `any`, `as`, a type guard, a library's generic, also when it only reaches your callback, or code under `@ts-ignore`, and every type inside it. One untyped part is enough, such as a function in an object that returns `any`. The same goes for a value that is read from such an object: after `open(JSON.parse(text))` or `open(row as Shop)`, nothing that `open` passes on from it counts as passed. The types of a TanStack query or mutation do count, because its own function is checked against them.
- **Items that nobody checked:** a list, `Set`, `Map` or promise that is filled from such data, also with `push`, a loop, a ref or a state, and also in part. After `const ids: string[] = [row.id]`, where `row` is `any`, no item counts as passed. The same goes for an array that is made with only a length, and for a lookup or a `switch` by a name that was never checked.
- **Results that nobody checked:** what a callback, a prop, or a method of an interface or an abstract class gives back, when one of the functions behind it returns such data.
- **Values that may be missing after all:** a value that is read with `?.` or `!` where its type says that is not needed, that is looked up by name in a record, that comes from `process.env` or `import.meta.env`, that a form of React Hook Form holds, or that has a spare without it, as in `box ?? { width: 1 }`. The code then knows something that the type does not say. So does a value that is only said to be there, such as a field with `name!: string` or a ref that starts as `null!`, and a parameter that a decorator fills in.
- **Functions that promise too much:** `Object.entries` and `Object.values` of an object with optional fields, `JSON.stringify` of something that may be `undefined`, and `{ ...defaults, ...options }`, where an `undefined` in `options` wins. A `| null` also stays when the value comes from a field that a library may leave out, because many libraries put `null` there.
- **Hidden callers:** functions passed around as a value (`items.map(format)`), decorated classes, pages rendered by a router, and modules loaded as a whole through `import()`, `import.meta.glob` or `import * as`. This also counts for each function that only hands the value on: when plain JavaScript, Svelte, Astro, a story or untyped code calls it, or nobody does, nothing that it hands on counts as passed.
- **Changes that the type does not show:** a field set through a name that is only known at run time, as in `{ ...form, [name]: value }`, or changed by a function that asks for a looser type.
- **Other people's code:** exports of a package without `"private": true`, or with it but also with `files` or `publishConfig`, every type that those exports take in, and names used in other files that no tsconfig covers. An extension for VS Code counts as private, because nobody imports it.
- **Public methods and functions inside objects:** an interface or a base class can call them.
- **Overloads and function types.**

### Known limits

- `import(name)` with only a variable is not followed. ``import(`./pages/${name}.ts`)`` is.
- Values that contradict their type can fool it, for example from a wrong `.d.ts` file. It follows a value of type `any`, but not when you put it in a field of an object that you write yourself, and then give that object to something that asks for another type with the same field. It also loses untyped data that goes through three types in a row.
- It is silent about more than it has to be. [The gaps](gaps/README.md) say what it misses, and why.
- A `null` or `undefined` is only found where it is written. It is not found behind the name of a type, as in `type Id = string | null`, or in a property of a class.
- A published HTTP route is only as safe as its schema. `--schemas` cannot see clients outside the repository, so treat those findings as questions.

## What `--fix` leaves to you

- **Defaults without a clear type.** `size = 2` becomes `size: number`, but `sizes = [1]` needs a type from you.
- **Schemas.** Clients outside your repository may leave the value out, and only you can know.
- **A type with a comment in the part that has to go**, as in `string /* the id */ | null`, so that the comment is not lost.
- **Safety checks.** `currency ?? 'EUR'` still works after the fix, but the `'EUR'` is never used. [Oxlint finds these](../README.md#use-with-oxlint).

If a file changes during the check, it stops before writing.

`--fix` repeats until nothing is left that it can fix, because one fix can reveal another.

## Only what is new

`--new` checks your code twice: as it is now, and as it was where your branch left the main branch. It reports what only the first check finds. So:

- A change in one file that makes an optional in another file unnecessary is reported, such as deleting the only caller that left it out.
- An old finding stays out, also when you edit, move or rename its file. After you rename its function, or move it to another file, it counts as new.
- What you did not commit yet counts too, including files that Git does not know yet.

The main branch is `main` or `master` of `origin`, or the branch that `origin` calls its default. In a pull request on GitHub Actions, it is the branch that the pull request goes to. Without an `origin`, it is your own `main` or `master`. To compare with something else, name it: `--new=develop` or `--new=HEAD~1`.

It reads the old code from Git and never touches your files. What Git does not keep, such as `node_modules`, is the same in both checks.

When it cannot compare, it says why and exits with 2. That happens outside Git, without a main branch, and in a clone without the whole history.

It works together with the other options, also with `--fix`, which then fixes only what is new. Only `--suppress` does not, because that accepts everything.

## Accepted findings

`--suppress` writes `unoptional-suppressions.json`. It counts names per file, without line numbers, so it does not change when code moves within a file. After you rename a file, run `--suppress` again.

`--fix` leaves accepted findings as they are, so fixing one new finding never turns into a large change. To work through them, run `npx unoptional --fix --suppress`: it fixes all it can and accepts the rest.

## Choosing what to check

Without arguments it reads every `tsconfig.json` in the folder. You can name one instead: `npx unoptional tsconfig.app.json`. The rest of a monorepo then counts as unknown code, so run it from the root when packages use each other.

Name files or folders to report and fix only those: `npx unoptional src/billing`. It still reads the whole project, so this is not faster, and callers elsewhere still count. A file that no `tsconfig.json` covers is an error, because it was not checked. `--suppress` always accepts everything, so it takes no files or folders.

For Vue, `@chatium/vue-ts-mapper-rs` works as well as `@vue/content-mapper`. A mapper is code from your dependencies that your `tsconfig.json` names, and it runs like a plugin of ESLint or Vite does. So only check a project whose dependencies you trust.

## JSON

`--json` prints one object:

```json
{
	"summary": { "files": 8, "fixable": 1, "manual": 0, "warnings": 0, "fixed": 0, "suppressed": 0, "old": 0 },
	"findings": [
		{
			"kind": "parameter",
			"name": "currency",
			"owner": "formatPrice",
			"file": "src/price.ts",
			"line": 1,
			"column": 38,
			"callers": 2,
			"passedAt": ["src/cart.ts:12:3", "src/invoice.ts:40:9"],
			"neverPassed": "",
			"neededAt": [],
			"advice": "remove the `?`",
			"status": "fixable"
		}
	]
}
```

- `kind` is `parameter`, `prop`, `field` or `schema`.
- `owner` is the function, class, type or component that it belongs to. It is empty when that has no name.
- `callers` counts all places that pass the value, and `passedAt` lists the first ten.
- `neverPassed` is `null` or `undefined` when that is what nobody passes. It is empty when the finding is about a `?` or a default.
- `neededAt` lists the first ten places in tests that need the optional. Only a warning has them.
- `status` is `fixable`, `manual` for what you have to change by hand, `fixed` after `--fix`, or `warning` for what [only tests need](#optionals-that-only-tests-need). Accepted findings are only counted, as `suppressed`, and what `--new` leaves out as `old`.

## Exit codes

| Code | Meaning                                           |
| ---- | ------------------------------------------------- |
| 0    | Nothing new to change, or only warnings           |
| 1    | Something to change                               |
| 2    | The check could not run, and the message says why |

## Speed

A small app takes less than a second. A large monorepo takes longer the first time, because every project is type-checked twice: before and after the change. After that, it only looks at [what changed](#the-cache).

On an Apple M5 Pro with 18 cores, on open-source codebases:

| Codebase | First run | After an edit | Nothing changed | Memory |
| -------- | --------- | ------------- | --------------- | ------ |
| Cal.com  | 1.04 s    | 0.87 s        | 0.11 s          | 2.6 GB |
| Sentry   | 2.60 s    | 1.05 s        | 0.14 s          | 5.1 GB |
| Supabase | 2.63 s    | 0.95 s        | 0.15 s          | 5.1 GB |
| Twenty   | 3.08 s    | 1.85 s        | 0.17 s          | 5.6 GB |
| n8n      | 3.32 s    | 1.87 s        | 0.19 s          | 9.4 GB |
| VS Code  | 4.42 s    | 1.66 s        | 0.13 s          | 8.4 GB |

The time after an edit is the median of five edits in different files. An edit to a file that most others use takes as long as a first run.

- The checker is written in Rust around [tsrs](https://github.com/oxc-project/tsrs), a Rust version of TypeScript that gives the same answers.
- All projects stay open in memory during the check, and files that they share are read once. A change is tried by updating them in memory, as an editor does.
- It plans with half of the memory that is free, and never with more than 12 GB. With less memory it uses fewer type checkers at the same time, which takes longer but gives the same findings. This is a plan and not a hard limit: your code itself always has to fit in memory.

### The cache

A run keeps what it found in `node_modules/.cache/unoptional`, so the next one has less to do. It gives the same findings as a run without the cache.

- **Nothing changed:** you get the last answer. To know that nothing changed, it compares every file that the last run read, also those of dependencies and every `tsconfig.json`, and every place where it looked for a file and found none. It compares their sizes and times first, and their content when those differ or are too recent to trust.
- **Something changed:** it looks again only at files that can see the change. Those are the changed file, and each file that leads to it through the names that it uses, also through other files. It follows a name into a function only when what the function does can show in its type. A change to a dependency, to the options of a project, or to a file that adds global types can touch everything, so then it looks at everything.

`--no-cache` checks everything again, and does not read or write the cache. Another version of unoptional never uses the cache of this one. Without a `node_modules` folder there is no cache. You can delete the folder at any time.

On Windows, it does not see an edit that keeps both the size and the time of a file. Editors and Git never do that.

## From code

```ts
import { findUnnecessaryOptionals } from 'unoptional'

const findings = await findUnnecessaryOptionals({ root: process.cwd() })
```
