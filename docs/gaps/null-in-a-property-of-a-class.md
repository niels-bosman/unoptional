# Null in a property of a class

Test: `null in a property of a class` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`size: number | null = 1` in a class is never reported.

## What must stay silent

A property that a method sets to `null`, or that starts as `null`. These tests guard it:

- `that is set later` in [test/empties.test.ts](../../test/empties.test.ts)
- `that may be set later` in [test/empties.test.ts](../../test/empties.test.ts)

## Why it is silent now

- `empty_part` in [evidence/empties.rs](../../checker/src/evidence/empties.rs) only looks at parameters and at fields of a type.

## A way to fix it

Add the property of a class, count its first value and everything that is assigned to it, and stay silent when an interface or a base class has it too.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
