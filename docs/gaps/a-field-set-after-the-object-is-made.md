# A field set after the object is made

Test: `a field set after the object is made` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

In `const box: Box = {}; box.size = 1` the first line counts as an object without `size`.

## What must stay silent

An object that is read, returned or handed on before the field is set, or in which only a branch sets it. These tests guard it:

- `that only a partial update sets` in [test/fields.test.ts](../../test/fields.test.ts)
- `that one object leaves out` in [test/fields.test.ts](../../test/fields.test.ts)

## Why it is silent now

- `omit` in [evidence/supplies.rs](../../checker/src/evidence/supplies.rs) counts the empty object as a caller that leaves the field out.

## A way to fix it

Taking away the `?` breaks `const box: Box = {}`, so the code has to change too. Only report it with other words, and never let `--fix` touch it.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
