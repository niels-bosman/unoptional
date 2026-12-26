# An object given to our own generic function

Test: `an object given to our own generic function` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: 1 finding.

## What it misses

`keep<Box>({ size: 1 })` fills a `Box`, but naming a type for a function that is not on a short list counts as unchecked.

## What must stay silent

A function of our own that makes up what it gives back, such as `load<Box>('/box')`. These tests guard it:

- `a generic that the caller chooses` in [test/unchecked.test.ts](../../test/unchecked.test.ts)
- `as it is` in [test/generics.test.ts](../../test/generics.test.ts)

## Why it is silent now

- `out_of_call` in [evidence/places.rs](../../checker/src/evidence/places.rs) calls the named type unchecked.

## Where it shows

- grafana: `public/app/features/alerting/unified/utils/rules.ts:210`, `rule`

## A way to fix it

Use what `types_handed_out_by` in `lane/untyped.rs` finds out about the code of the function: when nothing untyped comes out, the type is checked where the value goes in.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
