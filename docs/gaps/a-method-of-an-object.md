# A method of an object

Test: `a method of an object` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

A method in an object, `shop.pad(1)`, is never reported.

## What must stay silent

An object that is passed on, spread or exported, or that has to fit a type. These tests guard it:

- `of a function stored in an object` in [test/parameters.test.ts](../../test/parameters.test.ts)
- `of a function stored under another key` in [test/parameters.test.ts](../../test/parameters.test.ts)

## Why it is silent now

- `host_of_method` in [evidence/receivers.rs](../../checker/src/evidence/receivers.rs) only follows methods of a class.
- `host_of_value` in [evidence/receivers.rs](../../checker/src/evidence/receivers.rs) does the same for a function in a field.

## A way to fix it

Follow it when a `const` without a type holds the object, and each use of that `const` reads a member by name.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
