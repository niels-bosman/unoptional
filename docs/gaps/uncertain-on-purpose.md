# Uncertain on purpose

**Do not fix these.** The checker is silent about them because nobody can know, from the code alone, whether the value is always there. A report would be a guess.

Costs: 134 of the 256 findings that the last round of fixes took away.

- **Data from outside**: `JSON.parse`, local storage, a database, an answer of an API, also when the code names a type for it, as in `sendApiRequest<AnalyticsResponse>(url)`. The type is a promise that nobody checks.
  - supabase: `apps/studio/components/interfaces/Auth/OAuthApps/oauthApps.utils.ts:16`, `registrationTypes`, from local storage
  - formbricks: `apps/web/modules/ee/analysis/charts/lib/chart-display.ts:101`, `config`, from an API
- **Functions that nobody calls** (9). Nothing proves what they get.
  - vscode: `extensions/copilot/src/util/vs/editor/common/core/wordHelper.ts:54`, `wordDefinition`
  - grafana: `public/app/features/actions/ActionEditor.tsx:40`, `showOneClick`
- **Classes and functions that something without types makes or calls** (4), such as dependency injection, a command that is registered by name, or a chart that a script renders.
  - vscode: `src/vs/workbench/contrib/terminal/browser/terminalActions.ts:1970`, `instance`
  - sentry: `static/app/chartcuterie/metricChartOption.tsx:432`, `response`
- **A `?.`, `!` or check for null that the type calls needless.** Somebody wrote it because the value was missing once.
  - sentry: `static/app/views/insights/browser/webVitals/navigationType/settings.tsx:204`, `filters`
  - outline: `app/components/Sidebar/hooks/useCollectionDocuments.ts:7`, `collection`
- **Defaults that only a test needs** (13). Without the default, the test gets another answer.
  - grafana: `packages/grafana-data/src/dataframe/StreamingDataFrame.ts:549`, `deltaIdx`
- **`createContext(null as any)`** (2). The value is there only when a parent provides it.
- **Packages that are not installed or built.** Their types are unknown, so everything that they give is too.

## Tried before

Also doubting a value because another function has a needless `?.` on the same field. It took away about 30 findings that were right, so only a `?.` on the way to the value counts.
