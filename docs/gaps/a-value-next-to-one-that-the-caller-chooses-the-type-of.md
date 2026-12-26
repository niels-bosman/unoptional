# A value next to one that the caller chooses the type of

Test: `a value next to one that the caller chooses the type of` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 1 finding.

## What it misses

`load<number>()` gives `{ id: string, all: T[] }`. Nobody checks `T`, so the checker doubts the whole object, also `id`.

## What must stay silent

Everything in the result that has `T` in it. These tests guard it:

- `in an object` in [test/generics.test.ts](../../test/generics.test.ts)
- `a generic that nothing checks` in [test/claimed.test.ts](../../test/claimed.test.ts)

## Why it is silent now

- `invents_its_result` in [lane/inferred.rs](../../checker/src/lane/inferred.rs) answers for the whole result.

## Where it shows

- twenty: `packages/twenty-front/src/modules/object-record/record-update-multiple/components/UpdateMultipleRecordsFooter.tsx:14`, `progress`

## A way to fix it

For a field of the result, ask whether the declared type of that field has the generic in it.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
