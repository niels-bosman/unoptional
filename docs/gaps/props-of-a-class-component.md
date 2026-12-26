# Props of a class component

Test: `props of a class component` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'does not find yet'. The same code without the cause is under 'reports the same code without'.

Costs: not measured, because the checker never reported it.

## What it misses

`Component<{ size?: number }>` is a type that is given to a class of a library, so its fields are never reported.

## What must stay silent

A class component that is passed on as a value, or that is wrapped by a library. These tests guard it:

- `of a component passed to a router` in [test/react.test.ts](../../test/react.test.ts)
- `of a component stored in an object` in [test/react.test.ts](../../test/react.test.ts)

## Why it is silent now

- `out_of_type` in [evidence/places.rs](../../checker/src/evidence/places.rs) calls a type after `extends` unchecked.

## A way to fix it

Treat the first type of `Component` and `PureComponent` of React as the props of the class, as `out_of_declaration` does for a function.

Tried before: nothing yet.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
