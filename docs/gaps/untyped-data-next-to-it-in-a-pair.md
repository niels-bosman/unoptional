# Untyped data next to it in a pair

Test: `untyped data next to it in a pair` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 1 finding.

## What it misses

In `[id, JSON.parse(text)]` only the second item has no type. The checker doubts both.

## What must stay silent

The item without a type, and a list that is not a pair. These tests guard it:

- `a pair in a list` in [test/rewritten.test.ts](../../test/rewritten.test.ts)
- `a pair that a function takes apart` in [test/rewritten.test.ts](../../test/rewritten.test.ts)

## Why it is silent now

- `feeds_of_name` in [lane/feeds.rs](../../checker/src/lane/feeds.rs) loses the place in the pair when the pair is an item of a list.

## Where it shows

- posthog: `products/workflows/frontend/Workflows/hogflows/panel/OutputTestResultTree.tsx:49`, `name` (`| null`)

## A way to fix it

Keep the place, as `values_placed` does for a pair that is not in a list.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
