# How it works

## How it decides

An optional is reported only when all of this holds:

1. Production code supplies it in at least one place. Tests do not count, and neither does code that only changes an object it got, as in `{ ...box, height: 2 }`.
2. No place leaves it out or passes something that can be `undefined`. Here, tests do count, also tests in JavaScript and tests that no tsconfig covers. So do stories, and code samples in Markdown and in comments. Every project is read in strict mode, so `list[0]` can be `undefined` even if your own settings say otherwise.
3. No caller can be hidden. See below.
4. TypeScript accepts all reported optionals as required, tried in memory.

The type of a value is not enough, because a type can say that a value is there when it is not. So unoptional follows each value back through your own functions, callbacks and classes, to see where it comes from. Removing a `?` never changes what your code does, but removing a default can. So a default also stays when only a test needs it, because the test passes an incomplete stand-in. The same goes for [a check](#checks-that-a-fix-makes-useless).

### `| null` and `| undefined`

These are checked in the same way on parameters, props and fields, each on its own. So one value can be reported twice: `id?: string | null` once for the `?` and once for the `| null`. For `null`, only a value that can be `null` counts against it. Leaving the value out does not, because that gives `undefined`. A `| undefined` next to a `?` or a default is not reported, because it adds nothing there.

### Optionals to check

Some findings rest on a type that is not yours, such as a field in the `.d.ts` file of a package, a type in a generated file, or the answer of a TanStack query. Such a type can be wrong, because nobody checks the data against it. When your code also handles a missing value, somebody may know better than the type. So unoptional does not call that an error. It asks you to check:

```
src/render.ts
  162:24  warning  `hash` of `compileHash`: remove `| undefined`, if the types of `handlebars` are right  src/render.ts:195, 292  parameter
```

Your code handles a missing value when it has a default, or when it reads the value with `?.` or `??`, tests it with `if`, `!`, `&&`, `||`, `? :`, `switch`, `typeof`, `instanceof`, a loop or a type guard, or compares it with `null` or `undefined`. That also counts as a part of something longer, as in `if (ready && hash)`. A test of a value that is only `true` or `false` does not count, because leaving it out often just means `false`. unoptional looks only at the function or the fields of the finding itself, not at functions that they pass the value on to.

These warnings never fail the check, and `--fix` leaves them alone. To hide one, put `// unoptional-ignore` on the line above it. `--suppress` accepts them too.

What a function of a package returns is not in doubt, because its code made the value, as with `useCallback`. Neither is a type that you wrote yourself, or one that TypeScript brings along.

### Optionals that only tests need

Tests count as callers, so an optional that only a test leaves out is not reported. `--tests` shows those as warnings, with the places in the tests that need them:

```
src/price.ts
  1:38  warning  `currency` of `formatPrice`: remove the `?`, only tests leave it out, as in src/price.test.ts:4:1  parameter
```

A warning means that production code is kept loose for its tests. The production code is held to the same rules as for any other finding. TypeScript then tries the change on that code alone, because the tests are what has to change. These warnings never fail the check, and `--fix` and `--suppress` leave them alone. Pass the value in those tests, and it becomes a normal finding that `--fix` can fix.

## What it does not report

Silence is not proof that an optional is needed. When unoptional cannot see every caller, it says nothing:

- **Unchecked data:** a type that is filled by `JSON.parse`, `any`, `as`, a type guard, a library's generic, also when it only reaches your callback, or code under `@ts-ignore`, and every type inside it. One untyped part is enough, such as a function in an object that returns `any`. The same goes for a value that is read from such an object: after `open(JSON.parse(text))` or `open(row as Shop)`, nothing that `open` passes on from it counts as passed. The types of a TanStack query or mutation do count, because its own function is checked against them.
- **Items that nobody checked:** a list, `Set`, `Map` or promise that is filled from such data, also with `push`, a loop, a ref or a state, and also in part. After `const ids: string[] = [row.id]`, where `row` is `any`, no item counts as passed. The same goes for an array that is made with only a length, and for a lookup or a `switch` by a name that was never checked.
- **Results that nobody checked:** what a callback, a prop, or a method of an interface or an abstract class gives back, when one of the functions behind it returns such data.
- **Values that may be missing after all:** a value that is read with `?.` or `!` where its type says that is not needed, that is looked up by name in a record, that comes from `process.env` or `import.meta.env`, that a form of React Hook Form holds, or that has a spare without it, as in `box ?? { width: 1 }`. The code then knows something that the type does not say. So does a value that is only said to be there, such as a field with `name!: string` or a ref that starts as `null!`, and a parameter that a decorator fills in.
- **Functions that promise too much:** `Object.entries` and `Object.values` of an object with optional fields, `JSON.stringify` of something that may be `undefined`, and `{ ...defaults, ...options }`, where an `undefined` in `options` wins. A `| null` also stays when the value comes from a field that a library may leave out, because many libraries put `null` there.
- **Hidden callers:** functions passed around as a value (`items.map(format)`), functions put on the `window`, decorated classes, classes that extend `HTMLElement` in any way, as those of Lit do, pages rendered by a router, and modules loaded as a whole through `import()`, `import.meta.glob` or `import * as`. This also counts for each function that only hands the value on: when plain JavaScript, Svelte, Astro, an HTML page, a story or untyped code calls it, or nobody does, nothing that it hands on counts as passed.
- **Changes that the type does not show:** a field set through a name that is only known at run time, as in `{ ...form, [name]: value }`, or changed by a function that asks for a looser type.
- **Other people's code:** exports of a package without `"private": true`, or with it but also with `files` or `publishConfig`, every type that those exports take in, and names used in other files that no tsconfig covers. Those are JavaScript files, Markdown, what an HTML page runs or calls, as in `onclick="save()"`, and a setting in JSON, YAML, TOML, Terraform or a string that names a file and its function, as in `handler: src/handler.main`. An extension for VS Code counts as private, because nobody imports it. When everyone in your code passes such an optional, the report ends with a line that names the package (`ℹ Exports of … were not checked`). If you do publish it, there is nothing to do.
- **Public methods and functions inside objects:** an interface or a base class can call them.
- **Overloads and function types.**

### Known limits

- It can be wrong. In [300 findings of 0.6.1 from 12 projects](accuracy.md), 2 were, and both were about `| null`.
- `import(name)` with only a variable is not followed. ``import(`./pages/${name}.ts`)`` is.
- Values that contradict their type can fool it. This happens in real codebases: in Grafana, Supabase and Twenty, the types of a package, a generated type and the answer of a query said that a value was always there, while the code handled a missing one. Where your code handles it too, you now get [a warning](#optionals-to-check) and not an error. Where it does not, or where only a function that it calls does, the finding is still an error.
- Untyped data can still get lost on the way. It follows a value of type `any`, but not when you put it in a field of an object that you write yourself, and then give that object to something that asks for another type with the same field. It also loses untyped data that goes through three types in a row.
- It does not see a caller in a kind of file that it does not read, such as a template in PHP or Handlebars. Neither does it see that a platform calls a function when [a setting names only its file](gaps/wrong-report-a-setting-that-names-only-the-file.md).
- It is silent about more than it has to be. [The gaps](gaps/README.md) say what it misses, and why.
- A `null` or `undefined` is only found where it is written. It is not found behind the name of a type, as in `type Id = string | null`, or in a property of a class.
- A published HTTP route is only as safe as its schema. `--schemas` cannot see clients outside the repository, so treat those findings as questions.

## Checks that a fix makes useless

Once a value is required, code that was only there for the missing value can never run. `--fix` removes it, but only for a value that it makes required in the same run:

- `currency ?? 'EUR'`, `box?.width`, and the default in `({ size = 3 }) => …`.
- A check for only `null` or `undefined`, such as `if (id === undefined) return`, `id == null ? 0 : 1` or `typeof id === 'undefined'`. The branch that always runs takes its place.
- `if (!box)`, `box && box.width` and `box || other`, when no value of the type counts as false. So these stay for a string, a number, a boolean, `any`, `unknown` and a type parameter: `if (!currency)` is also true for an empty text.

This changes what your code does if a value is missing after all. So a check only goes with the same strict proof as a default, and TypeScript tries each removal in memory first.

It shows you where a useless check is, and leaves it there, when:

- the proof is not strong enough, for example because a test leaves the value out behind a cast, or because only the types of a package say that the value is there.
- it has a comment, or something in it still runs, as in `save() || id === undefined`.
- the check is read through another field. After `user?.name ?? 'Ada'` becomes `user.name ?? 'Ada'`, the type says that `name` is always there, but nobody proved it.
- the code around it would change more than the check, as in `if (id !== undefined) { return id } return 0`.
- it is outside the files and folders that you named.
- TypeScript rejects the code without it. This also happens when an import is then unused and `noUnusedLocals` is on.

Without `noUnusedLocals`, an import or variable can stay behind that nobody uses. Your linter finds those. A `!`, as in `id!`, stays too, because it does nothing when your code runs.

Dead checks that were there before are left alone. [Oxlint finds these](../README.md#use-with-oxlint).

## What `--fix` leaves to you

- **Defaults without a clear type.** `size = 2` becomes `size: number`, but `sizes = [1]` needs a type from you.
- **Schemas.** Clients outside your repository may leave the value out, and only you can know.
- **A type with a comment in the part that has to go**, as in `string /* the id */ | null`, so that the comment is not lost.
- **What only works together with a finding that it leaves alone.** In `(name: string | null = null)`, the `| null` cannot go while the default stays. This also happens when you accepted the other finding, or did not name its file.
- **Checks that it cannot safely remove.** [See above](#checks-that-a-fix-makes-useless).

If a file changes during the check, it stops before writing.

`--fix` repeats until nothing is left that it can fix, because one fix can reveal another.

## Accepted findings

`--suppress` writes `unoptional-suppressions.json`. It counts names per file, without line numbers, so it does not change when code moves within a file. After you rename a file, its findings count as new. Accept them with `npx unoptional src/new-name.ts --suppress`.

`--fix` leaves accepted findings as they are, so fixing one new finding never turns into a large change. To work through them, run `npx unoptional --fix --suppress`: it fixes all it can and accepts the rest. Name files or folders to do that for only those, and to leave everything else in the file as it is.

`--prune-suppressions` removes what is gone, such as findings that you fixed by hand and files that you deleted. It never accepts anything new: new findings are still reported, and still fail the check. Use the same options as in your checks, because a run without `--schemas` does not see what a run with it accepted.

A run with [a named `tsconfig.json`](#choosing-what-to-check) sees only a part of the project. It can find something new, but it cannot know that an accepted finding is gone. So `--suppress` then only adds to the file, also when `--fix` fixed something that was accepted, and `--prune-suppressions` is an error. If you always check the same `tsconfig.json`, delete the file and run `--suppress` with that `tsconfig.json` again to remove what is gone.

## Choosing what to check

Without arguments it reads every `tsconfig.json` in the folder. You can name one instead: `npx unoptional tsconfig.app.json`. The rest of a monorepo then counts as unknown code, so run it from the root when packages use each other. What you [accepted](#accepted-findings) elsewhere stays accepted.

When a config is not valid JSON, or extends a file that is not there, you get a warning (`⚠ TypeScript could not fully read …`). The check goes on with the settings that it could read, and the exit code stays the same.

A setting that it could not read can hide a caller. So when there is something to fix, `--fix` changes nothing then, says which config to repair, and exits with code 2. A config in a folder named `fixtures` or `__fixtures__` does not stop it. For a config that is broken on purpose somewhere else, name each `tsconfig.json` to check instead.

Name files or folders to report and fix only those: `npx unoptional src/billing`. It still reads the whole project, so this is not faster, and callers elsewhere still count. A file that no `tsconfig.json` covers is an error, because it was not checked. `--prune-suppressions` always looks at everything, so it takes no files, folders or `tsconfig.json`.

For Vue, `@chatium/vue-ts-mapper-rs` works as well as `@vue/content-mapper`. A mapper is code from your dependencies that your `tsconfig.json` names, and it runs like a plugin of ESLint or Vite does. So only check a project whose dependencies you trust.

## JSON

`--json` prints one object:

```json
{
	"summary": { "files": 8, "fixable": 1, "manual": 0, "warnings": 0, "fixed": 0, "checksRemoved": 0, "suppressed": 0 },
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
			"typesFrom": [],
			"advice": "remove the `?`",
			"status": "fixable"
		}
	],
	"checksLeft": [],
	"uncheckedPackages": [{ "name": "shop", "manifest": "package.json", "optionals": 3, "publishFields": [] }],
	"configProblems": [{ "config": "tsconfig.json", "problem": "File './base' not found." }]
}
```

- `kind` is `parameter`, `prop`, `field` or `schema`.
- `owner` is the function, class, type or component that it belongs to. It is empty when that has no name.
- `callers` counts all places that pass the value, and `passedAt` lists the first ten.
- `neverPassed` is `null` or `undefined` when that is what nobody passes. It is empty when the finding is about a `?` or a default.
- `neededAt` lists the first ten places in tests that need the optional. Only a warning has them.
- `typesFrom` lists the packages and generated files whose types say that the value is always there. Only [an optional to check](#optionals-to-check) has them.
- `status` is `fixable`, `manual` for what you have to change by hand, `fixed` after `--fix`, or `warning` for what [you should check](#optionals-to-check) or [only tests need](#optionals-that-only-tests-need). Accepted findings are only counted, as `suppressed`.
- `checksRemoved` counts [the checks that `--fix` removed](#checks-that-a-fix-makes-useless), and `checksLeft` lists the places of those that it left, as in `src/price.ts:4:9`.
- `uncheckedPackages` lists the packages whose exports [were not checked](#what-it-does-not-report), because others may import them. `optionals` counts the exported optionals that everyone in your code passes. If nobody else imports the package, its `manifest` needs `"private": true` and none of the `publishFields`.
- `configProblems` lists each config that TypeScript [could not fully read](#choosing-what-to-check), and what it says about it.

## Exit codes

| Code | Meaning                                                      |
| ---- | ------------------------------------------------------------ |
| 0    | Nothing new to change, or only warnings                      |
| 1    | Something to change                                          |
| 2    | The check or `--fix` could not run, and the message says why |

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
