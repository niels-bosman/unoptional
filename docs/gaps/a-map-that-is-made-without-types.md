# A map that is made without types

Test: `a map that is made without types` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 2 findings.

## What it misses

`new Map()` without types is a `Map<any, any>`. The checker doubts what comes out, also when everything that goes in has a type.

## What must stay silent

A map that also gets something without a type. These tests guard it:

- `the key of a map` in [test/rewritten.test.ts](../../test/rewritten.test.ts)
- `a map made from pairs` in [test/rewritten.test.ts](../../test/rewritten.test.ts)

## Why it is silent now

- `holds_untyped` in [lane/items.rs](../../checker/src/lane/items.rs) sees `any` in the type of the variable.

## Where it shows

- element: `apps/web/src/utils/read-receipts.ts:157`, `a` (`| null`)
- sentry: `static/app/views/performance/traceDetails/traceSearch/traceSearchEvaluator.tsx:44`, `resultIndex` (`| undefined`)

## A way to fix it

When a variable starts as `new Map()`, `new Set()` or `[]` and has no type of its own, look at what `set`, `add` and `push` put in, with `filled_later` in `lane/later.rs`. Stay silent when the variable is also handed to something else.

Tried before: nothing yet. A map that gets its types from the variable, `const ids: Map<string, string> = new Map()`, works already.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
