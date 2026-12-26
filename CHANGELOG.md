# Changelog

## [0.7.0](https://github.com/niels-bosman/unoptional/compare/v0.6.1...v0.7.0) (2026-12-26)


### Features

* ask to check a finding that rests on the types of a package ([#33](https://github.com/niels-bosman/unoptional/issues/33)) ([be26f7a](https://github.com/niels-bosman/unoptional/commit/be26f7a6eebd0aa5befbe66700c5f2c6be278cde))
* remove the checks that --fix makes useless ([#34](https://github.com/niels-bosman/unoptional/issues/34)) ([f3d648b](https://github.com/niels-bosman/unoptional/commit/f3d648b819ad0ef909a4ce4d386eac8235196fdd))
* work through accepted findings one folder at a time ([#36](https://github.com/niels-bosman/unoptional/issues/36)) ([48d118a](https://github.com/niels-bosman/unoptional/commit/48d118ad56b2dc66f75ad39979f16b63b1a6e238))


### Bug Fixes

* ask to check a value that a longer condition tests ([#38](https://github.com/niels-bosman/unoptional/issues/38)) ([ce9dae9](https://github.com/niels-bosman/unoptional/commit/ce9dae9e633abbb6e598a279e56bd7fe75f2a030))

## [0.6.1](https://github.com/niels-bosman/unoptional/compare/v0.6.0...v0.6.1) (2026-12-26)


### Bug Fixes

* stay silent when a value may be missing after all ([#30](https://github.com/niels-bosman/unoptional/issues/30)) ([b565f6e](https://github.com/niels-bosman/unoptional/commit/b565f6e834275baf5579075cb2e2e54b8bb48bbd))

## [0.6.0](https://github.com/niels-bosman/unoptional/compare/v0.5.0...v0.6.0) (2026-12-25)


### Features

* report `| null` and `| undefined` that nobody passes, and warn about optionals that only tests need ([#26](https://github.com/niels-bosman/unoptional/issues/26)) ([05be4e4](https://github.com/niels-bosman/unoptional/commit/05be4e4f51a4ad1554edf23ccf98b4929724ad1c))


### Bug Fixes

* stay silent about values from an object without a type ([#29](https://github.com/niels-bosman/unoptional/issues/29)) ([bf04381](https://github.com/niels-bosman/unoptional/commit/bf043813b78dae20563cb509921c9f9beea604b0))


### Performance Improvements

* check a full project up to 1.6x faster, with the same findings ([#28](https://github.com/niels-bosman/unoptional/issues/28)) ([066523d](https://github.com/niels-bosman/unoptional/commit/066523d1ed2cc3221c9e2a0a3553ae4701ecdbf7))

## [0.5.0](https://github.com/niels-bosman/unoptional/compare/v0.4.1...v0.5.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* `--json` prints `{ summary, findings }` instead of a list. The option `runExternalCode` of `findUnnecessaryOptionals` is gone.

### Features

* check Vue projects without --runExternalCode ([#23](https://github.com/niels-bosman/unoptional/issues/23)) ([d124ae7](https://github.com/niels-bosman/unoptional/commit/d124ae71d55fd720ec5553678e98e26a5d2d59f2))
* report like ESLint, with who owns and who passes each value ([#25](https://github.com/niels-bosman/unoptional/issues/25)) ([d386c79](https://github.com/niels-bosman/unoptional/commit/d386c793b9305cb19a1f56179e44271c0caf1a32))

## [0.4.1](https://github.com/niels-bosman/unoptional/compare/v0.4.0...v0.4.1) (2026-12-25)


### Continuous Integration

* release without waiting for Apple Silicon ([#20](https://github.com/niels-bosman/unoptional/issues/20)) ([1d6e0c3](https://github.com/niels-bosman/unoptional/commit/1d6e0c339cb8dd799c7c22068673286e600f7dae))

## [0.4.0](https://github.com/niels-bosman/unoptional/compare/v0.3.0...v0.4.0) (2026-12-25)


### Features

* check again only what changed since the last run ([#16](https://github.com/niels-bosman/unoptional/issues/16)) ([1374bcf](https://github.com/niels-bosman/unoptional/commit/1374bcf52e0606403cad57978222cc21e4672928))

## [0.3.0](https://github.com/niels-bosman/unoptional/compare/v0.2.0...v0.3.0) (2026-12-24)


### Features

* report and fix only the files and folders that are named ([4fa00f5](https://github.com/niels-bosman/unoptional/commit/4fa00f5ee047dc82495dab21d92363a87e377bc1))


### Performance Improvements

* download only the checker for your own system ([0b8cc09](https://github.com/niels-bosman/unoptional/commit/0b8cc09988749ede1e5bd3fd9fdbb3f51c31773a))

## [0.2.0](https://github.com/niels-bosman/unoptional/compare/v0.1.0...v0.2.0) (2026-12-24)


### ⚠ BREAKING CHANGES

* `--compiler` and the option `compiler` are gone. Systems other than macOS, Linux and Windows are no longer supported.

### Features

* check only with the program in Rust, also on Windows ([#11](https://github.com/niels-bosman/unoptional/issues/11)) ([f99740f](https://github.com/niels-bosman/unoptional/commit/f99740fb84c6530c247f50e102074ada657be715))
* find more optionals in real codebases, with fewer wrong reports ([#12](https://github.com/niels-bosman/unoptional/issues/12)) ([d14b4fb](https://github.com/niels-bosman/unoptional/commit/d14b4fbe7f08871d0cfb69b31de8ae7df7139be9))
* find more optionals natively, with fewer wrong reports ([#9](https://github.com/niels-bosman/unoptional/issues/9)) ([e0645d9](https://github.com/niels-bosman/unoptional/commit/e0645d9e21d12a1169c78d1934411209d3e76d9c))


### Bug Fixes

* check a repository with a folder that is named like a source file ([e19b52a](https://github.com/niels-bosman/unoptional/commit/e19b52aa58eae2e343d83e8d01ab96b96365572a))
* check projects that import JSON ([e19b52a](https://github.com/niels-bosman/unoptional/commit/e19b52aa58eae2e343d83e8d01ab96b96365572a))
* see dynamic imports in a checkout below a hidden folder ([e19b52a](https://github.com/niels-bosman/unoptional/commit/e19b52aa58eae2e343d83e8d01ab96b96365572a))
* stay silent about what a Vue template in another file may use ([e19b52a](https://github.com/niels-bosman/unoptional/commit/e19b52aa58eae2e343d83e8d01ab96b96365572a))
* write the command path the way npm expects ([3410fb9](https://github.com/niels-bosman/unoptional/commit/3410fb9030587191519a8aa5e4319a76fea8c5bc))


### Performance Improvements

* ask TypeScript only about what can still be reported ([#5](https://github.com/niels-bosman/unoptional/issues/5)) ([e172e38](https://github.com/niels-bosman/unoptional/commit/e172e3846fc33532a85234d4029c20a55258baa4))
* check only what a change can reach ([#4](https://github.com/niels-bosman/unoptional/issues/4)) ([774708f](https://github.com/niels-bosman/unoptional/commit/774708fa99ee2d6046c71f3bfc8621965003a64e))
* check only what a change can really affect ([#13](https://github.com/niels-bosman/unoptional/issues/13)) ([535a1cc](https://github.com/niels-bosman/unoptional/commit/535a1ccee93300709536ffc1a5078f0ea9f9777b))
* check with a native program on macOS and Linux ([#7](https://github.com/niels-bosman/unoptional/issues/7)) ([e19b52a](https://github.com/niels-bosman/unoptional/commit/e19b52aa58eae2e343d83e8d01ab96b96365572a))
* use less memory and check large monorepos faster ([#8](https://github.com/niels-bosman/unoptional/issues/8)) ([0c0303f](https://github.com/niels-bosman/unoptional/commit/0c0303f595e6cb79441cf90fb9dd335442a3eb0d))
