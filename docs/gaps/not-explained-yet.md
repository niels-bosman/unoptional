# Not explained yet

The last round of fixes took these 21 findings away, and we do not know why. Some may be right to stay silent. There is no test, because we do not know the smallest example yet.

Costs: 21 findings.

- grafana: `public/app/features/alerting/unified/utils/query.ts:13`, `combinedRule` (`| null` and `| undefined`)
- grafana: `public/app/features/plugins/extensions/utils.tsx:586`, `pluginIds`
- grafana: `public/app/features/search/types.ts:103`, `sort`
- grafana: `public/app/features/search/types.ts:105`, `tag`
- langfuse: `web/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService.ts:1068`, `token` (`| null`)
- langfuse: `web/src/features/mcp/server/prompts/tools/promptReadToolFactory.ts:52`, `version` (`| null`)
- n8n: `packages/@n8n/workflow-sdk/src/codegen/code-generator.ts:909`, `branch` (`| null`)
- sentry: `static/app/components/arithmeticBuilder/token/function.tsx:43`, `parameterDefinition` (`| null`)
- sentry: `static/app/components/arithmeticBuilder/token/index.tsx:177`, `token` (`| null` and `| undefined`)
- sentry: `static/app/components/arithmeticBuilder/token/index.tsx:185`, `token` (`| null` and `| undefined`)
- sentry: `static/app/components/searchQueryBuilder/tokens/filter/valueSuggestions/numeric.tsx:42`, `valueType`
- sentry: `static/app/components/searchQueryBuilder/tokens/filter/valueSuggestions/utils.tsx:58`, `valueType` (`| null` and `| undefined`)
- sentry: `static/app/components/searchQueryBuilder/utils.tsx:54`, `filterKeys`
- sentry: `static/app/views/explore/hooks/useSaveQuery.tsx:48`, `interval`
- sentry: `static/app/views/performance/utils/getIntervalLine.tsx:22`, `useRegressionFormat`
- sentry: `static/app/views/projectDetail/projectCharts.tsx:66`, `project`
- vscode: `src/vs/workbench/contrib/chat/browser/widget/chatListRenderer.ts:365`, `part` (`| undefined`)

## How to take one

1. Read the code there. When somebody can leave the value out, move it to [uncertain on purpose](uncertain-on-purpose.md).
2. Otherwise copy the function, its callers and their types into one small file, and check that the checker is silent there too.
3. Take parts away until it reports the value again. The last part is the cause.
4. Give the cause a file here, and a row in `SILENCED` in [test/gaps.test.ts](../../test/gaps.test.ts), or add the place to the file that has the cause already.

Six places in Sentry are about the tokens of a search or a formula. Start there, because they may have one cause.
