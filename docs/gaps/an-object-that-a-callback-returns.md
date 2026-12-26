# An object that a callback returns

Test: `an object that a callback returns` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`const boxes: Box[] = [1].map(size => ({ size }))` fills a `Box`, but nothing says so where the object is written.

## What must stay silent

An object of which only some fields end up in a `Box`. These tests guard it:

- `that an untyped object leaves out` in [test/fields.test.ts](../../test/fields.test.ts)
- `that a spread may leave out` in [test/fields.test.ts](../../test/fields.test.ts)

## Why it is silent now

- `expected_properties` in [lane/expected.rs](../../checker/src/lane/expected.rs) gets the generic of `map` as the type that is asked for.

## A way to fix it

When a value without a name for its type goes in as a `Box`, look back for the object that made it, with `values_behind`, and count its fields.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
