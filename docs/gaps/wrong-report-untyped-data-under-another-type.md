# Wrong report: untyped data under another type

**This one is reported and should not be.** So is [a wrong type of a package, checked further on](wrong-report-a-wrong-type-of-a-package-checked-further-on.md). All other files here are about findings that are missing.

Tests, in [test/gaps.test.ts](../../test/gaps.test.ts), under 'still reports by mistake':

- `a field from any, in an object that goes in under another type`
- `untyped data that goes in under a third type`

Costs: we only know this kind from examples that we made up. Other kinds of wrong reports did turn up in real codebases, so do not read this as a sign that they are rare.

## What goes wrong

TypeScript accepts a `Box` where a `Shop` is asked for when both have the same fields. The checker follows that for one step: when a whole `Box` comes from untyped data, a `Shop` that it goes in as is doubted too. It misses two cases:

- Only one field of the `Box` comes from untyped data. The `Box` itself is written by hand, so the checker sees nothing wrong with it.
- The data goes in as a `Box`, and that goes in as a `Shop`. That is one step more than the checker follows.

## Why

- `follow_poured` in [evidence/poured.rs](../../checker/src/evidence/poured.rs) visits the files around the types that go in as the type of the field, once.
- `types_poured` in [lane/poured.rs](../../checker/src/lane/poured.rs) finds those types.
- `types_filled_unchecked` only reports a type that is filled as a whole.

## A way to fix it

Treat `Box.id` as a source of `Shop.id`, for each place where a `Box` goes in as a `Shop`. Both cases then follow from the steps that exist already for sources, and `follow_poured` can go. The hard part is speed: the first pass over the files has to note these places for all types, because it does not know yet which ones matter.

Tried before: following the types over as many steps as it takes. It solves the second case only, and made the check of VS Code twice as slow (from 9.5 to 19.7 seconds with a fast build).

## When it is done

Both tests move to 'stays silent when untyped data goes in under another type' in [test/generics.test.ts](../../test/generics.test.ts). Then see [the steps for every gap](README.md#when-a-gap-is-closed). Measure VS Code before and after.
