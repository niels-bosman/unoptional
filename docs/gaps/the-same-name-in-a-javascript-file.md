# The same name in a JavaScript file

Test: `the same name in a JavaScript file` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 21 findings.

## What it misses

A word in a file that no tsconfig covers counts as a call of every exported function with that name. So does a word in a script of an HTML page, or a name in front of a `(` in that page. A `reduce` or a `localize` in a build script silences all values that a function with that name hands on.

## What must stay silent

A function that the file really imports, requires or shows. These tests guard it:

- `in JavaScript` in [test/unseen-callers.test.ts](../../test/unseen-callers.test.ts)
- `in a script with require` in [test/unseen-callers.test.ts](../../test/unseen-callers.test.ts)
- `in Svelte` in [test/unseen-callers.test.ts](../../test/unseen-callers.test.ts)
- `in JavaScript` and `through another function` in [test/outside-typescript.test.ts](../../test/outside-typescript.test.ts)
- `for a method that JavaScript calls` in [test/unseen-callers.test.ts](../../test/unseen-callers.test.ts)

## Why it is silent now

- `record_outsiders` in [evidence/outsiders.rs](../../checker/src/evidence/outsiders.rs) puts all words of such a file in `names_used_untyped`. A script must be able to reach our code first.
- `is_called_unseen` in [evidence/distrust.rs](../../checker/src/evidence/distrust.rs) compares these words with the name of each function between the caller and the optional.
- `is_named_outside` in [evidence/judge.rs](../../checker/src/evidence/judge.rs) does the same for the function that has the optional.

## Where it shows

- excalidraw: `packages/excalidraw/components/HelpDialog.tsx:80`, `delim` (`| null`)
- formbricks: `apps/web/app/api/v3/lib/success-response.ts:52`, `requestId`
- immich: `server/src/utils/asset.util.ts:208`, `orientation`
- langfuse: `web/src/features/datasets/lib/csv/helpers.ts:214`, `wrapSingleColumn`
- n8n: `packages/quality/testing/playwright/utils/source-control-helper.ts:82`, `api`
- posthog: `products/mobile/src/api/webAnalytics.ts:194`, `signal`
- twenty: `packages/twenty-website/src/app-preview/terminal/ConversationPanel.tsx:47`, `instantComplete`
- vscode: `extensions/copilot/src/platform/chat/common/sessionUtils.ts:35`, `currentSessionType` (`| undefined`)
- and 13 more like these

Since tests in JavaScript and pages count, there are two more:

- grafana: `public/app/features/dashboard/dashgrid/DashboardLibrary/interactions.ts:151`, `properties`
- vscode: `src/vs/platform/agentHost/node/copilot/copilotAgent.ts:3238`, `context` (`| undefined`)

## A way to fix it

`outsider` already resolves the paths that a file names. Keep the words per path, and only count a word for a function when the file reaches the module that exports it, directly or through a re-export. Keep it as it is for a path that leads nowhere, and for methods.

Tried before: files that cannot reach our code are skipped already (`is_near`). These findings are what is left.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
