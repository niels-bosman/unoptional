# A function called where it is written

Test: `a function called where it is written` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`((size?: number) => size)(1)` is never reported, because the function has no name to search for.

## What must stay silent

A function that is given to something else before it is called. These tests guard it:

- `of a function passed as a callback` in [test/parameters.test.ts](../../test/parameters.test.ts)

## Why it is silent now

- `host_of_value` in [evidence/receivers.rs](../../checker/src/evidence/receivers.rs) finds no variable, and so no name.

## A way to fix it

The call around it is the only caller. It is rare, so do this one last.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
