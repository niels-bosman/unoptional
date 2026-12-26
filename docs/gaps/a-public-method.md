# A public method

Test: `a public method` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

Only private and protected methods are reported.

## What must stay silent

A method that an interface or a base class asks for, a class of a published package, and a class that is given to untyped code or to something that calls the method by its name. These tests guard it:

- `of a public method` in [test/parameters.test.ts](../../test/parameters.test.ts)
- `for a method that JavaScript calls` in [test/unseen-callers.test.ts](../../test/unseen-callers.test.ts)
- `a subclass leaves it out` in [test/values.test.ts](../../test/values.test.ts)

## Why it is silent now

- `host_of_method` in [evidence/receivers.rs](../../checker/src/evidence/receivers.rs) asks for a method that is kept inside.

## A way to fix it

Follow a public method of a class without `extends` and `implements`, when no other type asks for a method with that name. An object of the class also fits an interface that nobody names, so each place where such an object goes in under another type has to count as unseen.

Tried before: nothing yet. Of the kinds that are never reported, this one has the most risk.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
