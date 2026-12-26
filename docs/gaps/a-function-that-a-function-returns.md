# A function that a function returns

Test: `a function that a function returns` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`make().pad(1)`, where `make` returns `{ pad }`, is never reported. Many hooks look like this.

## What must stay silent

A result that is exported, stored, spread or given to something with a type of its own. These tests guard it:

- `of a function returned from a function` in [test/parameters.test.ts](../../test/parameters.test.ts)
- `to a table without types` in [test/unseen-callers.test.ts](../../test/unseen-callers.test.ts)

## Why it is silent now

- `is_handed_out` in [evidence/escapes.rs](../../checker/src/evidence/escapes.rs) sees that the function leaves the function around it.

## A way to fix it

Follow the fields of what `make` returns when each caller takes it apart or reads a member by name.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
