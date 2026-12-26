# A guard that lets a library check

Test: `a guard that lets a library check` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 2 findings.

## What it misses

Our guard calls a function of a library, which does the check. The checker cannot read that function, so it doubts what the guard lets through.

## What must stay silent

A guard that calls a function which checks something else. These tests guard it:

- `because it checks nothing` in [test/guards.test.ts](../../test/guards.test.ts)
- `because it lets undefined through` in [test/guards.test.ts](../../test/guards.test.ts)

## Why it is silent now

- `is_proven_by_call` in [lane/guards.rs](../../checker/src/lane/guards.rs) only trusts a library function that is a guard itself.

## Where it shows

- twenty: `packages/twenty-front/src/modules/command-menu-item/engine-command/hooks/useMountCommand.ts:22`, `payload` (`| null`)
- twenty: `packages/twenty-front/src/modules/object-record/record-form/components/RecordFormArrayFieldInput.tsx:25`, `defaultValue` (`| null`)

## A way to fix it

Both places are in Twenty and go through `isDefined` of `twenty-shared`, which calls `isUndefined` and `isNull` of `@sniptt/guards`. Those are guards themselves, so first find out what the checker sees there. For a function that only returns a boolean there is no proof, except for a short list of names such as `isString` of lodash.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
