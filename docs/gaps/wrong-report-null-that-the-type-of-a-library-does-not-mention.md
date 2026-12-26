# Wrong report: null that the type of a library does not mention

**This one is reported and should not be.** When the function itself checks for a missing value, it is already [an optional to check](../how-it-works.md#optionals-to-check) and not an error.

Test, in [test/wrong-reports.test.ts](../../test/wrong-reports.test.ts): `null that the type of a library does not mention`

Costs: 1 wrong finding in the 300 that we read for [the accuracy](../accuracy.md). That function checks the value, so it is a warning since then. We know of no other in a real codebase.

## What goes wrong

The app of Bluesky downloads a file with `expo-file-system` and gives `downloaded.type` to a function that takes `string | null`. The type of the library says `type: string`, so the checker advises to remove `| null`. But the code of the library for iOS and Android gives `null` when it does not know the type of the file.

The type is wrong here. When the function does not check the value, nothing in the project shows that. This is the known limit "values that contradict their type".

## Why

The checker believes the types of a library, unless they are `any` or have a `?`.

## A way to fix it

Stay silent about `| null` when the value comes straight from a library. That would also stop [an argument that a library may leave out](wrong-report-null-in-an-argument-that-a-library-may-leave-out.md) and [a callback that gets a never](wrong-report-null-from-a-library-that-gives-our-callback-a-never.md).

It costs right findings too. In the 75 `| null` findings of the accuracy check, it would remove these 3 wrong ones and about 6 of the 72 others. We did not build it, so measure that again.

## When it is done

The test moves to [test/promises-too-much.test.ts](../../test/promises-too-much.test.ts). Then see [the steps for every gap](README.md#when-a-gap-is-closed).
