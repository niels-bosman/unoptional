# Wrong report: an object on a line with an ignored type error

**This one is reported and should not be.**

Test, in [test/wrong-reports.test.ts](../../test/wrong-reports.test.ts): `an object in a variable, on a line with an ignored type error`

Costs: none in the 300 that we read for [the accuracy](../accuracy.md). We found it in Logto when we looked for good fixes: it reports two values of `sendVerificationCodeToIdentifier` that a test leaves out, on a line with `// @ts-expect-error`.

## What goes wrong

`send(none, 'a')` gives an object without `id` to a function that takes `{ id?: string }`. The checker sees that, and stays silent. But when the line above it is `// @ts-ignore` or `// @ts-expect-error`, because another argument is wrong, it reports `id`: remove the `?`.

It stays silent when the object is written on that line, as in `send({}, 'a')`.

## Why

`silenced_lines` in [evidence/unread_lines.rs](../../checker/src/evidence/unread_lines.rs) finds these lines, but `is_silenced` only looks at objects that are written on them. Without the comment the checker stays silent, also when the type error is still there.

## A way to fix it

Doubt the type of every value on such a line, as for an object that is written there. That is easy to get right, and there are few of these lines in most projects.

## When it is done

The test moves to [test/fields.test.ts](../../test/fields.test.ts), next to `when a type error is ignored`. Then see [the steps for every gap](README.md#when-a-gap-is-closed).
