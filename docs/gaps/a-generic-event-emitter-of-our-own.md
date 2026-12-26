# A generic event emitter of our own

Test: `a generic event emitter of our own` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 0 findings.

## What it misses

`changed.fire('a')` calls each function that `changed.on` got, with a string. Inside the class that value is a `T`, which may be `undefined`. The checker does not use that this one is an `Emitter<string>`. With `T extends string` it does report the value.

## What must stay silent

A class that calls its functions with something else than what `fire` got. These tests guard it:

- `that comes from an unbounded generic` in [test/parameters.test.ts](../../test/parameters.test.ts)
- `that a type parameter hides` in [test/results.test.ts](../../test/results.test.ts)
- `from a generic class` in [test/generics.test.ts](../../test/generics.test.ts)

## Why it is silent now

- `record_what_it_gets` in [evidence/handed.rs](../../checker/src/evidence/handed.rs) looks at the value where the class hands it on, and there it is a `T`.

## A way to fix it

The type of the variable is `Emitter<string>`, so `T` is known where the function is given. Trust that when the class itself is ours and nothing in it puts an untyped value in a `T`.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
