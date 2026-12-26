# A guard that filter gets

Test: `a guard that filter gets` in [test/gaps.test.ts](../../test/gaps.test.ts), under 'stays silent without need because of'. The same code without the cause is under 'reports the same code without'.

Costs: 4 findings.

## What it misses

`filter((one): one is Shop => !!one)` only takes out what is missing. The checker wants proof of the whole `Shop`.

## What must stay silent

A guard that claims more than it checks. These tests guard it:

- `because it checks nothing` in [test/guards.test.ts](../../test/guards.test.ts)
- `because it only checks for null` in [test/guards.test.ts](../../test/guards.test.ts)
- `when a type guard claims it` in [test/fields.test.ts](../../test/fields.test.ts)

## Why it is silent now

- `really_checks` in [evidence/claimed.rs](../../checker/src/evidence/claimed.rs) asks whether the guard proves the claimed type.

## Where it shows

- formbricks: `packages/js-core/src/lib/survey/language.ts:36`, `requested` (`| null` and `| undefined`)
- posthog: `products/mobile/src/lib/secureStorage.ts:73`, `saved` (`| null`)
- posthog: `products/mobile/src/model/adapters/funnel.ts:16`, `step` (`| undefined`)

## A way to fix it

Compare the claimed type with the type that the parameter has once `null` and `undefined` are taken off. When they are equal, a check that the value is there is enough.

Tried before: nothing yet. A guard without a claim, `filter(one => !!one)`, works, because TypeScript then writes the claim itself.

## When it is done

See [the steps for every gap](README.md#when-a-gap-is-closed).
