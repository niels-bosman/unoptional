# The params of a page of Next.js

Test: `the params of a page of Next.js` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 5 findings.

## What it misses

Next.js renders `app/[id]/page.tsx` and always passes `params.id`. The checker sees a component that nobody renders, and doubts its props.

## What must stay silent

`searchParams`, a folder such as `[[...id]]` that may be empty, a name that is not in the path of the file, and a page that something else renders too. These tests guard it:

- `of a page that nothing renders` in [test/react.test.ts](../../test/react.test.ts)
- `of a component passed to a router` in [test/react.test.ts](../../test/react.test.ts)

## Why it is silent now

- `can_receive_unseen` in [evidence/judge.rs](../../checker/src/evidence/judge.rs) doubts the types that such a component takes.
- `is_called_unseen` in [evidence/distrust.rs](../../checker/src/evidence/distrust.rs) doubts them again when a value is followed back.

## Where it shows

- formbricks: `apps/web/modules/ee/analysis/charts/components/dimensions-panel.tsx:49`, `workspaceId`
- formbricks: `apps/web/modules/ee/analysis/charts/components/filters-panel.tsx:71`, `workspaceId`
- formbricks: `apps/web/modules/ee/analysis/dashboards/pages/dashboard-detail-page.tsx:23`, `searchParams`
- formbricks: `apps/web/modules/ee/workflows/components/runs/test-run-response-picker.tsx:153`, `workflowId` (`| null`)
- formbricks: `apps/web/modules/ee/workflows/hooks/use-published-workflow-version.ts:15`, `workflowId` (`| null`)

## A way to fix it

Trust `params` in the default export of `page`, `layout`, `route` and the like under `app`, for each field that has a folder `[field]` in the path, also inside a promise. Also check that the project uses Next.js.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
