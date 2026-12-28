# Wrong report: code that gets around its own types

**These are reported and should not be.**

Tests: the programs in [test/programs](../../test/programs) whose first line is `// still wrong`. Each one runs, and prints something else after `--fix`.

Costs: none in the 375 findings that we read for [the accuracy](../accuracy.md). We only know these from programs that we made up to fool the checker.

## What goes wrong

TypeScript says that a value is always there, and lets the code around it break that promise. The checker believes TypeScript.

| Program                                                                                                         | What TypeScript allows                                                          |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Assertion that asserts nothing](../../test/programs/wrong-assertion-that-asserts-nothing.ts)                   | A function of our own `asserts value is string` without a check                 |
| [Callback cast to get less](../../test/programs/wrong-callback-cast-to-get-less.ts)                             | A cast of a function to one with an optional parameter                          |
| [Method that asks for more than its type](../../test/programs/wrong-method-that-asks-for-more-than-its-type.ts) | `{ show(name: string) }` where a `{ show(name?: string) }` is asked for         |
| [Field read before it is set](../../test/programs/wrong-field-read-before-it-is-set.ts)                         | A constructor that calls a method of its child, before the child has its fields |
| [Emptied under a third name](../../test/programs/wrong-emptied-under-a-third-name.ts)                           | An object that goes on under a looser type twice, and is emptied there          |

`Reflect.set`, `Object.defineProperty`, a `Proxy` and a `var` that is read too early do the same. We leave those alone: no type checker follows them.

## A way to fix it

Each one needs its own rule, and none has turned up in real code. So first find a real one. Then fix that one, and see what it costs: compare the findings of [the codebases](../../test/open-source) before and after.

## When it is done

Remove the first line of the program. Then see [the steps for every gap](README.md#when-a-gap-is-closed).
