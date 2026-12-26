# A property that the constructor sets

Test: `a property that the constructor sets` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

A `?` on a property of a class is never reported.

## What must stay silent

A property that a method sets to `undefined` or deletes, that is read before the constructor sets it, or that an interface or a base class has too. These tests guard it:

- `counts as missing when TypeScript does not check it` in [test/claimed.test.ts](../../test/claimed.test.ts)
- `that is assigned undefined later` in [test/fields.test.ts](../../test/fields.test.ts)

## Why it is silent now

- `candidate_at` in [evidence/scene.rs](../../checker/src/evidence/scene.rs) does not look at a property of a class.

## A way to fix it

Report it when it has a value of its own, or when each way through the constructor sets it. The confirm step then lets TypeScript check the class without the `?`, because `strictPropertyInitialization` finds what is not set.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
