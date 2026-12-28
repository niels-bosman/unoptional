# How often it is wrong

We ran version 0.6.1 on 12 open-source projects that we never used to improve the rules, and read 300 of its 1,255 findings.

| Verdict | Findings |
| ------- | -------- |
| Right   | 297      |
| Wrong   | 2        |
| Unclear | 1        |

So 0.7% was wrong. With a sample of this size, the real share is most likely between 0.1% and 2.4%.

**`| null` is the weak spot.** Both wrong findings advise to remove a `| null`. So we also read the other 58 findings of that kind: 3 of all 75 are wrong, which is 4%. In the sample, none of the 283 others was wrong.

## What was wrong

"Right" means that every place gives the value, followed back past the types to where it is made. All these wrong ones have the same cause: a library makes the `null`, and no type in the project says so.

- **Hoppscotch**, [`err` of `formatErrorMessage`](https://github.com/hoppscotch/hoppscotch/blob/f690151d3f262c97305f87ddf141c6c39699b21e/packages/hoppscotch-common/src/App.vue#L31). Browsers give `window.onerror` a `null`, where the type says `error?: Error`. No longer reported.
- **Bluesky**, [`mimeType` of `extFromMime`](https://github.com/bluesky-social/social-app/blob/946700f30a6fcb239e477a9f5eaf3aeffff344b5/src/lib/media/manip.ts#L423). On a phone, `expo-file-system` gives `null` for a file of an unknown type, where its type says `string`. See [the gap](gaps/wrong-report-null-that-the-type-of-a-library-does-not-mention.md).
- **Trigger.dev**, [`name` of `JsxNode`](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/docs/lib/remark-deploy-example.ts#L50), not in the sample. The parser of the docs gives `null` for `<>…</>`, and a cast hides that. No page of theirs has one today. No longer reported.

The unclear one is [`attributes` of `findCoreAttributeClash`](https://github.com/directus/directus/blob/7ef25318fc81c6d713b03e8ba2cc78ee1989facf/app/src/rich-text/validate.ts#L220) in Directus. The value comes from extensions that other people write, maybe in plain JavaScript. None in the repository leaves it out.

Later we found one more in Logto, outside these findings: a value that is left out on a line with `// @ts-expect-error`. That is no longer reported either.

## What is better since 0.6.1

A finding that rests on the types of a package can now be [an optional to check](how-it-works.md#optionals-to-check): a warning that `--fix` leaves alone. That rule was made with other projects than these. In the same 300 findings it gives:

| Report  | Findings | Right | Wrong | Unclear |
| ------- | -------- | ----- | ----- | ------- |
| Error   | 277      | 276   | 1     | 0       |
| Warning | 23       | 21    | 1     | 1       |

So 0.4% of the errors was wrong, most likely between 0.01% and 2%. That one is Hoppscotch, and we fixed it and Trigger.dev after that. A rule that is made for a project says nothing about the next one, so we do not count that here.

## What 0.8.0 adds

0.8.0 finds a field that an object already has before it gets the type, and it sees calls between projects that refer to each other. In the same 12 projects it reports 66 things that 0.7.0 did not. AI agents read all of them:

| Report  | Findings | Right | Wrong |
| ------- | -------- | ----- | ----- |
| Error   | 53       | 53    | 0     |
| Warning | 13       | 12    | 1     |

The wrong one is [`team` of `SlackAccessResultLike`](https://github.com/triggerdotdev/trigger.dev/blob/33ff850594f22d5bb0303c45cc9a5be500c6e039/apps/webapp/app/models/slackOAuthResultLog.ts#L5) in Trigger.dev. Slack sends `null` when an app is installed for a whole organization, and the types of its package do not say so. The report is a warning that names that package, so `--fix` leaves it alone.

We also ran `--fix` again on Bluesky, Jellyfin, tldraw, Umami and Vue. It made 256 fixes. All 23,452 tests gave the same result before and after, and there was no new type error.

## The projects

| Project                                                                                                   | Kind                        | Findings | Read |
| --------------------------------------------------------------------------------------------------------- | --------------------------- | -------- | ---- |
| [Bluesky](https://github.com/bluesky-social/social-app/tree/946700f30a6fcb239e477a9f5eaf3aeffff344b5)     | React Native app            | 71       | 31   |
| [Directus](https://github.com/directus/directus/tree/7ef25318fc81c6d713b03e8ba2cc78ee1989facf)            | server and Vue app          | 19       | 19   |
| [Documenso](https://github.com/documenso/documenso/tree/1af80278910157ec04783552cfeafd2ce017fbad)         | monorepo, React and server  | 154      | 32   |
| [Hoppscotch](https://github.com/hoppscotch/hoppscotch/tree/f690151d3f262c97305f87ddf141c6c39699b21e)      | monorepo, Vue and server    | 60       | 31   |
| [Jellyfin](https://github.com/jellyfin/jellyfin-web/tree/3f312646a9728348749fe448cfd371e8e0a1352c)        | React app, half JavaScript  | 67       | 31   |
| [Logto](https://github.com/logto-io/logto/tree/8768ff2b08f23bf2fdb340176f21d292536120b6)                  | monorepo, server and React  | 26       | 26   |
| [Misskey](https://github.com/misskey-dev/misskey/tree/47f2f6348930485ee41977a70073bb6b0ba1560a)           | server and Vue app          | 69       | 31   |
| [tldraw](https://github.com/tldraw/tldraw/tree/4ef85f2787670b6eaaf5e4f94786dac1bac9bd93)                  | monorepo of React libraries | 70       | 31   |
| [Trigger.dev](https://github.com/triggerdotdev/trigger.dev/tree/33ff850594f22d5bb0303c45cc9a5be500c6e039) | monorepo, server and React  | 682      | 31   |
| [TypeORM](https://github.com/typeorm/typeorm/tree/a68efbacdfceca3f2b76ffcbdf7de7c1ab8b09a5)               | library                     | 4        | 4    |
| [Umami](https://github.com/umami-software/umami/tree/71b7be542490e6b7b342e4cf6873af592fbc1833)            | Next.js app                 | 22       | 22   |
| [Vue](https://github.com/vuejs/core/tree/2f58b13776679d67f1de87f45e148d72ea73ef9e)                        | library                     | 11       | 11   |

## What `--fix` did

In eight of these projects we ran the type check and the tests, then `--fix` of 0.6.1, then both again. No test got a different result, and no type check a new error.

| Project    | Fixes | Files | Tests that pass, before and after | Tests that fail, before and after |
| ---------- | ----- | ----- | --------------------------------- | --------------------------------- |
| Bluesky    | 78    | 58    | 4,061                             | 0                                 |
| Directus   | 25    | 20    | 2,981                             | 9                                 |
| Hoppscotch | 71    | 45    | 4,178                             | 66                                |
| Jellyfin   | 67    | 51    | 236                               | 0                                 |
| Logto      | 39    | 33    | 9,116                             | 4                                 |
| tldraw     | 81    | 55    | 13,055                            | 0                                 |
| Umami      | 22    | 18    | 1,559                             | 0                                 |
| Vue        | 9     | 9     | 4,502                             | 0                                 |

- The tests that fail also fail without `--fix`, with the same error. Our copies miss something that they need, such as built packages or a `localStorage`. The types of Directus, Logto and Hoppscotch had errors before for the same kind of reason, and `--fix` added none.
- Removing a `?` or a `| null` changes nothing when the code runs, so tests cannot show that such a finding is wrong. Removing a default can. We followed all 72 defaults that `--fix` removed to the places that give the value. 71 are never needed, and the other is the unclear one above.
- We did not run the tests that need a database or a browser.

## How to read these numbers

- We drew the findings in turns, one from each project, so that Trigger.dev does not decide the result. The 0.7% is therefore not the share in all 1,255 findings.
- AI agents did the reading, with the same instructions for each. One of them checked the wrong and unclear ones again, and about 20 of the others. For 50 findings that were called right, another agent that did not know the verdict agreed on all 50. Nobody from these projects confirmed anything.
- We installed the packages of each project, but did not build or generate code. The checker is silent about types that it cannot find, so on your computer it can report more. In Logto it was 39 instead of 26.
- This is about wrong reports. [The gaps](gaps/README.md) say what it misses.

## Do it again

```sh
npm run build:checker
node scripts/sample.ts > sample.tsv
```

This clones the projects of [scripts/unseen.ts](../scripts/unseen.ts) into `test/open-source/.cache`, checks them, and prints the same 300 findings as long as the rules are the same. The first run downloads about 18 GB. For a new measurement, change `SEED` in [scripts/sample.ts](../scripts/sample.ts). Once a rule is changed because of a project here, that project no longer counts as unseen: replace it.
