# Wrong report: a wrong type of a package, checked further on

**This one is reported as an error and should be [an optional to check](../how-it-works.md#optionals-to-check).**

Test, in [test/gaps.test.ts](../../test/gaps.test.ts), under 'still reports by mistake':

- `a value of a package that another function expects to be missing`

Costs: at least six findings.

- vscode: `.eslint-plugin-local/code-no-untyped-meta-access.ts:42`, `node`, once for `null` and once for `undefined`
- vscode: `src/vs/platform/browserView/electron-main/browserSessionPermissions.ts:632`, `vendorId` and `productId`
- n8n: `packages/@n8n/mcp-browser-extension/src/approvedHosts.ts:25`, `relayUrl`
- n8n: `packages/@n8n/mcp-browser-extension/src/relayAllowlist.ts:27`, `url`

## What goes wrong

A package says that a value is always there. The function that gets it does not check that. It passes the value on to a second function, and that one does check. So the code expects a missing value, but the checker does not see it.

The harm is small: `--fix` only takes `| undefined` away from the first function, which changes nothing when the code runs. The check in the second function stays.

## Why

`is_precaution` in [lane/precautions.rs](../../checker/src/lane/precautions.rs) looks at each place that reads the parameter or field of the finding, and only there.

## A way to fix it

When a read is an argument of one of our own functions, look at the reads of that parameter too. The second function is often not in question itself, for example because somebody else does leave the value out. So `read_with_care` in [evidence/outside.rs](../../checker/src/evidence/outside.rs) has to ask about more than the open candidates.

## When it is done

The test moves to [test/unsure.test.ts](../../test/unsure.test.ts). Then see [the steps for every gap](README.md#when-a-gap-is-closed).
