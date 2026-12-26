# A cast to the same type somewhere else

Test: `a cast to the same type somewhere else` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 19 findings.

## What it misses

One `as Shop` anywhere in the project makes every `Shop` doubtful. A field that is read from another `Shop`, which TypeScript did check, no longer counts as passed.

## What must stay silent

A value that is read from the cast object itself, or from anything that the cast object is given to. These tests guard it:

- `when a value is asserted to be the type` in [test/fields.test.ts](../../test/fields.test.ts)
- `when a value is asserted through another type` in [test/fields.test.ts](../../test/fields.test.ts)
- `a list that is cast` in [test/claimed.test.ts](../../test/claimed.test.ts)

## Why it is silent now

- `out_of_expression` in [evidence/places.rs](../../checker/src/evidence/places.rs) calls each cast unchecked.
- `record_place` in [evidence/trust.rs](../../checker/src/evidence/trust.rs) then distrusts the whole type.
- `doubt_unchecked` in [evidence/distrust.rs](../../checker/src/evidence/distrust.rs) silences each finding that a field of a distrusted type feeds.

## Where it shows

- formbricks: `apps/web/app/lib/api/survey-transformation.ts:26`, `condition` (`| null` and `| undefined`)
- formbricks: `apps/web/app/lib/api/survey-transformation.ts:233`, `condition` (`| null` and `| undefined`)
- grafana: `public/app/features/inspector/InspectJSONTab.tsx:38`, `data`
- langfuse: `web/src/hooks/useEnvironmentFilter.tsx:91`, `availableEnvironments` (`| undefined`)
- posthog: `frontend/src/layout/panel-layout/ProjectTree/projectTreeDataLogic.tsx:198`, `type`
- supabase: `apps/studio/data/storage/bucket-folders-query.ts:21`, `projectRef`
- supabase: `apps/studio/data/storage/bucket-prefix-delete-mutation.ts:15`, `projectRef`
- twenty: `packages/twenty-website/src/app-preview/shell/SidebarFolder.tsx:93`, `selectedItemId`
- and 9 more like these

## A way to fix it

Doubt values, not types. Follow the value that is cast to the places where it ends up, as `lane/behind.rs` does the other way around, and only doubt what is read there. A smaller first step that already helps in Supabase: trust a cast when the value before it has the field too, and requires it, as in `{ ...data, connectionString } as Project`.

Tried before: nothing yet. Untyped data somewhere else has the same solution, and together they are the largest gap.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
