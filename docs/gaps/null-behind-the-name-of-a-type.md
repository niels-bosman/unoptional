# Null behind the name of a type

Test: `null behind the name of a type` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`type Id = string | null` hides the `null`. Only a `null` that is written next to the parameter or the field is reported.

## What must stay silent

A name that is used in more places, of which one gives `null`. These tests guard it:

- `stays silent about a type that is nothing but empty, or empty further inside` in [test/empties.test.ts](../../test/empties.test.ts)

## Why it is silent now

- `parts_of_annotation` in [evidence/empties.rs](../../checker/src/evidence/empties.rs) only reads a union that is written in place.

## A way to fix it

Report the `null` in the type itself when each parameter and field with that type is never given `null`. All places have to agree, so collect them by the declaration of the type.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
