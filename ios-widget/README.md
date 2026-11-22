# The lock-screen Live Activity layout

`LiveActivityView.swift` here is Turtle's copy of expo-live-activity's widget
view. Two things differ from the library's, and nothing else:

- the pomodoro **countdown** is in the header row at 64 pt, bold, compressed
  width — it used to be the caption label under the progress bar, bottom-left,
  which is the least prominent spot on the card for the one number the card
  exists to show;
- while a timer is running there is **no progress bar**. The countdown is the
  card, and a bar under it printed the same number again in a caption nobody
  reads at arm's length. The `progress` case (the done card) keeps the
  library's plain bar.

The compressed width is the "stretched upward" look of the iPhone Lock
Screen clock: SF Pro's compressed width narrows each glyph while the cap
height holds. It is a WIDTH, not a separate typeface — and it is why the
`design: .rounded` this once carried had to go, since SF Pro Rounded ships
no compressed width and asking for both silently drops the compression.

Everything else in the file is the library's, untouched, so a version bump is a
re-diff rather than a rewrite.

## Why it lives here

The library's config plugin copies its own `ios-files/` into
`ios/LiveActivity/` on every prebuild and takes no option for a different
source. So an edit in `node_modules` dies at the next install, and one in
`ios/` dies at the next prebuild. `plugins/withTurtleLiveActivity.js` — which
IS registered in `app.json`, immediately after `expo-live-activity` — writes
this file over the copied one as a `finalized` mod, the one phase guaranteed to
run after the library's `xcodeproj` copy. That plugin's header has the whole
story, including why `withDangerousMod` silently lost that race for two months
and the layout never shipped.

## It only reaches a phone through a BUILD

The layout is native: an OTA update cannot change a pixel of it. The COLOURS
can — those are attributes sent with `startActivity` from
`services/liveActivity.js` — but everything in this file needs

    npx eas-cli build --profile preview --platform ios

`preview` because that is the channel the installed app takes its updates from
(the pond's log says `preview*`), so the build stays on the OTA line it is on.

**This file is NOT part of the runtime fingerprint.** Only
`plugins/withTurtleLiveActivity.js` and the library's own `ios/` directory are
— check with `npx expo-updates fingerprint:generate --platform ios` — so
editing the layout does not move the runtime. The new build keeps the same one,
and every OTA already published still applies to it. The flip side: nothing
about the runtime tells you whether a phone has the new LAYOUT. The build
number in Settings → App version does.

## 2026-11-21: the card that drew nothing

The first build that ever compiled this file in put a BLANK card on the Lock
Screen — system chrome (the rounded container, in the background colour we send
as an attribute) with no content at all, not even the static title. The colour
hypothesis was killed by shipping colours: the card went near-black and stayed
empty, which is what proved the content side was missing rather than invisible.

Two things in this file were asking SwiftUI for something it could not settle,
and a widget whose layout does not settle is not drawn small — it is not drawn:

1. the countdown carried `.fixedSize(horizontal: true)` **and**
   `.minimumScaleFactor(0.5)` — "never compress me" and "shrink to fit" — in an
   HStack whose other child holds `layoutPriority(1)`;
2. the bar was `ProgressView(timerInterval:)` with `EmptyView()` for both of
   its labels.

Both are gone. If the card comes back, re-add them ONE at a time rather than
assuming which it was.
