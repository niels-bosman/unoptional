# unoptional

Finds optional parameters, props and fields that every caller already supplies.

```ts
type Options = { width: number; height?: number }

const area = ({ width, height = 1 }: Options) => width * height

area({ width: 2, height: 3 })
area({ width: 4, height: 5 })
```

```
src/area.ts:1:33  field `height` can be required: both places pass it

Found 1 unnecessary optional.
```

Nobody leaves out `height`, so the `?` and the default only hide mistakes. Make it required, and TypeScript warns the next caller who forgets it.

It checks function, constructor and private method parameters, React and Vue props, and the fields of interfaces and type aliases. With `--schemas` it also checks TypeBox, Zod and Valibot properties.

## Usage

The package is not on npm yet. From a clone:

```sh
npm install && npm run build && npm link
cd ../your-project && unoptional
```

It needs Node 22.18 or newer. Your project can use any version of TypeScript, because unoptional brings its own.

```
unoptional [tsconfig.json …] [options]

  --schemas            Also check optional properties of TypeBox, Zod and Valibot schemas
  --runExternalCode    Let content mappers from your dependencies run (needed for Vue)
  --compiler <name>    typescript (default) or tsrs
  --json               Print the findings as JSON
```

It exits with 0 when it finds nothing, 1 when it finds something, and 2 when it cannot run.

Without arguments it reads every `tsconfig.json` in the folder. If you name one, the rest of a monorepo counts as unknown code, so run it from the root when packages use each other.

To keep an optional, put `unoptional-ignore` in a comment on the same line or the line above.

### Vue

TypeScript 7 reads `.vue` files through a content mapper. Add one to your `tsconfig.json` and pass `--runExternalCode`, because a mapper is code from your dependencies:

```json
{ "contentMappers": [{ "package": "@vue/content-mapper", "extensions": [".vue"] }] }
```

`@chatium/vue-ts-mapper-rs` works too.

### Speed

Expect a few times as long as a type check. A small app takes about a second. A large monorepo is spread over several threads, and can take a minute or more.

`--compiler tsrs` uses the Rust port of the compiler. It gives the same findings in less time, about a third less in our measurements. Install `tsrs` in your project for that.

### From code

```ts
import { findUnnecessaryOptionals } from 'unoptional'

const findings = await findUnnecessaryOptionals({ root: process.cwd() })
```

TypeScript's API does not run in Bun, so use Node for this.

## How it decides

An optional is reported only when all of this holds:

1. Production code supplies it in at least one place. Tests do not count.
2. No place leaves it out or passes something that can be `undefined`. Here, tests do count. Every project is read in strict mode, so `list[0]` can be `undefined` even if your own settings say otherwise.
3. No caller can be hidden. See below.
4. TypeScript accepts all reported optionals as required, tried in memory. Your files are never changed.

## What it does not report

Silence is not proof that an optional is needed. When unoptional cannot see every caller, it says nothing:

- **Unchecked data:** a type that is filled by `JSON.parse`, `any`, `as`, a type guard, a library's generic, or code under `@ts-ignore`, and every type inside it.
- **Hidden callers:** functions passed around as a value (`items.map(format)`), decorated classes, pages rendered by a router, and modules loaded as a whole through `import()`, `import.meta.glob` or `import * as`.
- **Other people's code:** exports of a package without `"private": true`, and names used in files that no tsconfig covers.
- **Public methods and functions inside objects:** an interface or a base class can call them.
- **Overloads and function types.**

### Known limits

- `import(name)` with only a variable is not followed. ``import(`./pages/${name}.ts`)`` is.
- Values that contradict their type can fool it, for example from a wrong `.d.ts` file.
- A published HTTP route is only as safe as its schema. `--schemas` cannot see clients outside the repository, so treat those findings as questions.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
