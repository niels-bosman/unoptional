# An overload that gives nothing

Test: `an overload that gives nothing` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 1 finding.

## What it misses

A class fills an interface with a method that has overloads, one of which gives `undefined`. The checker doubts the method, also when the interface can only call the other overload.

## What must stay silent

A call that can reach the overload that gives nothing. These tests guard it:

- `because its overloads say more than its code` in [test/results.test.ts](../../test/results.test.ts)
- `undefined` in [test/promises-too-much.test.ts](../../test/promises-too-much.test.ts)

## Why it is silent now

- `is_called_by_type` in [lane/results.rs](../../checker/src/lane/results.rs) sees a call through the interface.
- `are_results_doubtful` in [lane/results.rs](../../checker/src/lane/results.rs) then looks at all that the code of the method returns.

## Where it shows

- grafana: `packages/grafana-data/src/datetime/rangeutil.ts:479`, `now`

## A way to fix it

Look for the overload that fits the signature in the interface, and only use what that one gives.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
