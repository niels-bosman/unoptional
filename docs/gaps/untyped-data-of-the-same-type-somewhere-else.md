# Untyped data of the same type somewhere else

Test: `untyped data of the same type somewhere else` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 16 findings.

## What it misses

One `const other: Shop = JSON.parse(text)` makes every `Shop` in the project doubtful, also the ones that never meet that data.

## What must stay silent

A value that is read from the parsed object, or from anything that it is given to. That includes data that goes in under another type first. These tests guard it:

- `when the object is parsed JSON` in [test/fields.test.ts](../../test/fields.test.ts)
- `when any hides in a nested object` in [test/fields.test.ts](../../test/fields.test.ts)
- `in a call` in [test/generics.test.ts](../../test/generics.test.ts)

## Why it is silent now

- `record_unchecked_flows` in [evidence/unchecked.rs](../../checker/src/evidence/unchecked.rs) collects the types that untyped data fills.
- `types_doubted` in [evidence/ledger.rs](../../checker/src/evidence/ledger.rs) adds every type that holds one of them, or that one of them is given to.
- `doubt_unchecked` in [evidence/distrust.rs](../../checker/src/evidence/distrust.rs) silences each finding that a field of such a type feeds.

## Where it shows

- actual: `packages/desktop-client/src/hooks/useCategoryScheduleGoalTemplateIndicator.ts:113`, `schedule`
- actual: `packages/loot-core/src/server/forecast/forecast-filters.ts:103`, `object` (`| null`)
- cal.com: `packages/app-store/stripepayment/lib/client/createPaymentLink.ts:11`, `name`
- formbricks: `apps/web/modules/survey/multi-language-surveys/components/translation-row.tsx:19`, `locked`
- langfuse: `web/src/features/score-analytics/components/charts/Heatmap.tsx:16`, `rowLabels`
- sentry: `static/app/components/stackTrace/frame/usePrismTokensSourceContext.tsx:202`, `line`
- supabase: `apps/docs/features/ui/McpConfigPanel.tsx:52`, `selectedProject`
- twenty: `packages/twenty-front/src/modules/settings/components/SettingsOptions/SettingsOptionCardContentButton.tsx:17`, `description`
- and 8 more like these

## A way to fix it

The same as for a cast: follow the untyped value itself. `record_unchecked_flows` knows the exact expression, but only keeps its type.

Tried before: following the types that data goes in under over more than one step. It made the check of VS Code twice as slow, so the checker follows one step.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
