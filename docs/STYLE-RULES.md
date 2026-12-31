# Turtle mobile — styling rules

These are the rules every new or changed screen, sheet, bar and button follows. They exist because the
same handful of mistakes kept coming back: dark-on-dark chips, labels running past the edge of a card,
tap targets too small to hit, sheets that fight the keyboard. Enforced by the `turtle-style-rules`
repo skill (loaded before any UI work) and by review.

## 1. Contrast: a surface is either white-on-black or black-on-white

- Every surface declares which it is. On a **white-on-black** surface (the photo viewer, its chrome
  and sheets, anything over media) text is `#fff` at 100 / 70 / 45 % opacity for primary / secondary /
  muted, and interactive pills INVERT: white fill, black text. On a **black-on-white / themed** surface
  use the theme tokens (`textPrimary`, `textSecondary`, `textMuted`, `surface`, `border`, `primary`);
  pills are `primary` fill with `background` text.
- Never a "slightly different dark on dark" element. A chip, badge or button must contrast with its
  card: minimum 4.5:1 for body text, 3:1 for ≥18pt text and for icon-only controls.
- Text over a photo or video always sits on a scrim (gradient band, blurred card, or `rgba(0,0,0,.55)`)
  and carries a text shadow. Never bare white on an unknown picture.
- The mobile theme has no `accentPrimary`; use `primary`, `accentInfo`, `accentSuccess`. An undefined
  token renders black on black.
- THE HIGHLIGHT COLOUR IS THE USER'S (Settings → Appearance: nine presets, plus a custom colour mixed
  in `components/AccentColorPicker`). Anything that says **active / selected / today / the app's own
  key** takes `theme.colors.accent` — the week strip's day pill, the calendar's today hatch, the date
  picker's selected day, a switch that is ON, a ticked option, the Notes compose key, a filter panel's
  Done key. Never a literal hex standing in for it: the week pill was `WEEK_SELECT_BG = '#F5A623'`, so
  the planner stayed amber whatever had been chosen, and that one mark is what made the whole setting
  feel like a decoration. STATE colours are NOT the accent and must not follow it — `accentSuccess` for
  done / online, `accentError` for late, the focus timer's red, a board's own colour.
  - ANYTHING DRAWN ON AN ACCENT FILL IS INKED AGAINST IT: `inkOn(color)` from `utils/accentColor`,
    never `'#fff'` and never `theme.colors.background` (the page is near-white in light mode). A fixed
    white is correct for every saturated preset and invisible on the light pink — five buttons, two
    Done keys, a chat bubble and the dock's own glyph shipped exactly that. `inkOn` is ONE definition,
    shared with the board palette (`boardColors` re-exports it): white, or the near-black `#1F2024`,
    whichever actually contrasts. The dark ink is not `#000000` on purpose — pure black
    out-contrasts white on a mid-tone fill and would put black type on a violet.
  - A TINT is not a fill: `accentInfo + '2E'` under ordinary ink is how an active chip works, and it
    needs no derived ink.
  - Pinned by `utils/__tests__/accentReach.scan.test.js` (no literal hex named as a selection colour;
    no accent fill paired with a fixed white ink) and `screens/TasksScreen/components/__tests__/weekSelectAccent.test.js`.
- Frosted surfaces over media: `expo-blur` `BlurView` (`tint="dark"`, `intensity` 45–60,
  `experimentalBlurMethod="dimezisBlurView"` for Android) under an `rgba(10,10,12,.5–.6)` tint so
  white text stays legible whatever is behind it.

- THE LIGHT PAGE IS OFF-WHITE (#F5F3EF), not #FFFFFF. A pure-white page is a lightbox: it is the
  brightest thing the screen can make, so every surface on it can only be darker and the eye has
  nowhere to rest. Warm by a couple of points of red and green over blue — not a colour anyone can
  name, but the difference between "paper" and "grey". The ramp keeps its DIRECTION (surfaces step
  DOWN from the page, same distance between rungs, re-based warm); inverting it so cards are white
  on a darker page is a different design system and none of the `depth()` shadows are tuned for it.
  - …with ONE rung the other way: **`surfaceRaised`**, added 2026-12-30 for the photo vault's board
    panels ("make them lighter than the backdrop"). A descending ramp means a light-mode panel can
    only ever be DARKER than what carries it, so nothing can actually be raised off the page — only
    `depth()`'s shadow implying it was. One step up, the same warmth, still short of #FFFFFF, and
    `themeWarmth.test` pins all three. It is a RUNG, not a licence to invert the ramp: the bullet
    above still stands for every other surface, and reaching for this one on a column of ordinary
    rows gets you the lightbox it warns about.
- A SEPARATOR IS TWO LINES, a point each (`RULE_W`) — `insetRule(theme)` / `ridgeRule(theme)` from
  `utils/surfaceDepth`, spread onto a View of its own (they bring no height; the borders ARE the
  line). A shadow with a highlight beneath it is a GROOVE and reads as a cut; reverse the pair and
  it is a RIDGE and reads as an edge standing proud. One line can only ever be a line drawn ON the
  page; two are a line cut INTO it.
  - WHICH ONE: a groove SEPARATES — two things either side of a score, which is every TAB HEADER
    (Planner, Notes, Library, Chat all carry the same one). A ridge is the TOP EDGE of something — the
    lip a row sits on, like the Inbox's written lines. Used the wrong way round both still draw and
    the page quietly stops making sense.
  - NOT hairlines: at 0.33pt the pair sits a third of a point apart and most renderers resolve them
    into one grey smudge, which is the very thing having two of them avoids.
  - Needs the off-white page — a white highlight has nowhere to go on #FFFFFF. Dark mode gets the
    plain single line, for the same reason `depth()` gives it nothing.
- DEPTH, light mode only — `utils/surfaceDepth`. The light theme is an off-white page carrying
  near-white surfaces split by a 10 %-black hairline: flat, a card and the page on one plane
  with a line between them. Every surface that paints a fill spreads `...depth(theme, LEVEL)` after it.
  Four levels — `control` (chips, pills, keys, inputs: one point of lift, barely there), `card` (the
  default: cards, panels, rows, tiles, sections), `raised` (menus, autocompletes, banners, floating
  keys), `overlay` (sheets and modals). The shadow is used as a GRADIENT: low opacity over a wide
  radius, so it reads as a soft falloff rather than a drawn edge — if you can point at the shadow it is
  too strong. Colour is a blue-black (#0B1220), because a neutral black greys the pixels under it on a
  white page and reads as dirt.
  DARK MODE GETS NOTHING: `depth()` returns `{}` there, so the spread is safe to write unconditionally.
  A black shadow behind a near-black card on a black page is invisible, costs a layer per element, and
  Android's `elevation` draws a muddy halo instead. Dark mode takes its depth from TONE — surfaces
  stepping up the elevation ladder, inset cards lit along the top edge.
  EXCEPT the INSET TASK CARDS (`cardPalette`, anything drawn from `pal.*`): they keep no drop shadow in
  either mode, per the rule above — they are recesses lit from the top edge, and a drop shadow turns
  them back into slabs. A shadow also needs an opaque background to cast from, so never put one on a
  transparent view. Values pinned by `utils/__tests__/surfaceDepth.test.js`.

- TASK CARDS are INSET DARK panels (`screens/TasksScreen/utils/cardPalette.js`) in BOTH modes: charcoal, never
  pitch black (light page: #1F2024; dark page: #17171A, a step above the black), white title, lighter captions,
  radius 16, a hairline rim a touch lighter than the panel with the TOP edge lit a little more (`edge` /
  `edgeTop`) — the light catching a recess. No drop shadow. Inside:
  bold value, muted caption, small icon TILE (`tile`) — the Teenage-Engineering / Scandinavian read of the
  reference tile. Everything drawn inside the card (badges, sub-lines, progress tracks, inline inputs) takes
  its colour from that palette, never from the theme's page tokens. Every task row's LEFT EDGE is a TIME column
  (14 / 500, secondary ink, 62 pt + 12 pt gap: "07:00 PM", a dash when untimed) — no rail, no dot, no connector;
  the COMPLETION RING sits INSIDE the card, overlaid on its right edge and vertically centred (22 pt; done =
  filled with the card's text colour + a check in the card colour, not done = a 1.5 pt ring in the text colour);
  the card reserves 46 pt on the right for it.

- A TASK LIST NEVER DRAWS ON THE PAGE. Every task row is an inset card, in both modes — the palette's
  `text` is WHITE, so a row that takes `insetCardPalette` colours while sitting on the page background is
  invisible on the light page (the Overview's board lists shipped that way: red icons and red dates
  visible, every title white on white). If a row reads from that palette it must also wear `pal.card`.
  Stacked task cards sit 8 pt apart, radius 14, title 15 / 600.
- SCHEDULE CARDS (the calendar's day panel, `TasksScreen/components/ScheduleCard`) are the one exception to
  the charcoal card: a planner page. EVERY card is `CARD_H`, a FIXED height —
  a one-line title leaves slack rather than making a shorter card — and a missing fact is drawn as a
  PLACEHOLDER ("No board", muted and italic: a stand-in, not a fact), never dropped. Fixing the CARD is
  what fixes the KEYS: they are cut from it (`KEY` = (CARD_H − `KEY_GAP`) / 2, so two keys and the gap
  ARE the card), which means every key in the app is the same size as every other one. They used to be
  measured per card, so a shorter card made smaller keys and a column had keys of three sizes —
  measuring could only ever chase the inconsistency.
  The keys are a THIN OUTLINE over LIGHT GREY with WHITE off the edges (`keySurface`): #E7E9ED under a
  1 pt `rgba(15,23,42,0.13)` border — 1, not a hairline, because at 0.33 pt the edge of a 56 pt key
  vanishes on a white page and the outline is the whole point — and two CROSSED linear gradients, white
  at both ends and transparent through the middle, one down the key and one across it, so the light
  comes in from all four sides and the grey only holds the centre. There is no radial mode in
  `expo-linear-gradient`; crossed linears are what read as one, and they compound at the corners, which
  is where an edge light is brightest anyway. `overflow: 'hidden'` keeps the sheen on the corner. The
  grey is deep enough that the gloss is visible — at #F5F6F7 the wash and the fill were the same colour
  and the key was an empty outline. On the DARK page the same shape is frosted rather than white
  (`rgba(255,255,255,0.09)` under a `0.20` rim, sheen at 0.26/0.16): a light grey key is fine on a white
  page and a headlight on a black one. The GLYPHS follow the surface — #0E9F6E / #E02424 on the pale
  key, #34D399 / #F87171 on the frosted one, since the lighter pair is tuned for near-black and goes
  washy on grey. DONE is the one key that is not quiet: it fills with the mint #34D399, takes a white
  check, drops the outline and drops the gloss (on the green the sheen only washes out the one colour
  on the row that is meant to carry). Both keys also take a FAINT wash of the card's own board colour
  over the grey (`tintOf(color, 0.16)` light / `0.24` dark, under the sheen), so a row reads as one
  object — a card with two keys — rather than a coloured card with neutral furniture parked beside it.
  Faint is the point: at the card's own 18 % they stopped being controls. A row with no board stays grey,
  and the two states already speaking in colour (a done key, a live one) take no tint. The keys have also
  been a charcoal slab — the loudest thing on the row — and the card's own wash, which was too quiet to
  read as a button at all.
  A RUNNING focus block stops being a start button and becomes the BLOCK: the circle turns the timer's
  red (`liveFill`), carries the minutes left with its unit ("15" + a quiet "m" — a bare number in a
  circle could be the block COUNT, which is the other number the card shows), and a press OPENS the
  running timer (`onOpenPomodoro`) instead of starting a second block on a task already being worked on.
  Its OUTLINE is the countdown: the static 1 pt edge goes transparent and a RADIAL arc takes its place
  (`KeyRing`), a full ring at the start and a sliver at the end, shortening clockwise from 12 o'clock
  over a faint `liveTrack` of the same red. Two rotating half-rings, NOT SVG — there is no
  `react-native-svg` in this project and a native module cannot ship over the air. A circular border
  paints each side over a 90° arc, so top + right coloured and the other two transparent is a half-ring;
  clipped to its own half of the circle it can be rotated out of view entirely. Clockwise from 12, an
  unrotated half spans −45°→135° and the right window shows 0°→180°, so `D − 135` leaves exactly D
  degrees on screen and `S + 45` does the same for the left (`KeyRingRotations`, exported because an arc
  anchored 90° out still grows and shrinks correctly and would pass any test that only watched it move).
  Everything is sized in points off `RING` = `KEY` − 2, the key's padding box: `borderRadius` takes no
  percentage, and a half sized any other way is a hair off the track it is eating. The countdown is
  `minutesLeft` — rounded up and never 0 while live, since a timer reading "0" for the last 59 seconds
  looks finished and invites that second start — re-read at whichever comes first of the next minute
  BOUNDARY (where the number changes, so it cannot drift) and `RING_STEP` (10 s, so the arc does not
  move in 14° jumps). Six renders a minute on ONE card is the whole cost: the pond keeps a single block
  in flight. The last of those timeouts is also what retires the live key, with no refetch involved.
  A task that has had focus before carries a small tally in its bottom row; one that has not says
  nothing. STARTING one writes BOTH stores — see `startPomodoroFor`: the chat command starts the pond's
  in-memory timer (what the Turtle tab draws) and `POST /pomodoro/start-task` writes the `task_pomodoros`
  row, which is the only one of the two that knows which task a timer belongs to and the only one
  `/pomodoros/active` and the tally can see. Writing just the first is why a running block showed a
  plain start key and the tally never moved. The TIME sits in a clear column on the LEFT ("08 AM" / "08:30 AM", 14 pt, medium,
  secondary ink, `TIME_COL_W` = 64 wide, RIGHT-aligned into the rule with a 10 pt inset, on the card's
  first line — ONE column with the hour rules drawn between the cards, which interleave with it in the
  timeline view, so `HOUR_LABEL_WIDTH` reads from the same constant and both are 11 / 500 / 0.2 tabular;
  the card's used to be 14 pt and left-aligned, which put it outside the hour labels in a bigger face); the card is a soft wash of the board colour (26 % — the
  panel is a dark surface in both app themes, see below; 18 % is the light-page wash the card still carries for
  any other caller, radius 18,
  no border, no shadow) with the title (16 / 600), the board name (13) and the range bottom-right —
  nothing else; the inspector holds the details. The DONE toggle is NOT in the card: it is a SQUARE key
  (`DONE_KEY` = 52, one number for width and height, radius 16) sitting to the RIGHT of the card, and
  the card — flex: 1 — simply takes what is left, which is what narrows it. It used to be a 22 pt ring
  in the card's top corner: under §3's 44 pt minimum, and near enough the title that a thumb aimed at
  one hit the other. UNDER it sits the second key, START POMODORO — the same 52 pt box taken all the way
  round to a CIRCLE (`POMODORO_KEY`). Same footprint so the column has one straight edge; only the
  corner radius says they are different kinds of thing — done is a state you set, a pomodoro is
  something you begin. A row draws only the keys it is given a handler for, and keeps the width of any
  it is not. The key column is sized from the card's MEASURED height (`keyFit`) so it ends exactly
  where the card ends — two fixed 52s plus their gap came to 112 and overhung a 100 pt card at both
  ends; under 44 the glyph shrinks but `hitSlop` keeps the target. TIMED rows use this same card: they were the Tasks tab's inset CHARCOAL panel, which made
  one list read as two — dark slabs above, planner cards below, for rows differing only in whether a
  time is set. The board colour that ran down the left edge is the card's wash now. Untimed rows keep the shape with "any time"
  in the time column. The compact schedule is a CONDENSED HOUR TIMELINE (`buildCondensedRows`): every hour
  from the first task to the last task's end has a row — the card on the hour a task starts (it stands for the
  hours it covers), a dashed rule with the hour label for a free hour, one "Nh free" row for a stretch longer
  than three free hours. An OPEN gap is a slice of the real timeline at the real scale (`GAP_HOUR_H` =
  `HOUR_HEIGHT`), and each hour in it is a SLOT: the BAND under that hour's rule, down to the
  next one. Tapping it opens the finder with that hour already pending (`minutesToTimeString` →
  `onOpenAddTaskAt`), so "nothing at 4" and "put something at 4" are one gesture, and the band lights
  under the finger — inset past the time gutter, so the times keep a clean edge. The rule sits at the
  TOP of the slot it names (`GAP_RULE_H` keeps that row a fixed height), and the highlight runs from THIS hour's
  line to the next one, so what lights is the hour itself. Offset by `GAP_LINE_Y` (half the rule row),
  not 0: the row centres its hairline, so anything placed against the row's top edge sits half a row
  above the line it means — which is what left the band hanging 9 pt high of its own hour. The + is the hour's hint, not the line's: right-aligned, vertically centred on the
  slot's own height, and `pointerEvents="none"` so it never eats the tap it is advertising. The press is
  `useTapOnly` (§3): a swipe that begins on a slot must neither light it nor create anything. At the old 26 pt the hours were a readout you could read but not aim at.
  The DAY'S ENDS are gaps too (`edge: 'start' | 'end'`, midnight → the first task and the last task →
  midnight), collapsed like any other, so every hour of the 24 is reachable — without them the only
  hours you could create into were the ones inside the span you already had something in. An empty day
  stays empty: two gaps around nothing is not an empty state. The panel header is the DESTINATION LINE (`utils/finderDestination`) in both states — at rest it says
  which day the list is showing, and while the finder is open it says where a new task will land:
  `TO-DO | Today · Thu, Sep 17`, with the kind in tertiary small caps. ONE composition, so opening the
  finder only changes the words. At REST the line is 18 / 600 / 0.2 secondary — the biggest type on the
  panel, a clear step up from the 15 it carried while it was also holding a board name, and DOWN from a
  22 that was loud enough to compete with the day it was naming. Under it sits a SECOND line at
  15 / 200 / 0.3 — thin, so it cannot read as a second header, but not the 13 it started at, which was
  fine print under an 18 pt line. That line carries the BOARD (the scope the list was filtered to) and
  then the shape of the day (`dayFacts`): `All · 5 tasks · 2 done`, or `all done` once nothing is left,
  or `nothing planned` on an empty day — a row of zeroes reads as a broken count rather than a clear
  day. NOT the timed count, the hours or the backlog: the strip under the week row already says
  "3 timed · 3h" and the Pending section carries its own count, and a subtitle repeating what is two rows
  below it is noise dressed as detail. What it adds is the day's TOTAL, which includes untimed tasks, and
  how much of it is behind you. A real board takes secondary ink; "All" and the figures take tertiary,
  because "all" is the absence of a destination rather than one worth pointing at and the counts sit
  behind the scope that produced them. The block keeps ONE accessibility label across both lines, facts
  included. The board used to sit INLINE and drop below only when it truncated — measured with
  `wasTruncated` against `onTextLayout`, latched once per line so it could not oscillate. Above 15 the
  line cannot hold three facts either way, so the measuring is gone. The finder's own line keeps all
  three inline at 15 (`finderDestinationCompact`): one line carrying three facts over a keyboard is all
  the room there is.
  Otherwise:
  it used to be a 26 / 700 title over a subtitle that swapped for a small-caps caption, which re-set the
  header in another typeface every time. No hint text, no count; its right column stacks
  the + key and, under it, a round search key. ADD + SEARCH are ONE FINDER field, hidden until the search key
  opens it: typing searches every task (tap opens, + re-adds a copy on this day) and a dashed "Create …" row
  heads the list when nothing carries that exact title (Return creates too). Tapping a task opens the
  TASK INSPECTOR SHEET (`TaskInspectorSheet` on ViewerSheet, dark): title + Done ring on top, then priority,
  When (date / time chips + quick keys), board keys, notes, subtasks, tags, Full editor · Delete — every
  field commits on its own.
  The panel FOLLOWS THE APP THEME — white on a light theme, the sheet's dark grey (#1C1C1E) on a dark one.
  It used to be its own white-on-black room in both, which was defensible while it covered the whole
  screen; it is a CARD now (it stops `SHEET_RAISED_GAP` = 12 pt below the screen header, which stays up),
  and a black card on a white page is a hole, not a card. Its SURFACE is the chat composer's FROST
  (`utils/frostedChat`, a top hairline only) at `SHEET_BLUR` = 100 — the composer's 85 is tuned for a bar
  over chat, and this is a full pane over a grid of SMALL TYPE, which is exactly what a blur has to
  destroy for a frost to read as a surface rather than a dirty window. Under it a translucent tint,
  `sheetFrost` — rgba(255,255,255,.90) light / rgba(28,28,30,.72) dark. Far higher alpha than the
  composer's because this pane carries paragraphs over a month grid, not one input line over settled
  chat: at .74 the grid's own type read straight through and competed with the list. Over the tint a
  SHEEN (`sheetSheen`): a three-stop vertical gradient, mid stop at 0.35, so the falloff stays inside
  the top third — glass catches light along its top edge and falls off fast; a two-stop ramp over a tall
  pane spreads it into a grey cast and is where banding shows. Light mode settles into the faintest cool
  shade rather than white-to-white, which is what stops a big pale pane looking like paper. The calendar
  behind also dims to 42 % rather than disappearing; the three together are what buy the glass. Nothing inside
  the panel paints a flat surface over it. Everything INSIDE is drawn with `sheetThemeFrom(theme)`
  (`CalendarView`) — the live theme with the pane and its cards set ONE RUNG APART on the platform
  elevation ladder (#FFFFFF/#F2F2F7 light, #1C1C1E/#2C2C2E dark, so a card always has an edge) and the ink
  pushed to the ends (pure black / pure white, not the app's softened #E0E0E0) because a translucent pane
  needs the extra contrast. The muted rung is 52 %, not the app's 30 %: it carries real words here. The
  user's accent and the accent-washed rules carry over untouched. Pass that palette down as the `theme` /
  `styles` props of everything in the panel (the day panes, the week strip); the calendar BEHIND the sheet
  keeps the app theme. NEVER give a full-width
  sheet side borders: the day pager pages are SCREEN_W wide and pagingEnabled snaps to the VIEWPORT width,
  so 1 px of side border drifts 2 px per page (hundreds of pages in = a visible offset). A pinned bar lifted
  onto the keyboard keeps 12 pt of air above it.
  The panel NEVER takes the screen header down with it. The view pill and the Boards key are how you leave
  the day you are planning; winning a header's height by unmounting them trades navigation for space, and
  the unmount also made the sheet hop at the end of an otherwise smooth travel. Stop the card short instead.
- TYPEFACE: Figtree, app-wide, installed once at startup (`utils/installFont` → `utils/fonts.js`
  `installGlobalFont`): every Text / TextInput gets the Figtree face for its `fontWeight` — write weights
  as usual, never a `fontFamily` (an explicit family is left alone: icon glyphs, monospace consoles).
  Artifakt Element is the reference; Figtree is the licensed stand-in. Prefer 400–600; 700 only for figures
  and one title per screen.
  The install swaps the GETTERS on react-native's index object; never assign a Metro module's `default`
  (it is a read-only getter in the release bundle — a strict-mode throw at launch, which expo-updates
  answers by falling back to the factory bundle). Anything that runs at module load in App.js must be
  wrapped so it cannot throw.

### Light, dark and Automatic

- **Automatic** is the phone's own light or dark where the installed build can hear it, and sunset to sunrise
  where it cannot (`utils/autoDark.js`, `utils/nightTime.js`). Never the light in the room. A screen reads
  `isDark` or the theme and nothing else: no `useColorScheme`, which answers "light" at midnight on a build
  made with `userInterfaceStyle: "light"`, and every build so far is one.
- It changes at once when somebody comes back to the app, and otherwise only when nobody has touched it for a
  minute and nobody is typing.
- The keyboard, alerts, menus and the share sheet are drawn by iOS and follow the app by themselves
  (`matchSystemParts`). Never set `keyboardAppearance` on a field.
- On the dark page every grey that is a word is at least 4.5 to 1 on every surface: white at 48 % is the floor
  (`textMuted`). `themeWarmth.test.js` holds it.

## 2. Text never overflows its container

- A `Text` inside a row gets `flexShrink: 1`. Single-line labels also get `numberOfLines={1}`;
  values that may be long get `numberOfLines={2}`.
- A row of buttons gets `flexWrap: 'wrap'`; each button `flexShrink: 1, maxWidth: '100%'`. A
  fixed-height container never holds wrapping text — if the text can wrap, the height comes from it.
- Button labels are short: ≤ 22 characters, verb first ("Promote to production", not
  "Promote preview → production"). Long explanations go in the caption under the button.
- Check every new layout at 375 pt width (iPhone SE / mini) with the largest label and the longest
  real value (a 40-character album name, a 1:02:05 duration, a 2,150,000-byte size).
- Chips: `maxWidth: '100%'`, `flexShrink: 1`, `numberOfLines={1}`.

## 3. Touch targets and feedback

- Every tappable is ≥ 44 × 44 pt, using `hitSlop` when the glyph is smaller. Pressed state:
  opacity 0.6 (`Pressable` style function). Action buttons fire the press-in haptic from
  `utils/haptics`.
- **NO TOUCH FEEDBACK DURING A MOVEMENT.** While a finger is scrolling, swiping, dragging,
  panning or pinching, nothing may fire a press or touch haptic — not on press-in, not on
  press, not on the row the finger happens to be over. A touch earns feedback only when the
  gesture turns out to be *just a touch*: a tap. A list that ticks as it scrolls past each
  row feels like a hundred mis-taps, and the buzz that fires the instant a finger lands is
  the one most likely to be a scroll that has not declared itself yet.
  - Enforced centrally, not per call site — there are ~200 press-in haptics in the app and a
    rule remembered 200 times is a rule already broken somewhere. `tapHaptic` and
    `impactHaptic` are GATED: they return silently while a gesture is in flight.
  - The gate is fed by `markGesture()` (`utils/haptics`). `useTapOnly` calls it for you once a
    touch travels past the tap slop, so every control spreading it is already covered. **A
    scrolling surface must call it from `onScroll`** — one line, safe to call every frame.
    It is a decaying window (150 ms), never a begin/end pair: a missed `end` would leave the
    app silently haptic-dead, a missed stamp costs one beat.
  - Two deliberate EXEMPTIONS. `selectionHaptic` is feedback for the *movement itself* (the
    agenda's day ticks as the timeline scrolls past the mark), so the condition that silences
    a tap is the condition it exists for. `notifyHaptic` reports an *outcome* — a save landed,
    a focus block finished — which still has to announce itself mid-scroll.
  - Pinned by `utils/__tests__/haptics.test.js`.
- A TAP IS NOT A GESTURE — `utils/pressBehavior`, app-wide. RN enters the pressed state on finger-DOWN,
  so every scroll, swipe and drag begins by lighting (and, with a press-in haptic, buzzing) whatever is
  under it. Three things have to be true before a touch counts as a press, and the module carries all
  three:
  1. `delayPressIn` / `unstable_pressDelay` 60 ms — a scroll has taken the responder by then, a real tap
     has not moved. Spread `TAP_ONLY` (Touchables) or `TAP_ONLY_PRESSABLE` (Pressable).
  2. A tight `pressRetentionOffset` (8) — a finger that wanders off the control is a drag, not a tap.
     RN's default keeps a press live ~20–30 pt outside the element.
  3. DISTANCE, for the case the first two miss: a drag that starts AND ends inside one large target
     (a 48 pt timeline slot, a tall row, a full-width card) when no parent claimed the responder.
     `useTapOnly(onPress)` remembers where the finger went down and swallows the press if it travelled
     more than `TAP_SLOP` (10 pt, measured on the diagonal). Drive any highlight from the `settled` it
     returns rather than Pressable's own `pressed`, so the light leaves mid-gesture instead of sitting
     lit under a scroll that already took over.
  Use it on anything inside a scrolling or paging surface. NOT on stationary controls — a composer's
  send key, a dialog button — where the press cannot be the start of a scroll and the delay only adds
  lag. Pinned by `utils/__tests__/pressBehavior.test.jsx`.
  **On by default everywhere since 2026-12-30.** `utils/tapRule`, installed first thing in `App.js`,
  puts 1 and 3 on every Pressable, Touchable and pressable Text by patching React Native's own
  `Pressability`, so a new control needs nothing. To be told about a finger the moment it lands (a
  drag-select anchor), pass `unstable_pressDelay={0}` / `delayPressIn={0}`. A `Gesture.Tap()` is not
  covered: give it `.maxDistance(TAP_SLOP)`, which `utils/__tests__/tapRule.test.jsx` checks.
- **ONE DRAG HAS ONE OWNER — closing a page is never also paging inside it.** Every pushed
  page closes on a rightward drag from the left panel (`EdgeSwipePage`, 40% of the screen).
  That is the same finger movement as swiping a horizontal pager back a page. Where the two
  meet, exactly ONE may move: slide Settings closed and its tabs must stay on the tab you
  were reading. Both moving is the defect — Settings shipped it, and what you see is the page
  sliding away while the tab bar slides underneath it, so you come back somewhere you never
  chose.
  - It is NOT visible in either file on its own. The page's grab zone is wide because
    `onMoveShouldSetPanResponder` lets children claim a drag first — true for anything going
    through the JS responder system, and NOT true for a native horizontal ScrollView, whose
    own pan recogniser never enters that negotiation. And the collision can appear with
    neither file changing: SettingsScreen was a dock tab for months, and the bug arrived the
    day Profile re-hosted it as a page.
  - Decide WHO OWNS IT, by which gesture that surface is mostly for:
    - A page you close more often than you page through — Settings. The pager YIELDS: render
      `<BackSwipePager>` from `utils/backSwipeZone` instead of a bare paging ScrollView. The
      zone comes from context (`EdgeSwipePage` publishes what it is claiming, 0 when its
      swipe is off or it is closing), so the same pager is free in a host that has no
      back-swipe — Settings in TurtleScreen's pageSheet keeps every drag, with no prop either
      side. Use the component, not the `useBackSwipePager` hook it wraps, unless the pager is
      a list that cannot be swapped (FlatList, FlashList): deciding on finger-down is a state
      change per touch, and a screen holding that state re-renders all of itself on every tap
      in its left panel. Inside the pager, `children` stays referentially identical and React
      skips it.
    - A surface whose whole point is paging — a photo viewer. The pager TAKES it and the page
      stands down: `useSuppressEdgeSwipe(visible)` from `utils/edgeSwipeGuard`, declared in
      the viewer itself. `AttachmentViewer` does; four screens mount it and most were passing
      `swipeEnabled={!viewer}` by hand, which `FriendChatPage` never did.
  - DECIDE ON FINGER-DOWN, from where the touch landed — never from the direction it turns
    out to travel. By the time a direction is known the native scroll has begun, and
    cancelling it then IS the tab sliding and snapping back. The accepted cost is that a
    page-FORWARD swipe can no longer start in the left panel; it barely wants to, since a
    leftward drag naturally starts on the right, and the tab bar is one tap away.
  - Pinned by `utils/__tests__/backSwipeZone.test.jsx` and
    `components/__tests__/backSwipePagers.scan.test.js` — the scan makes every horizontal
    pager in the app have answered the question, so a new one cannot quietly skip it.
- **EVERY PANEL ENDS ABOVE THE DOCK, NEVER BEHIND IT.** The tab bar is a FLOATING
  capsule: it reserves no layout space, so any panel, sheet or page that simply fills the
  screen puts its last row underneath it — and the last row of a panel is where its verbs
  live (Apply, Show, Save, Done). The Planner's filter panel shipped exactly that: its
  "Show" key and its live count sat behind the capsule, visible as two slivers poking out
  either side.
  - Use `panelBottomInset(insets.bottom, overlaid)` from `components/tabBarLayout` for the
    bottom padding of a panel's footer, or of its scroller when the footer IS the last row.
    Never a bare `insets.bottom`, and never a hand-tuned number.
  - `overlaid` is whether the dock is actually drawn over this surface: an in-tree
    `EdgeSwipePage overlay` is covered by it, a true full-screen Modal presents above the
    whole navigator and is not — clearing the dock there would be a band of empty page.
  - **`useBottomTabBarHeight()` IS THE TRAP, not the answer.** It reports something for a
    margin-based floating bar, so a panel using it clears *some* height and the bug reads
    as a tuning problem rather than as the wrong source — which is how the next panel
    repeats it. `dockOccupied()` in the same module is the one true measurement.
  - Pinned by `components/__tests__/tabBarLayout.test.js`.
- Icon-only buttons carry `accessibilityRole="button"` and an `accessibilityLabel` that names the
  action AND its state ("Remove from favourites", "Pause").
- Overlays that must not eat swipes are `pointerEvents="box-none"` while shown and `"none"` while
  hidden; only their buttons are targets.
- A toggle that does ASYNC work (the viewer's Save-for-offline key) keeps ONE 44 × 44 footprint across
  all three of its states — idle icon, spinner, done icon — so the row it sits in cannot reflow
  mid-action and move the next button under a second tap. Saved state reads as a colour + a changed
  glyph (`cloud-download-outline` → `cloud-check` in #34d399), the way a favourite goes red.
- SAVED-OFFLINE pictures (`services/offlineMedia`, `context/OfflineMediaContext`) are NOT cache. They
  live under `documentDirectory`, which `utils/cacheManager` never walks, so no sweep and no "Clear
  photo cache" can take them; only the user can, from the viewer's key or Settings → Storage. The
  index stores the file NAME and rebuilds the absolute uri per read — an iOS container path moves
  between installs, and a persisted `file:///` uri would rot. What is saved is the DISPLAY tier, the
  same ~1600 px JPEG the viewer paints at HD, so the offline picture is the online one.

## 4. Sheets and overlays

- A sheet over an open Modal is an in-tree overlay, never a sibling `Modal` (iOS drops it silently).
  Sheets render LAST in their tree and carry `zIndex` so they draw over chrome and cards.
- Every card that pops up from below whose CONTENT CAN EXCEED its collapsed height (tags, details, filters
  with long lists) has TWO DETENTS through `utils/useSheetDetents`: it opens at
  COLLAPSED (60 % of the screen), a drag up takes it to EXPANDED (the full screen: corners square off, content clears the status bar), a drag down past collapsed
  closes it; a flick decides faster than distance. Grab region = the whole card; the scrim fades with a
  closing pull; an inner list scrolls only once the sheet is expanded and hands back a downward drag at its
  top. (`utils/useSheetDismiss` is the legacy single-detent hook — migrate, do not add new users.)
  A COMPACT menu that sizes to its content (album / track actions, a time wheel, a short filter list) has
  nothing to expand into: it stays single-detent (pull down to close) — `useSheetDismiss` is fine there.
- The HEADER (handle + title row) is a grab bar in its own right: a drag there moves the sheet from ANY
  scroll position (down closes, up expands), and a TAP on it flips between the two detents. Use
  `headerPanHandlers` + `toggle` from useSheetDetents; `PhotoViewer/ViewerSheet` has it built in, so
  reuse it for any dark sheet. The Done button keeps its own press (claim on move, never on start).
- WHERE a sheet is mounted decides what it can cover. In-tree at the screen root, mounted last with a
  zIndex, it beats the page, the headers and every other overlay on that screen, but NOT the floating tab
  bar — those sheets take `bottomInset={tabBarHeight}` so their footer clears it. A sheet that must cover
  the TAB BAR TOO (the day panel's task inspector) is mounted at the screen root inside a TRANSPARENT
  `Modal` and takes `bottomInset={insets.bottom}` instead; its own pickers are then Modals NESTED in its
  tree, which iOS presents fine (a SIBLING Modal over an open one is what disappears). Never leave such a
  sheet inside the page component that raised it — a parent's zIndex or `overflow: hidden` outranks and
  clips it no matter what the sheet itself carries.
- EVERY FULL-SCREEN PAGE CLEARS THE TOP HOOD ITSELF — the status bar and whatever the phone parks in it
  (a notch, a Dynamic Island). Pad the page's first row by `panelTopInset(insets.top)` from
  `components/tabBarLayout`; never a bare constant, never 0 "because the screen underneath already did it".
  THE TRAP is that it looks covered: an `overlay` EdgeSwipePage mounts inside a screen whose root took the
  inset (`<SafeAreaView edges={['top']}>` in Notes, `paddingTop: insets.top` in the Planner), so "clearing
  it again would clear it twice" reads as obvious. It is wrong — the page is an ABSOLUTE FILL, laid out
  against its ancestor's padding box, so the ancestor's padding does not move it down; the Modal form is
  `statusBarTranslucent` and says so outright. Both filter panels shipped with their back key, title and
  Clear key printed through the clock on that reasoning (commit 3b7b2c1 took the inset out of them, having
  read a correctly-cleared status bar as "a notch's worth of nothing above the title"). The tell that the
  "twice" reading is wrong: the pages that work — OverviewPage, in the SAME Planner tree, plus
  GlobalSearchPage, SharedBoardPage and MediaGallery's pages — all take the whole `insets.top`. The one
  genuine 0 is a panel rendered EMBEDDED in another page's body, which has a real layout parent to pad it.
  Pinned by `components/__tests__/panelTopHood.scan.test.js`, which scans every `<EdgeSwipePage` caller.
- A sheet's FOOTER is a PINNED BAR and the SHELL owns the space under it: `ViewerSheet` pads it by
  `max(insets.bottom, bottomInset)` + 12 pt, so the keys clear the home indicator — or whatever the
  caller says is under the sheet (a floating tab bar) — instead of resting flush on the bottom of the
  screen. A footer declares NO bottom padding of its own. The trap: the body's bottom padding lives on
  the ScrollView's contentContainer, which is INSIDE the scroll and never reaches a footer, so a sheet
  can pass the right `bottomInset` and still look flush. Lifted onto the keyboard the inset drops (there
  is no home indicator under it any more) and only the 12 pt of air remains. Pinned by
  `PhotoViewer/__tests__/ViewerSheetFooter.test.jsx`.
- Dark sheets are FROSTED: rgba(10,10,12,.55) over a dark BlurView so what is underneath shows through,
  softened; white text, pills invert to white / black text.
- **A CARD OR PANEL THAT OPENS ON A PRESS COVERS EVERYTHING ELSE ON THE SCREEN.** It is the answer to the
  thing you just tapped, so nothing that was already there may paint over it — not the page that raised
  it, not a header, not a selection bar, not the floating dock. Mount it LAST in the SCREEN ROOT with its
  own zIndex in the top band (1000, what ViewerSheet carries); give it `bottomInset` so its footer still
  clears the dock; and lift it on the keyboard (next bullet) rather than letting the keyboard cover the
  field it opened for. The TAGS sheet is the oldest instance of this rule and the ALBUM PICKER is the one
  that proved it the hard way: it was mounted one sibling ABOVE the photos page, so the page you pressed
  "Album" on painted straight over it — a sheet you ask for and cannot see. THE TELL is a mount site
  inside the page or the bar that raised it: a parent's zIndex or `overflow: hidden` outranks and clips
  whatever the overlay itself carries, so the fix is never a bigger number on the child. Two overlays in
  the same band must never be up together — the one that hands over closes itself first.
- Keyboard-aware sheets: no KeyboardAvoidingView. The sheet listens to the keyboard and — ONLY IF the
  keyboard would COVER the field it opened for (measure the field, compare with the keyboard's top) —
  jumps to EXPANDED, lifts by the keyboard height on a native-driver transform and caps its height below
  the status bar. If the field is already clear of the keyboard, the card does NOT lift and its height is
  not capped — it only rises to its expanded detent (so the content under the field gets the room above
  the keyboard) and the body gains bottom padding so what sits under the keyboard stays reachable. Drops back when
  the keyboard goes. Search / add fields go at the TOP of a sheet (`PhotoViewer/ViewerSheet` does all this).
- Keyboard + a scrolling list (the chat): the list keeps scrolling with the keyboard up
  (`keyboardDismissMode="none"`); the keyboard closes on a SWIFT pull DOWN (≥ 48 pt at ≥ 1.2 pt/ms) or a
  tap on the background — never on an ordinary scroll, never proportionally ("interactive").
- Keyboard + a PAGE or a plain list (forms, settings, search results, profile): the same rule, no
  KeyboardAvoidingView anywhere. The scroll body pads its bottom by the keyboard height
  (`utils/useKeyboardHeight`; an iOS ScrollView may also set `automaticallyAdjustKeyboardInsets`, which scrolls
  the focused field into view ONLY if the keyboard covers it). Anything pinned at the bottom (a Save bar, a
  composer) lifts on a native-driver transform matched to the keyboard's own `e.duration` (RN Animated
  in a Modal, `useAnimatedKeyboard` in-tree). Never fire a global `LayoutAnimation.configureNext` on a
  keyboard event — it captures every unrelated layout change in flight and drags sheets and chips behind the
  keyboard. `keyboardDismissMode` is `"on-drag"` on both platforms (or `"none"` + swift pull for chat
  lists); never `"interactive"`.
- Assistant text renders MARKDOWN (`components/MarkdownText` over `utils/markdownLite`): headings, lists,
  code, bold / italic / strike, links, quotes. Never show raw markers in a bubble.
- Every sheet/page `ScrollView` sets `scrollIndicatorInsets={{ right: 1 }}` and `indicatorStyle`,
  or iOS parks the indicator mid-page.

## 4b. Screen headers

**A page with tabs has ONE header, and it is `components/ScreenHeader`.** Planner, Notes and Library use it;
a new page with tabs uses it too. Never write a second one: there were three copies, each commented as
matching the others, and they sat 18, 8 and 0 points under the clock with the tabs at three heights.
`utils/__tests__/screenHeader.scan.test.js` fails when a page goes its own way.

Same place on every page. Under the safe area, in points (`utils/headerType`):

| Part | Height | What it holds |
|---|---|---|
| Title row | 52 | name, scope, count on the left; keys on the right; 16 at each side |
| Tabs | 50 | icon 13 and word 13, from the left edge at 16, 30 apart; the bar under them ends at 40 |
| Line | 2 | `insetRule`, the one groove, under the title and the tabs together |

- **104 tall, always** (`SCREEN_HEADER_H`). Loading, an error, a search, a filter and dark mode may not change it:
  the whole page hangs from it. A page that starts under a floating header adds the constant to the safe
  area. It never measures the header, because a measured height is wrong for the first frame.
- **The name is one word, in bold, and the same word everywhere**: what the dock says aloud, in Settings, in messages. Planner, Notes, Library. The
  photos, music and files are the **Library** ("vault" on its own is the password vault). Size and line
  box are `SCREEN_TITLE`; 20 pt, 700.
- **What the page is narrowed to stands beside the name, and it is the key that changes it.** At rest it is
  light type with a dot and a chevron ("• All"). Narrowed, it wears a pill, in the board's own colour when it
  has one: a page that is hiding things must not look like one that is not. A page with nothing to narrow
  shows the name alone.
- **Keys**: search, then filter, 36 pt with 44 to touch and never overlapping. At rest a bare glyph; filled while it is
  doing something, with the number of filters on it. No other key without a reason written down. Adding
  things belongs to the page's own + button, not to the header.
- **Tabs** are an icon AND a word, left-aligned at their own width, never spread in equal parts. The bar and the
  bold follow the finger through a swipe (transforms and opacity on the native thread). All of them are
  always there; when they lead nowhere (the page failed to load) they dim and stay. They scroll sideways
  only when they do not fit. Each has a role, a selected state and one spoken name.
- **Behind it** is `<HeaderTint />`, gone by the line. A header that floats over scrolling content is opaque
  under the tint; one in normal flow has no fill, so it takes the page's own colour.
- **Its loading template** (`components/TabSkeleton`) uses the same heights.

**It goes up with the page.** Scrolled into, a page's header goes up one point for one point until only the strip under the
clock is left. It is where the page says it is: coming back to the top it comes down at the same rate, on the last stretch,
and deep in a page it does not jump in when somebody turns back a little (`utils/scrollChrome` says why). The Agenda's top
is Upcoming; the past lies above it, with the header out. A chat opens at its end, so there it comes back at the end too,
and going back through the chat. Library, Notes, the Planner, Messages, a friend's chat and Notes to self do it, and a new
page with a tall header does too:

- `useSlidingHeader` (`utils/slidingHeader`) and `<SlidingHeader>`; never the sums again. The header lies over the list,
  the list starts `slide.height` down by its own padding, and nothing is laid out while it moves.
- The list is linked on the native thread (`slide.list(i)` as its ref). A position worked out in `onScroll` arrives late
  and later still while a row is being built, and the header then tears away from the list.
- It is never hidden at the top of a page, on a page too short to scroll, or on a page just turned to.
- **The calendar keeps its header.** It is a page of one screen with a sheet of its own, and the day under the finger
  must not move. So does a chat with a running Claude session.
- A header that starts lower than the clock says so with its height: loading, empty and error views start
  `slide.height` down like the list does.

A page WITHOUT tabs (a board opened, a settings page) is a pushed page: a 44 pt row with back, the name and its keys.

- The numbers live on the OVERVIEW page (`TasksScreen/components/OverviewPage`, an in-tree EdgeSwipePage
  overlay over the calendar): four inset stat tiles (To do · Done · Late · Today — icon tile, big bold
  figure, muted caption, exactly the reference tile), then one inset row per board with its progress, then
  tags; a row drills into the board's lists with a Show key that scopes the calendar. Stats come from
  `utils/overviewStats.js` (pure, tested).
- Figures on the Overview page: small caps 10.5 pt / letter-spacing 0.9 for labels, bold tabular 18 pt for the
  figure. One accent per card (the board dot).

## 4c. The bars over every page: a focus block, and the song

Two things follow a person around the app: the focus block (40, `components/FocusTopBar`), at the very top, and the song.
The song stands **over the dock** (54 and a gap of 6, `components/MusicDockBar`) unless the person chose the top in Settings,
Music, where it is 44 under the focus block (`components/MusicTopBar`). `components/FocusChrome` makes the room for all of
them, and `utils/musicBarUp` alone says whether the song's bar is there.

- **A page never makes room for a bar itself.** FocusChrome adds their height to `useSafeAreaInsets().top`, which is
  the number every page already starts from. A page that hangs from that number is right with no bar, one or two.
- **At the bottom a page asks `useDockInset()`** (`utils/focusChromeShare`) and never `insets.bottom` when it clears the dock:
  it has the music bar in it when there is one. Every list's last row, every composer, every + key and every sheet that is
  not a Modal. `utils/__tests__/dockRoom.scan.test.js` finds the one that does not.
- **The bar over the dock gets small, the room stays.** Scrolled into, it becomes a pill of 24 with the song's name; the first
  move back, another tab, another page or the end of the page brings it out. A list says so with `noteBarScroll`
  (`utils/dockBar`); a list that says nothing keeps the bar out, which is right for a chat. The room is not given back and
  taken again: that would move the page under the finger.
- **The bar at the top goes up with the header in front** (`utils/frontHeader`), as far as itself and no further. A page that
  says nothing keeps it out.
- **Touching what is playing opens the player here,** over the page that is open, and closing it leaves you there. Only the
  bar at the top and the ball go to Library first, because there the closed player is a strip on the Music page.
- **A page that kept air at the top gives it to the bar.** Profile has 44 points above its card because it has no title. With
  a bar there that air is the bar: `Math.max(screenInsets.top + 44, insets.top)`, and the card does not move.
- **A window of its own that draws no bars** (photo viewer, editor, terminal, a full-screen Modal) reads the phone's
  own insets: `<OutsideChrome>` around it, or `useScreenInsets()`. Otherwise it leaves a gap with nothing in it.
- **A page inside a Modal draws the bars again** (`FocusBarOverlay`), and there the song's name does not open the player,
  which would open underneath.
- **A bar says the same on every page.** What only one page knows (the Music page's list) may improve it, never
  decide what is there: the second line and the live keys need an answer without it.
- **It moves every tab at once,** the ones behind too. Holding it back until a page is opened looks cheaper and is not: the
  page then updates a second time just after the turn, and on the iPhone it went blank and stayed blank. After any change
  here run `bar-blank.ps1` on the test phone: it opens every page after a bar came and after it left.
- **It comes and goes in one move** (260 ms, the page and the bar together) and waits 320 ms after a tab change, so
  opening a tab is never two things at once. What ticks on it (how far the song is) is a native value fed by the clock.
- The closed player is the bar over the dock unless the person chose the top, the ball or nothing in Settings, Music. The ball explains itself once,
  the first time it is seen, on a card with three lines and one key (`components/BallHint`). A gesture nobody can see
  needs that: hold to pause has no key of its own.

## 4d. Where there can be a picture, there is one

- A row that stands for pictures or songs shows one: a playlist its covers (one, or four, never two or three;
  `PlaylistSleeve`), a board its first photo, a song its cover, a file its first page. The glyph is for what has none.
- **Nothing to show is not a black square.** The pond gives every file a thumbnail address, also those it could not draw. A
  song's rule is `trackCoverUri`, a file's is `pictureOf`: a picture without a blurhash is no picture.
- The picture comes after the words and never moves them: its square is there from the first frame.

## 5. Inputs

- An inline `TextInput` in an icon row: explicit `height`, `paddingVertical: 0`,
  `textAlignVertical: 'center'` — never vertical padding (glyphs ride high).
- Placeholders describe the action ("Search or add a tag…"), in `textMuted`.
- AVATARS: a person's PICTURE where they have set one, the generated/initial disc as the FALLBACK —
  never the other way round. The server stores `avatarUrl` as a path relative to its own origin (the
  pond answers on a LAN ip, a Tailscale name and app.t3d.ca, so baking one in would rot), and
  `utils/avatarUrl` `resolveAvatarUrl(url, baseUrl)` is the ONE place that joins them. It leaves
  anything carrying a URI scheme alone — matched by shape, not by an enumerated list, because
  `file://`, `ph://`, `content://`, `data:` and `blob:` are all real cases and missing one prepends an
  origin to a local pick. It returns null rather than an empty string: an `<Image>` given `""` logs a
  load failure every render. Draw the photo OVER the fallback disc rather than instead of it, so a
  picture that is still loading or fails shows the disc, not a hole.
  MORE THAN ONE person on a thing = a STACK (`ScheduleCard`: `PERSON` 22, `PERSON_OVERLAP` a THIRD, so
  each extra face costs two thirds of a disc and the faces stay readable), owner FIRST and on top by
  `zIndex` — paint order would bury them under whoever was added last, which reads backwards. The stack
  is ONE target opening a list (`PeoplePopover`: avatar, name, role · phone · sign-in state, into the
  full profile), not a row of targets — overlapped discs are not something you can aim at, and the
  basic facts belong in the list anyway. It anchors on the TOUCH, never on `measureInWindow`: that is
  async and, when it cannot resolve a node, never calls back — a tap that silently does nothing. De-duplicate: an owner is routinely in
  their own `involvedUsers` and two of the same face reads as a bug. Cap at `MAX_FACES` = 4 and make the
  tail a "+n" — a card is not wide enough to be a team list. The owner badge only appears on a SHARED
  pond (every task is yours on a solo one), but INVOLVED people always do, and the owner joins the line
  whenever the line exists at all: "who else" only means something next to "whose".
- EVERY field with a placeholder is `components/AppTextInput`, never a bare `TextInput`. iOS builds the
  `placeholder` prop as its own attributed string OUTSIDE the app's text pipeline, so the face
  `installGlobalFont` puts on every Text and TextInput never reaches it: the placeholder renders in the
  SYSTEM font while the field's own text is Figtree. One field, two typefaces —
  "S e a r c h  o r  a d d  a  t a s k …" next to a correctly spaced page. There is no
  `placeholderStyle` prop, so the fix is to draw it ourselves.
  AppTextInput is a DROP-IN: keep `placeholder` / `placeholderTextColor` and change the tag. It keeps
  the native placeholder but TRANSPARENT — VoiceOver still announces it and `getByPlaceholderText`
  still finds it — and draws a real `<Text>` over the empty field, `pointerEvents="none"` +
  `accessible={false}`, carrying the field's own `fontSize` / `fontWeight` / `textAlign`. It splits the
  style itself: sizing is SHARED with its wrapper (a percentage then resolves one level up on each
  box), offsets (margins, `position`, `alignSelf`) MOVE to the wrapper so nothing counts twice. The
  placeholder sits in the field's CONTENT box — inside border and padding — centred for one line,
  top-aligned when `multiline`. Enforced by `components/__tests__/placeholderSweep.test.js`, which
  fails if any TextInput in `screens/` or `components/` carries a `placeholder` again.
- SEARCH FIELDS all wear the same pill: hairline rim, fully rounded (`radius` = height / 2), the
  `surface` fill, 14 pt side padding, an 8 pt gap, a `magnify` glyph at 21 in `textMuted`, 15 pt type.
  38 pt in a row of keys (the vault's board search), 46 pt when it is a panel's one input with the
  keyboard already up (the task finder, the Overview's board finder).

## 6. Motion

- Shared-element moves (a photo growing out of / flying back into its tile) use the swift curve
  `Easing.bezier(0.2, 0.9, 0.25, 1)`, 300–340 ms: fast out of the gate, soft landing. On the way out
  the picture does NOT fade in flight: it stays opaque and switches off the instant it is on its target.
- Timelines and progress: drive a shared value and glide it between reports on the UI thread; while
  the finger owns a control it IS the value (no React state per frame); throttle the work you send
  (seeks) and ignore stale reports until the target is confirmed.
- Gesture-thrown surfaces settle with `R_TIMING.settle` (`utils/motionReanimated`). Reduced motion is
  Reanimated's job; never gate it by hand.
- Never animate a layout prop (`height`, `width`, `padding`) on the JS thread; use a transform, or
  a Reanimated shared value if the layout genuinely has to move.
- Sheets enter in 240 ms ease-out-cubic and leave in 200 ms ease-in-quad.
- **A wash that changes size, or is as tall as the screen, is `components/DownWash`.** The phone's processor paints a
  `LinearGradient` again, at full size, on every change of its box: 80 ms of every slide of the music bar. DownWash paints
  a strip 4 points wide once and stretches it. An angled one does what `MoodWash` does.
- **No border on one or two sides of many small views.** iOS makes a picture for each and draws it again whenever the view
  is laid out: the month's 42 days were 30 ms. Draw the lines once, over them (`MonthGridLines`).

- **Something sent answers in the place it was sent from**, once, in under half a second (`utils/sentMotion`): the arrow
  flies off the key, the message rises into its place, a heart or a download pops when it turns on, a sheet shows its tick
  before it closes. All on the native driver, nothing that repeats, and nothing at all under Reduce Motion. Only what was
  JUST made moves: old rows that scroll into view do not. A spinner appears only when the answer takes over 400 ms.

## 7. State and data

- Every mutation is optimistic: update local state now, persist in the background, revert on
  failure, always with functional updaters.
- Loading never blanks a screen: the resting tile / row IS the placeholder; content fades in over it.

## 8. A list of rows is a LIST, not a stack of cards

A column of things you can tap is **rows separated by a rule**. It is not a
stack of rounded, bordered, shadowed panels with gaps between them.

```jsx
// NO — eleven floating boxes on a page
<View style={{ gap: 10 }}>
  {items.map((i) => <Row key={i.key} style={{
    backgroundColor: c.surfaceElevated, borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, ...depth(theme, 'card'),
  }} />)}
</View>

// YES — one list
{items.map((item, index) => (
  <React.Fragment key={item.key}>
    {index > 0 && <View pointerEvents="none" style={[insetRule(theme), { marginLeft: 52 }]} />}
    <Row style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 }} />
  </React.Fragment>
))}
```

**Why.** Chrome should be spent on what varies. When every row carries a fill,
a border, a radius and a shadow, the chrome is the loudest thing on the page
and the rows stop reading as a set — you see eleven objects instead of one
list. The Library's Files tab was already right; the Profile page and the
Photos page were not, and were brought over on 2026-11-14.

**The rules:**

- **The separator is an ELEMENT between rows, never a border on one.**
  `insetRule` is two hairlines a point apart (a shadow with a highlight under
  it, see §1); as a border it draws across the row's top edge as well.
- **None before the first row.** Whatever is above the list — a header, a
  search dock — already has its own edge.
- **Inset it past the leading glyph** (`marginLeft`: glyph width + its gap +
  the row's padding) so the rule separates the text and the glyphs read as a
  column of their own.
- **A rule BETWEEN two regions is full-bleed**, not inset: it is separating a
  header from a list, not one item from the next.
- **The leading glyph is `listGlyphInk(theme)`** — very dark grey, never the
  highlight colour. The accent is for STATE (the tab you are on, the track
  playing, a count waiting); a column of nine accent glyphs spends it on
  doors and leaves nothing to say state with. It is also the safe choice: the
  highlight colour is the user's, and a pale one can vanish (§1, and
  `readableOn` in utils/accentColor).
- **A card is still right for a single thing**: one summary panel, one hero,
  one callout. The rule is about COLUMNS of peers.

**The one exception: the photo vault's boards** (Mark, 2026-12-30 — "change
each of these boards to be a border radius panel"). Those rows are PANELS,
with a radius, a fill and a gutter, and no rule between them. Do not "fix"
them back; `PhotoVaultBoardCard`'s `wide` branch is deliberate.

Why it earns the exception, so the next surface can tell whether it does too:
a board row's content is a BAND OF PHOTOGRAPHS, not text with a chevron. §8's
reasoning is that chrome should be spent on what varies, and on an ordinary
row the chrome is louder than the content — but a 175pt strip of pictures is
not something a radius can shout over. What the bleeding row cost was real and
specific: the trailing edge was a photograph, so the cog had nowhere to live
but wedged between the words and the pictures, and a long board name had
nowhere to go but into an ellipsis ("Harry Potter Exhibiti…"). The panel is
what gives a name the full width to wrap in and the cog a corner of its own.

So the test is **what the row is made of**, not how many of them there are. A
column of names, glyphs and counts is still a list.

## 9. A neumorphic surface: one plane, deformed by light

**Where it applies.** The Planner's **Focus** tab and its **Inbox** tab (and
everything those two push: a board's page, a tile's list, the tag picker).
Added 2026-11-15 at Mark's request — "add the neomorph with the silver grainy
background in the design style for the app and incorporate it in the inbox tab
as well" — so this is the style a NEW surface of that kind should reach for,
not a one-off on one page.

**The shape of it, in LIGHT mode:** a panel is raised out of its page by a
light source — a highlight above-left, a shadow below-right, and the eye
reads a bump. Swap the two and it reads as a dent. **No border**: if you can
see a drawn edge, it is not this style.

**In DARK mode it is a RIM, not a bevel** (2026-11-20, from two dashboard
references Mark sent: "take inspiration from this for the panels in focus
and the other planner tabs"). A flat fill and a hairline a shade lighter,
with no modelled light at all — `neuRaised` returns that shape for
`mode === 'dark'`, so a caller writes the same line either way.

The bevel earned its place while the ground was graphite: it was the only
thing separating panel from page. On the pure-black ground the page has now,
the same highlight has nowhere dark to fall off into and it HALOES — the
panel reads as glowing rather than as sitting there. At that point an edge
is the honest answer, and it is crisper than a glow. So the no-border line
above is a LIGHT-MODE rule now, not an app-wide one.

**Where this departs from textbook neumorphism, and why.** The textbook says
the panel is *exactly* its page and only the light separates them. That is
how this shipped and it did not survive the grain — on a speckled ground the
shading is too quiet to find an edge through, and the tiles went missing in
the texture. So a panel is **one step lighter than its ground** (Mark,
2026-11-16: "just for them to be a lighter colour and finer grain"). A flat
step, not a gradient: a sheen on the upper face was tried first and was more
than the job needed.

**The grain is now the SAME fine tooth everywhere**, ground included. It was
coarse on the ground and fine in the panels, which worked while the ground
was graphite; the ground is pure black since 2026-11-20 ("make the backdrop
true black so it matches the header but match the fine grain") and the
coarse tooth that was quiet on #141618 is loud on #000000. Two speckles
across one continuous material is a seam. The panel is still distinguished
by its STEP and its light — which is what those are for.

**Dark mode is graphite, not clay** (2026-11-20). #000000 ground, #16181A
panel, #1F2123 tile: a constant four points of blue over red, which is about
the least a cast can be and still be one. Neutral charcoal on a pure-black
OLED page reads as an absence of colour rather than a lit surface, so the
cast stays. Light mode is still cream.

**The panel sits a WHISPER above the ground, not a step.** Highlight 9 to
the shadow's 6. Clay is matte all the way and graphite is matte with a
sheen, so the lit edge must still catch more than the body — but on a pure
black ground a bigger highlight haloes, and the panel reads as floating ON
the app instead of cut from it. 13/8 was right when the ground was
graphite; it is not once the ground is the page.

The step is a real pair out of the palette — in light mode the panel is the
app's PAGE colour over the app's SURFACE colour — so it reads as material
rather than as a tint somebody mixed.

**The parts, all of them already written:**

- **`neuRaised(surface, mode)` / `neuPressed(surface, mode)`** —
  `utils/neumorph.js`. One view, one style: RN 0.81 on Fabric takes a
  `boxShadow` LIST with real `inset`, so neither needs a wrapper. Both tones
  are derived from the surface's own colour in HSL, so the style follows the
  theme with no second palette to keep in step.
- **`focusSkin(theme)`** — `screens/TasksScreen/utils/focusSkin.js`. The
  palette. `card` is the GROUND and `panel` is the step above it — reach for
  the right one: a page paints `card`, a panel paints `panel` and takes its
  shading from it. The app's cream in light mode, the warm charcoal in dark,
  and the **ink flips with it**. NOT `insetCardPalette`, whose text is white in BOTH
  modes because its card is a charcoal recess — that palette's ink on this
  surface is invisible in light mode, and it has happened twice.
- **`<Grain level={grain} fine radius={N} />`** — `components/Grain.jsx`. The
  silver tooth. A flat fill under soft shadows reads as plastic; the speckle is
  what makes it a material. **`fine` on a panel, nothing on the ground** — the
  speckle is already one device pixel at @3x and cannot be drawn smaller, so
  what reads as finer-grained is less of it (`FINE_GRAIN`, a half). **`level` is a prop, never a `useTheme()` read** —
  Grain must not import ThemeContext (it pulls AsyncStorage into every suite
  that mounts the component). The screen reads `grain` from `useTheme()` and
  threads it down. `radius` must match the panel's, because a repeating fill is
  not clipped by the panel's own corner.
- **The grain is the USER'S** — Settings → Appearance → Surface grain, off
  through strong. Junk or a missing value means "as designed", never "none".

**The geometry, and why it is small:**

- **Reach ≤ gap.** `NEU_OFFSET + NEU_BLUR` must not exceed `NEU_GAP`, and
  `neumorph.test` holds it. At 6 + 14 against a 10pt gutter a panel's shadow
  crossed the gap and landed on its neighbour's highlight, and what pooled in
  between was a smudge belonging to nothing. Mark circled exactly that.
- **`NEU_GAP` between two panels, `NEU_PAGE_TOP` (twice it) above the first
  one.** A panel in the middle of a page has a neighbour's gutter above it and
  its own below; the top one has only its own, against chrome that is a hard
  edge rather than another soft surface, so at one gap it reads as jammed under
  the header with its highlight clipped by it.

**What stays out of it:**

- **Ink.** §1 still governs text and a control's own fill. This style is
  famously bad for contrast — its own reference sheet lists "MINIMAL UI" as a
  principle and shows controls nobody can find. A neumorphic panel keeps the
  ink it had.
- **Identity colour.** A board's tile is a coloured outline on this ground, not
  a raised panel: it is identifying a board, which is a claim a shadow cannot
  make.
- **The app's ordinary depth.** `surfaceDepth.depth()` is a card ON a page —
  two planes. This is the opposite claim, one plane deformed, so a surface
  takes one or the other and never both.

## 10. The accent is a FILL; `accentInk` is the ink

**Added 2026-11-16**, after Mark's profile page shipped with four unreadable
labels on a fluorescent-yellow theme: "if the highlight colour is too pale or
fluorescent, turn down the fluorescent and make the tone more neutral and
dark within the same palette for items like text and others that are on a
cream/white/off white background in light mode."

**The two tokens, and which is which:**

- **`theme.colors.accent`** is the colour itself and belongs on **fills** —
  a chip, a dot, a bar, the dock's indicator, a ring. Being bright is the
  whole job there.
- **`theme.colors.accentInk`** is the same colour conditioned to be **read**.
  On the light page a pale or fluorescent highlight is darkened *and its
  chroma pulled back* until it clears 4.5:1.

**ICONS TOO, not only text** (Mark, 2026-11-16: "a more tame fade … for
icons on a light backdrop as well"). A glyph on the page is the same problem
as a label on the page — a row of fluorescent checkmarks and robots on cream
is a row of nothing — so an `<Icon color={…}>` on a page or a card takes
`accentInk` exactly as a `<Text>` does. The scan reads both spellings, the
style property `color:` and the JSX prop `color={}`, and
`utils/__tests__/accentInk.scan` fails the build on either in the raw
accent.

**Why chroma and not just lightness.** Darkening alone does not de-fluoresce.
`#E8FF00` taken down by lightness is `#6C7500` — a 100 %-saturated acid
olive. Worse, a *pale* colour darkened by lightness comes back **more**
fluorescent: the pastel `#F9A8D4` lands on `#D20F7A`, a hot magenta nobody
chose. What reads as neon is chroma, so chroma is what comes down —
`INK_SAT_CAP` (55), a cap rather than a reduction, so a muted colour keeps
what it had.

**Hue is held exactly.** "Within the same palette" is what the hue carries;
only chroma and lightness move. `#E8FF00` → `#6C7321`, `#F9A8D4` → `#C23884`:
a deep olive and a dusty rose, each plainly the colour that was picked.

**Light mode only.** On the black page a bright accent is the legible one and
darkening it is the exact wrong move — there is nothing fluorescent about
neon yellow on black, it is just yellow. The token is gated on the mode.

**A colour that already reads is returned untouched**, so a navy or a deep
teal theme is never quietly restyled.

**The two ways it still got past the scan** (Mark, 2026-11-19, with a
screenshot of a note's hyperlink in fluorescent yellow on the cream page —
*after* two sweeps had already "fixed" this):

1. **Under a key that is not spelled `color`.** `MarkdownText` builds a
   palette and hands the renderer `link: …`; the line-at-a-time patterns
   never looked at it, so the one piece of accent-coloured text every note
   and to-do can contain stayed raw. The scan now also reads `link`,
   `linkColor`, `codeText`, `textColor`, `inkColor`, `labelColor` and
   `glyphColor`.
2. **Through a variable.** `const tint = c.accent || c.accentInfo` and then
   `color={tint}` forty lines down is the same bug wearing a name. The scan
   now reads whole files for that shape. **The convention when a local is
   used for both:** keep `tint` for the fills and add a `tintInk` beside it
   (`const tintInk = c.accentInk || tint`) — the two are declared together
   so they cannot drift onto different colours.

**A tinted tile does not need its own measurement — up to α 0.24.** Ink
chosen for the page still clears WCAG's 3:1 non-text floor on an avatar at
20 %, a chip at 13 %, a badge at 14 %. That is a *proved* fact, swept over
the whole colour space in `accentColor.test`, not an assumption — draw a
heavier wash than that and the sweep fails, which is your signal to measure
against the composite with `readableOn` instead.

**Three functions, three surfaces — do not mix them up:**

| the ink sits on… | use | bar |
|---|---|---|
| the page / a card | `accentInk` (`neutralInk`) | 4.5:1 |
| a tinted tile or chip | `readableOn(accent, composite)` | 3:1, hue **and chroma** held |
| a solid accent fill | `inkOn(accent)` | picks black or white |

The middle one deliberately does *not* desaturate: a glyph nudged toward grey
on a coloured chip looks disabled (§1, and the Library work). Measure
against the **composited** surface, never the raw accent.

## Checklist before shipping any UI change

1. Which surface is it — white-on-black or black-on-white — and does every element on it contrast?
2. Longest label, longest value, 375 pt width: nothing clipped, nothing past the edge.
3. Every tappable ≥ 44 pt with a label; pressed state; haptic on action buttons — and NO touch
   haptic while a finger is moving (scroll surfaces call `markGesture()` from `onScroll`).
   Every panel's last row clears the floating dock (`panelBottomInset`).
   A horizontal pager inside a swipe-closable page: one of the two moves, not both (§3).
4. Sheets: in-tree, two detents (opens at 60 %, drag up to full screen, drag down closes), top search, keyboard lift, scroll-indicator inset.
   Keyboard anywhere: no KeyboardAvoidingView, no LayoutAnimation on the event, body pads / pinned bar lifts on a native transform.
5. Motion on the UI thread only; swift curve for shared-element moves.
6. A column of tappable rows is a list: `insetRule` between them, no per-row card, glyphs in
   `listGlyphInk` (§8).
7. On a neumorphic surface (Focus, Inbox): the panel is the page's colour with no border, the
   shading's reach stays inside the gutter, and `<Grain level={grain}>` carries the panel's own
   radius (§9).
8. Accent TEXT is `accentInk`, never the raw accent — fills keep `accent` (§10).
9. Ran `turtle-mobile-verify` (parse, jest, undef-audit, bundle) and listed the on-device checks.
