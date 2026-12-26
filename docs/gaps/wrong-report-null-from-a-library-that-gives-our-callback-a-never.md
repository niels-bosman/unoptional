# Wrong report: null from a library that gives our callback a never

**This one is reported and should not be.**

Test, in [test/wrong-reports.test.ts](../../test/wrong-reports.test.ts): `null from a library that gives our callback a never`

Costs: 1 wrong finding in the 75 about `| null` that we read for [the accuracy](../accuracy.md). It was not in the sample of 300.

## What goes wrong

The docs of Trigger.dev have a plugin that walks through a page: `visit(tree, 'mdxJsxFlowElement' as never, (node: JsxNode) => …)`. The cast makes the library say that it gives the callback a `never`. A `never` fits every type, so TypeScript accepts any type for `node` without checking it.

`JsxNode` has `name: string | null`, and all that the checker sees going in is an object that the plugin writes itself, with a name. So it advises to remove `| null`. But the library sets `name` to `null` for a fragment, `<>…</>`.

## Why

The checker doubts a parameter that gets `any` from a library, as nothing was checked there. It does not do that for `never`.

## A way to fix it

Treat a `never` that a library gives to a parameter of a callback like `any`: the type of that parameter is filled with untyped data. `is_given_unchecked` in [lane/fronts.rs](../../checker/src/lane/fronts.rs) asks this for the parameter itself.

## When it is done

The test moves to [test/unchecked.test.ts](../../test/unchecked.test.ts), next to `a function that takes any as a callback`. Then see [the steps for every gap](README.md#when-a-gap-is-closed).
