# An item of a tuple

Test: `an item of a tuple` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

The `?` in `[name: string, size?: number]` is never reported.

## What must stay silent

A pair that is spread, made longer later, or used as the arguments of a function. These tests guard it:

- `an item of a tuple that is spread` in [test/untyped-parts.test.ts](../../test/untyped-parts.test.ts)

## Why it is silent now

- `candidate_at` in [evidence/scene.rs](../../checker/src/evidence/scene.rs) does not look at an item of a tuple.

## A way to fix it

Add a role for an item, with its place, and count a list that is written where the tuple is asked for.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
