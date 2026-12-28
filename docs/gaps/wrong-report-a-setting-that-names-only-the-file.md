# Wrong report: a setting that names only the file

**This one is reported and should not be.**

Test, in [test/wrong-reports.test.ts](../../test/wrong-reports.test.ts): `a function in a file that a setting names`

Costs: we know of none in a real codebase, only examples we made up. `--fix` breaks those: a default goes away, and then the platform leaves the value out.

## What goes wrong

A platform often calls a function with its own arguments. When a setting names the file and the function, as in `handler: src/handler.main`, the checker stays silent. But some settings name only the file, and the platform knows which export to call:

- `"functions": { "api/hello.ts": {} }` in `vercel.json`, which calls the default export.
- `entry: 'src/handler.ts'` in a stack of the AWS CDK, which calls `handler`.

The same happens when the name is there but the file is not, as in `--entry-point=pad` of `gcloud`, when a script in `package.json` imports the file, and when `index.handler` names a file that only has `export * from './pad'`.

## Why

`exports_named_in` in [evidence/handlers.rs](../../checker/src/evidence/handlers.rs) looks for the name of a file, a dot, and the name of one of its exports.

## A way to fix it

Not by opening every file that a setting names. Lists of files are settings too, such as `eslint-suppressions.json`. In Grafana, Sentry, Supabase and VS Code, 173 of 4133 findings are in a file that a setting names. For 159 of those, it is one of two such lists.

Start with the default export and `handler` of such a file, leave out the settings that only list files, and measure that again.

## When it is done

The test moves to [test/outside-typescript.test.ts](../../test/outside-typescript.test.ts). Then see [the steps for every gap](README.md#when-a-gap-is-closed).
