# A type given to a generic class of a library

Test: `a type given to a generic class of a library` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 4 findings.

## What it misses

`new Cache<Shop>()`, or `class List extends Base<Shop>`, makes every `Shop` doubtful when a library declares the class, because it could make a `Shop` out of nothing.

## What must stay silent

A value that comes out of such a class. These tests guard it:

- `a generic class` in [test/unchecked.test.ts](../../test/unchecked.test.ts)
- `a base class with a generic` in [test/unchecked.test.ts](../../test/unchecked.test.ts)

## Why it is silent now

- `out_of_type` in [evidence/places.rs](../../checker/src/evidence/places.rs) calls the type unchecked after `extends`.
- `out_of_call` in [evidence/places.rs](../../checker/src/evidence/places.rs) does the same for `new`, unless `evidence/containers.rs` lists the class.

## Where it shows

- grafana: `public/app/features/notebook/scene/layout-notebook/PanelQueryEditorRow.tsx:26`, `cell`
- posthog: `products/workflows/frontend/Workflows/workflowLogic.ts:1993`, `workflow` (`| undefined`)
- vscode: `src/vs/workbench/contrib/codeEditor/browser/outline/documentSymbolsOutline.ts:369`, `model` (`| undefined`)
- vscode: `src/vs/workbench/contrib/terminal/browser/terminalInstance.ts:2167`, `title` (`| undefined`)

## A way to fix it

Following values, as for a cast, solves this one too. Without that: trust a class that also takes the type, in its constructor or in a method, because it most likely gives back what it got.

Tried before: nothing yet. A longer list in `evidence/containers.rs` helps one project at a time, because each one brings other classes.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
