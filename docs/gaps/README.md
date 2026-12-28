# Gaps

What the checker misses, one file for each cause, so that each one can be picked up on its own. Each has one small test in [test/gaps.test.ts](../../test/gaps.test.ts), or in [test/wrong-reports.test.ts](../../test/wrong-reports.test.ts) or [test/programs](../../test/programs) for a wrong report.

## Reported by mistake

A wrong report is worse than a missed one, so take these first. They are the ones we know. A type that is wrong can always lead to one more, so there is no promise that this list is complete.

| Kind                                                                                                                       | Seen in                                       |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| [A wrong type of a package, checked further on](wrong-report-a-wrong-type-of-a-package-checked-further-on.md)              | vscode and n8n                                |
| [Null in an argument that a library may leave out](wrong-report-null-in-an-argument-that-a-library-may-leave-out.md)       | Hoppscotch                                    |
| [Null that the type of a library does not mention](wrong-report-null-that-the-type-of-a-library-does-not-mention.md)       | Bluesky, where it is now an optional to check |
| [Null from a library that gives our callback a never](wrong-report-null-from-a-library-that-gives-our-callback-a-never.md) | Trigger.dev                                   |
| [An object on a line with an ignored type error](wrong-report-an-object-on-a-line-with-an-ignored-type-error.md)           | Logto                                         |
| [Untyped data under another type](wrong-report-untyped-data-under-another-type.md)                                         | Only examples we made up                      |
| [Code that gets around its own types](wrong-report-code-that-gets-around-its-own-types.md)                                 | Only examples we made up                      |

Up to 0.6.1, there were also wrong reports about a value that a type of a package or a generated file says is always there, while the function itself handled a missing one. We found five, in Grafana, Supabase and Twenty. Those are now [optionals to check](../how-it-works.md#optionals-to-check).

[The accuracy](../accuracy.md) says how often a report is wrong in projects that no rule was made for.

## Silent without need

The checker reports these values until something else in the project makes it doubt them. The number says how many of the findings that the last round of fixes took away have this cause. See [where the numbers come from](#where-the-numbers-come-from).

| Cause                                                                                                                 | Findings |
| --------------------------------------------------------------------------------------------------------------------- | -------- |
| [The same name in a JavaScript file](the-same-name-in-a-javascript-file.md)                                           | 21       |
| [A cast to the same type somewhere else](a-cast-to-the-same-type-somewhere-else.md)                                   | 19       |
| [Untyped data of the same type somewhere else](untyped-data-of-the-same-type-somewhere-else.md)                       | 16       |
| [Undefined in a field with the same name](undefined-in-a-field-with-the-same-name.md)                                 | 15       |
| [The params of a page of Next.js](the-params-of-a-page-of-next-js.md)                                                 | 5        |
| [A type given to a generic class of a library](a-type-given-to-a-generic-class-of-a-library.md)                       | 4        |
| [A client that gets its types from the server](a-client-that-gets-its-types-from-the-server.md)                       | 4        |
| [A guard that filter gets](a-guard-that-filter-gets.md)                                                               | 4        |
| [A guard that lets a library check](a-guard-that-lets-a-library-check.md)                                             | 2        |
| [Required of a type that is not always filled](required-of-a-type-that-is-not-always-filled.md)                       | 2        |
| [A map that is made without types](a-map-that-is-made-without-types.md)                                               | 2        |
| [A variable set with an object pattern](a-variable-set-with-an-object-pattern.md)                                     | 2        |
| [An overload that gives nothing](an-overload-that-gives-nothing.md)                                                   | 1        |
| [A value next to one that the caller chooses the type of](a-value-next-to-one-that-the-caller-chooses-the-type-of.md) | 1        |
| [Untyped data next to it in a pair](untyped-data-next-to-it-in-a-pair.md)                                             | 1        |
| [A variable of the file that a function sets first](a-variable-of-the-file-that-a-function-sets-first.md)             | 1        |
| [An object given to our own generic function](an-object-given-to-our-own-generic-function.md)                         | 1        |
| [A generic event emitter of our own](a-generic-event-emitter-of-our-own.md)                                           | 0        |

The other findings that went away are in two more files:

| File                                                                                   | Findings |
| -------------------------------------------------------------------------------------- | -------- |
| [Uncertain on purpose](uncertain-on-purpose.md): nobody can know, so leave these alone | 134      |
| [Not explained yet](not-explained-yet.md)                                              | 21       |

## Never reported

The checker does not find these at all, so nobody knows how many there are.

| Kind                                                                              |
| --------------------------------------------------------------------------------- |
| [A method of an object](a-method-of-an-object.md)                                 |
| [A public method](a-public-method.md)                                             |
| [A static method](a-static-method.md)                                             |
| [A function that a function returns](a-function-that-a-function-returns.md)       |
| [A function called where it is written](a-function-called-where-it-is-written.md) |
| [A property that the constructor sets](a-property-that-the-constructor-sets.md)   |
| [An object that a callback returns](an-object-that-a-callback-returns.md)         |
| [Props of a class component](props-of-a-class-component.md)                       |
| [An item of a tuple](an-item-of-a-tuple.md)                                       |
| [A field set after the object is made](a-field-set-after-the-object-is-made.md)   |
| [Null behind the name of a type](null-behind-the-name-of-a-type.md)               |
| [Null in a property of a class](null-in-a-property-of-a-class.md)                 |

## How to close a gap

1. Read its file and run its test, for example `npm test -- test/gaps.test.ts -t 'a map that is made without types'`. The name occurs twice: with the cause, which must fail, and without it, which must pass.
2. Change the rule, and build it with `PROFILE=fast npm run build:checker`. Once the rule works, the run fails and says that a test marked as failing passes.
3. Write tests for what must stay silent before you trust the rule. The tests that the file names are where to start, not all there is.

A wrong report is worse than a missed one. When the rule needs a guess, keep the gap and write down in its file what you tried.

## When a gap is closed

- Its row is gone from `test/gaps.test.ts`. The example is in a normal test with `expectMarked`, and each case that must stay silent is there with `expectSilencedBy`.
- Its file is gone, and so is its line in this index.
- `npm test`, `npm run verify` and `npm run lint:checker` pass.
- You compared real codebases, as below, and read the code around each new finding. One wrong finding is enough to stop.
- The first run is not clearly slower.

## Compare real codebases

```sh
git worktree add ../before main
(cd ../before && npm install && npm run build:checker)
npm run build:checker
npm run benchmark -- supabase sentry --against ../before
```

Under the table it lists the findings that only one of the two versions has: `-` is gone and `+` is new. Without names it runs all eight codebases of [scripts/codebases.ts](../../scripts/codebases.ts), which are excalidraw, cal.com, supabase, grafana, sentry, vscode, n8n and twenty. The places in these files use the commits that are pinned there.

The places in other codebases use these commits. Clone one outside this repository and install its packages with `--ignore-scripts`. Run `npm run build` in both checkouts of this repository, then `node <checkout>/dist/cli.js --json --no-cache` in the clone with each of them, and compare what they print.

| Name          | Repository                                                                                                          | Commit                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| posthog       | [PostHog/posthog](https://github.com/PostHog/posthog/tree/91bf421c3992a75773e7b2a5194978f76b57fa22)                 | `91bf421c3992a75773e7b2a5194978f76b57fa22` |
| langfuse      | [langfuse/langfuse](https://github.com/langfuse/langfuse/tree/c2cd4f9fa09437cfc9c0557622ea969b1822da67)             | `c2cd4f9fa09437cfc9c0557622ea969b1822da67` |
| formbricks    | [formbricks/formbricks](https://github.com/formbricks/formbricks/tree/2925cf6e69cfa2db0ccf50a669270013dddd7c5a)     | `2925cf6e69cfa2db0ccf50a669270013dddd7c5a` |
| element       | [element-hq/element-web](https://github.com/element-hq/element-web/tree/483f34012c0506e551b944bea85fb8b6656fe015)   | `483f34012c0506e551b944bea85fb8b6656fe015` |
| actual        | [actualbudget/actual](https://github.com/actualbudget/actual/tree/44ac1e6ad37c1003260d7cf5f1349c84abbddfd9)         | `44ac1e6ad37c1003260d7cf5f1349c84abbddfd9` |
| outline       | [outline/outline](https://github.com/outline/outline/tree/5583d46d23148dcb0113663df40770307f3229dd)                 | `5583d46d23148dcb0113663df40770307f3229dd` |
| immich        | [immich-app/immich](https://github.com/immich-app/immich/tree/18a49e627ffde727216f720b693f501db71f21a5)             | `18a49e627ffde727216f720b693f501db71f21a5` |
| homeassistant | [home-assistant/frontend](https://github.com/home-assistant/frontend/tree/3239b976e02b13dc81ab8812b987f9db01839b85) | `3239b976e02b13dc81ab8812b987f9db01839b85` |

## Where the numbers come from

We ran the checker on these 16 codebases before and after the last round of fixes for wrong reports, which is the second part of [#30](https://github.com/niels-bosman/unoptional/pull/30). It had 7619 findings before. Of those, 256 are gone, and 175 others are new. For each of the 256, a version of the checker that explains itself said which rule made it silent. We sorted them by cause from that, and read the code where it was not clear. Expect a mistake here and there. Some findings also have more than one cause, so a fix can bring back fewer than its number says.
