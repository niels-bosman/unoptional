# A client that gets its types from the server

Test: `a client that gets its types from the server` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 4 findings.

## What it misses

A typed client such as tRPC or a generated GraphQL client gives values with the types of the server. The checker sees a generic that the caller fills in, and doubts what comes out.

## What must stay silent

A generic that is only a promise of the caller, such as `load<Shop>('/shop')`. These tests guard it:

- `a generic that the caller chooses` in [test/unchecked.test.ts](../../test/unchecked.test.ts)
- `a generic that nothing checks` in [test/claimed.test.ts](../../test/claimed.test.ts)

## Why it is silent now

- `invents_its_result` in [lane/inferred.rs](../../checker/src/lane/inferred.rs) sees that no parameter of the call has the generic in it.

## Where it shows

- langfuse: `web/src/features/blobstorage-integration/components/BlobStorageIntegrationForm.tsx:40`, `roleAuthRequiresUpgrade`
- sentry: `static/app/views/projectsDashboard/useProjectStats.tsx:30`, `stats` (`| undefined`)
- twenty: `packages/twenty-front/src/modules/applications/components/ApplicationDisplay.tsx:7`, `application`
- twenty: `packages/twenty-front/src/modules/settings/admin-panel/health-status/components/SettingsAdminJobStateBadge.tsx:9`, `attemptsMade`

## A way to fix it

Trust a generic that is `typeof` something in the same project, because then a real function made the type. Do not trust a type that is written by hand or made by a generator, because the server may be another version.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
