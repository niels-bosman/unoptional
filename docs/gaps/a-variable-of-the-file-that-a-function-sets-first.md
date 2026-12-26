# A variable of the file that a function sets first

Test: `a variable of the file that a function sets first` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 1 finding.

## What it misses

A variable at the top of the file starts empty, and a function sets it right before it reads it. The checker sees a function that can run before the variable is set.

## What must stay silent

A function that only sets it in a branch, or that reads it first. These tests guard it:

- `in a variable that a function reads too early` in [test/not-there-yet.test.ts](../../test/not-there-yet.test.ts)

## Why it is silent now

- `is_read_early` in [lane/claims.rs](../../checker/src/lane/claims.rs) only looks for something that sets the variable before the function.

## Where it shows

- vscode: `extensions/terminal-suggest/src/terminalSuggestMain.ts:329`, `pathExecutableCache` (`| undefined`)

## A way to fix it

Also accept a statement in the same block of the same function, before the read, that always sets the variable.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
