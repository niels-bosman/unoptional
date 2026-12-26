# Undefined in a field with the same name

Test: `undefined in a field with the same name` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 15 findings.

## What it misses

`id: undefined` in any object silences each default that a field named `id` feeds, also when both have nothing to do with each other.

## What must stay silent

A default that is fed by a field which some object really sets to `undefined`, also when TypeScript hides it. These tests guard it:

- `and the result is given on` in [test/not-there-yet.test.ts](../../test/not-there-yet.test.ts)
- `that one object sets to undefined` in [test/fields.test.ts](../../test/fields.test.ts)

## Why it is silent now

- `unset_at` in [evidence/removals.rs](../../checker/src/evidence/removals.rs) collects the names without looking at a type.
- `is_unset` in [evidence/doubts.rs](../../checker/src/evidence/doubts.rs) compares the names.

## Where it shows

- actual: `packages/loot-core/src/server/budget/goal-template.ts:266`, `categories`
- actual: `packages/loot-core/src/server/budget/goal-template.ts:367`, `categories`
- grafana: `public/app/features/alerting/unified/hooks/useCombinedRuleNamespaces.ts:272`, `groups`
- grafana: `public/app/features/dashboard-scene/quick-edits/useQuickEdits.ts:36`, `enabled`
- n8n: `packages/cli/src/modules/mcp/tools/webhook-utils.ts:256`, `testBaseUrl`
- posthog: `frontend/src/scenes/data-warehouse/editor/sidebar/queryDatabaseLogic.tsx:1164`, `matches`
- vscode: `extensions/copilot/src/lib/node/chatLibMain.ts:315`, `inlineCompletions` (`| undefined`)
- vscode: `src/vs/workbench/contrib/chat/browser/widget/chatContentParts/chatCollapsibleContentPart.ts:283`, `expanded`
- and 7 more like these

## A way to fix it

Ask the checker which field the written `undefined` belongs to, with `expected_properties` in `lane/expected.rs`, and keep its declaration instead of its name. Fall back to the name when there is no answer.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
