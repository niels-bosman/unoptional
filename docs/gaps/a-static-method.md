# A static method

Test: `a static method` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`Shop.pad(1)` is only reported when `pad` is private.

## What must stay silent

A class that is passed on as a value, or that another class extends. These tests guard it:

- `of a class passed as a value` in [test/parameters.test.ts](../../test/parameters.test.ts)
- `of a public method` in [test/parameters.test.ts](../../test/parameters.test.ts)

## Why it is silent now

- `host_of_method` in [evidence/receivers.rs](../../checker/src/evidence/receivers.rs) treats it as any public method.

## A way to fix it

Simpler than a public method, because no interface asks for it: follow it when each use of the class reads a member by name, or makes an object.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
