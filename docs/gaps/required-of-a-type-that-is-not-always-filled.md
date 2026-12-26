# Required of a type that is not always filled

Test: `Required of a type that is not always filled` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 2 findings.

## What it misses

`Required<Tab>` has all fields. The checker follows its field `id` to the declaration in `Tab`, where another object leaves it out.

## What must stay silent

A `Tab` that is cast to `Required<Tab>`, and `Required` around a type whose field may be `undefined` by name. These tests guard it:

- `when an object is asserted to be the type` in [test/fields.test.ts](../../test/fields.test.ts)
- `that may be undefined` in [test/fields.test.ts](../../test/fields.test.ts)

## Why it is silent now

- `sources_of` in [evidence/doubts.rs](../../checker/src/evidence/doubts.rs) follows a source by its declaration, which both types share.

## Where it shows

- sentry: `static/app/components/issues/suspect/useLegacyEventSuspectFlags.tsx:30`, `event` (`| undefined`)
- sentry: `static/app/views/issueDetails/groupEventDetails/ourlogs/ourlogsDrawer.tsx:35`, `event`

## A way to fix it

Give a field that is read through `Required`, or through a type with `-?`, a key of its own, as `as_items` and `as_results` in `lane/results.rs` do. Then only count objects that are checked against the type without the `?`.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
