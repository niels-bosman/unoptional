# Wrong report: null in an argument that a library may leave out

**This one is reported and should not be.**

Test, in [test/wrong-reports.test.ts](../../test/wrong-reports.test.ts): `null in an argument that a library may leave out`

Costs: 1 wrong finding in the 300 that we read for [the accuracy](../accuracy.md).

## What goes wrong

Hoppscotch sets `window.onerror = (event, source, line, column, err) => …` and gives `err` to a function of its own that takes `Error | null | undefined`. The type of the browser says `error?: Error`, so the checker advises to remove `| null`. But browsers do pass `null` there, for example for a "ResizeObserver loop" error.

In `error?: Error`, the `?` says that the value may be missing. Libraries often send `null` for that. The checker knows this for a field of an object (see 'stays silent about null for a field that a library may leave out' in [test/promises-too-much.test.ts](../../test/promises-too-much.test.ts)), but not for an argument of a callback.

## Why

`is_name_doubtful` in [lane/names.rs](../../checker/src/lane/names.rs) asks `is_left_out_by_library` for a name that comes out of an object. For a parameter it does not ask anything like it.

## A way to fix it

For `| null`, doubt a parameter of a callback when the library that calls it has a `?` on that parameter. `is_left_out_by_library` in [lane/loopholes.rs](../../checker/src/lane/loopholes.rs) has the same rule for fields.

## When it is done

The test moves next to the one for fields. Then see [the steps for every gap](README.md#when-a-gap-is-closed).
