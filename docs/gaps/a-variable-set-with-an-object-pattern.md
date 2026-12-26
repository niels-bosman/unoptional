# A variable set with an object pattern

Test: `a variable set with an object pattern` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 2 findings.

## What it misses

After `;({ id } = shop)` the checker does not know what `id` holds.

## What must stay silent

A pattern on an object that has no type, or in which the field may be missing. These tests guard it:

- `with a list on both sides` in [test/rewritten.test.ts](../../test/rewritten.test.ts)
- `in a helper` in [test/rewritten.test.ts](../../test/rewritten.test.ts)

## Why it is silent now

- `taken_later` in [lane/later.rs](../../checker/src/lane/later.rs) only follows a pattern with a list, and answers `Taken::Somehow` for all others.
- `is_set_to_doubt` in [lane/names.rs](../../checker/src/lane/names.rs) doubts the variable then.

## Where it shows

- sentry: `static/app/views/dashboards/widgetBuilder/components/sortBySelectors.tsx:48`, `disableSort`
- sentry: `static/app/views/dashboards/widgetBuilder/components/sortBySelectors.tsx:49`, `disableSortDirection`

## A way to fix it

Add a `Taken` for a field of an object, and follow it as `values_taken` in `lane/feeds.rs` does for `const { id } = shop`.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
