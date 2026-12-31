import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import AppTextInput from '../../../components/AppTextInput';
import Reanimated, {
  useAnimatedStyle,
} from 'react-native-reanimated';
import { useKeyboardFrame } from '../../../utils/keyboardMotion';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import TrackSleeve from './TrackSleeve';
import { impactHaptic, notifyHaptic, tapHaptic } from '../../../utils/haptics';
import { COMMIT_DY, COMMIT_VY, DRAG_SLOP, useSheetDismiss } from '../../../utils/useSheetDismiss';
import { usePondAccess } from '../../../utils/usePondAccess';
import AnimalAvatar from '../../../components/AnimalAvatar';
import { resolveAvatarUrl } from '../../../utils/avatarUrl';
import { INPUT_FIELD } from '../../../utils/inputField';
import { playlistPicks } from '../../../utils/playlistSearch';
import { Image } from 'expo-image';
import { SCROLL_INDICATOR } from '../../../utils/scrollIndicator';

// Sheet-presentation curve — the same weighted ease-out the vault's other
// bottom-anchored surfaces use, so this card enters like the rest of the app.
const SHEET_EASING = Easing.bezier(0.32, 0.72, 0, 1);
/**
 * How tall a list page's window is at the card's resting height — about four
 * rows. It grows with the pull (see listMaxH); this is where it starts.
 */
const LIST_WINDOW = 260;
const OPEN_MS = 260;
const CLOSE_MS = 200;

/**
 * TrackActionsSheet — the per-track "⋯" menu in the Music vault, as a card that
 * expands up from the bottom edge.
 *
 * Rendered as an IN-TREE absolute overlay, deliberately NOT a <Modal>: the vault
 * can itself be presented inside a Modal (the chat's vault overlay), and on iOS a
 * second sibling Modal over an open one silently never appears. An overlay inside
 * the page has no such failure mode and animates the same.
 *
 * Three pages inside one card:
 *   1. actions — play/pause, share, rename, add to playlist, delete
 *   2. rename — edit the track's title in place
 *   3. playlists — search your playlists, and make the one you typed if it
 *      isn't one yet
 * Both sub-pages are PAGES, not second sheets, for the same iOS reason.
 */
export default function TrackActionsSheet({
  visible,
  track,
  title,
  subtitle,
  /** The song's cover, when it has one (trackCover). */
  cover = null,
  isActive = false,
  isPlaying = false,
  playlists = [],
  /** (name) => the playlist's covers, drawn small. Without it, a glyph. */
  sleeveFor,
  currentPlaylists = [],
  /**
   * The playlist this sheet was opened FROM, if any.
   *
   * Mark, 2026-11-18: "give the option to remove items from playlist". The
   * picker below can take a track off any playlist it is on, but the one you
   * are standing in is the one you almost always mean — so it gets a row of
   * its own on the first page, named, rather than being two taps and a search
   * away.
   */
  inPlaylist = null,
  busy = false,
  // 'none' | 'running' | 'done' — what this track's transcript situation is,
  // so the row can say what the tap will actually do instead of offering
  // "Transcribe" for something already being transcribed.
  transcriptState = 'none',
  onPlay,
  onShare,
  onRename,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  /** Hand back a track somebody shared with me. Absent for my own tracks. */
  onLeave,
  /** () => void — file this track into the Voice recordings folder, or take it
   *  back out. `isRecording` says which way it goes. Optional: a surface that
   *  cannot file (a track someone else shared) simply omits it. */
  onToggleRecording,
  isRecording = false,
  onTranscribe,
  /** () => void — keep this track's bytes on the phone, or give them back.
   *  `offlineState` says which way it goes. Optional: a surface that cannot
   *  download (a test, the share target) simply omits it. */
  onToggleOffline,
  /** 'absent' | 'downloading' | 'done' | 'failed' */
  offlineState = 'absent',
  /** 0..1, only meaningful while downloading. */
  offlineProgress = 0,
  onDelete,
  onClose,
  bottomInset = 0,
  colors,
  // Giving this ONE track to someone in the pond — the fourth page. `api` is
  // what switches it on: a surface with no client (a test, the share target)
  // simply doesn't get the row.
  api,
  baseUrl,
  onPondChanged,
}) {
  const c = colors;
  // Same highlight tint the player itself uses (MusicVault's MUSIC_TINT): the
  // user's chosen accent, not a fixed green.
  const tint = c.accent || c.accentInfo || c.primary;
  // The same colour conditioned to be READ. On the light page a pale or
  // fluorescent highlight drawn raw is a glyph that is not there; in dark
  // mode, and for any colour that already passes, accentInk IS the accent,
  // so nothing changes for most themes. STYLE-RULES §10.
  const tintInk = c.accentInk || tint;
  // 0 = fully off-screen (below the edge), 1 = resting open. Drives both the
  // card's slide and the scrim's fade so they can never disagree.
  const anim = useRef(new Animated.Value(0)).current;
  // The card's RESTING height — its natural content height, measured.
  //
  // It drives the slide distance (the card starts exactly its own height
  // below the edge) and it is the floor the resize below grows from. State
  // and not just a ref because the transform is built at render: a ref would
  // update silently and leave the interpolation stale. Seeded high enough
  // that the pre-layout first frame is fully off-screen — a low seed lets the
  // card peek above the edge before it has been measured.
  const [cardRestH, setCardRestH] = useState(600);

  // Live drag offset, in points below the resting position. Kept separate from
  // `anim` so a drag doesn't fight the open/close timing. Owned by the shared
  // sheet-dismiss hook, which grabs the pull from anywhere on the card and
  // stands down while the playlist list below is scrolled.
  const { panHandlers, dragY: drag, scrollProps, noDragProps } = useSheetDismiss(onClose, visible);
  // The responder is built once; a captured `onClose` would be the first
  // one forever. (useSheetDismiss keeps its own ref for the same reason.)
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /**
   * ── PULL THE HANDLE UP TO MAKE THE CARD TALLER ────────────────────────
   *
   * Mark, 2026-12-04: "let the panel … be drag pullable to adjust height up".
   *
   * The card is content-height at rest, which is right for the five-row
   * actions page and far too short for the lists behind it — the playlists
   * page shows about four of yours through a 260pt window. So the handle
   * grows it, to a second stop near the top of the screen, and the lists
   * take the room.
   *
   * ── Why the handle only, and not the whole card ───────────────────────
   *
   * The card already owns a vertical drag: pull it down from anywhere and it
   * closes (utils/useSheetDismiss, the app's rule for every sheet). One drag
   * cannot have two owners — a pull that might close the sheet or might
   * resize it, depending on which way you moved first, is a gesture nobody
   * can aim. So the two are split by WHERE the finger lands: the grab handle
   * resizes, the body still closes, and `noDragProps` is the hook's own way
   * of saying "this zone is not yours" for the length of one touch.
   *
   * Pulled DOWN from the handle it shrinks back, and from the resting height
   * a further pull closes it — so the handle never becomes a dead end you
   * have to let go of and re-grab somewhere else to dismiss from.
   */
  const { height: winH } = useWindowDimensions();
  /** The taller stop: near the top of the screen, never past it. */
  const tallH = Math.max(320, Math.round(winH * 0.86));
  /** Points of growth available, from the card's own resting height. */
  const growMax = Math.max(0, tallH - cardRestH);
  const grow = useRef(new Animated.Value(0)).current;
  // Read inside the responder, which is built once: a captured state value
  // would be the one from the render that built it, forever.
  const growRef = useRef(0);
  const growMaxRef = useRef(growMax);
  growMaxRef.current = growMax;
  /** Settled at the tall stop? The inner lists read it to take the room. */
  const [grown, setGrown] = useState(false);
  const grownRef = useRef(false);

  const settleGrow = useCallback((to) => {
    grownRef.current = to > 0;
    setGrown(to > 0);
    Animated.spring(grow, {
      toValue: to,
      useNativeDriver: false, // a HEIGHT; there is no native driver for layout
      damping: 22,
      stiffness: 240,
      mass: 0.7,
    }).start();
    growRef.current = to;
  }, [grow]);

  // Every (re)open starts at the resting height: a card that remembered being
  // tall would open over the whole screen for a menu of five rows.
  useEffect(() => {
    if (!visible) return;
    grow.setValue(0);
    growRef.current = 0;
    grownRef.current = false;
    setGrown(false);
  }, [visible, grow]);

  const resizePan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > DRAG_SLOP,
    onPanResponderMove: (_e, g) => {
      const from = grownRef.current ? growMaxRef.current : 0;
      // Up is negative dy. Clamped at the tall stop rather than rubber-banded:
      // there is nothing above it to hint at.
      const next = Math.min(growMaxRef.current, Math.max(0, from - g.dy));
      growRef.current = next;
      grow.setValue(next);
    },
    onPanResponderRelease: (_e, g) => {
      const from = grownRef.current ? growMaxRef.current : 0;
      // Pulled down from the resting height: that is a dismissal, the same
      // one the body's drag performs, so the handle is never a dead end.
      if (from === 0 && (g.dy > COMMIT_DY || g.vy > COMMIT_VY)) { onCloseRef.current?.(); return; }
      // A flick decides; otherwise the nearer stop wins.
      if (g.vy < -COMMIT_VY) { settleGrow(growMaxRef.current); return; }
      if (g.vy > COMMIT_VY) { settleGrow(0); return; }
      settleGrow(growRef.current > growMaxRef.current / 2 ? growMaxRef.current : 0);
    },
    onPanResponderTerminate: () => settleGrow(grownRef.current ? growMaxRef.current : 0),
  }), [grow, settleGrow]);

  // Keyboard lift for the playlist search field — the SAME technique as the
  // Turtle chat composer: one useAnimatedKeyboard shared value driving a
  // translateY on the UI thread, so the card rides the keyboard frame-for-frame
  // instead of being covered by it (or jumping to meet it a beat late, which is
  // what a KeyboardAvoidingView here would do).
  //
  // It rides a WRAPPER, not the card: the card's own transform belongs to the
  // RN Animated open/drag, and an RN Animated value and a Reanimated style
  // can't drive the same node.
  //
  // The card is bottom-pinned and already reserves `bottomInset` of clearance
  // over the dock, so — exactly like the composer's `keyboardHeight − dockH` —
  // the lift cancels that resting clearance and leaves the card sitting on the
  // keyboard's top edge.
  const keyboard = useKeyboardFrame();
  const keyboardLift = useAnimatedStyle(() => {
    'worklet';
    return { transform: [{ translateY: -Math.max(keyboard.height.value - bottomInset, 0) }] };
  });
  const [page, setPage] = useState('actions');
  /**
   * Which pages have something worth lengthening.
   *
   * The two list pages take the room the pull buys straight into the list;
   * the others (five rows of actions, one rename field) have nothing to put
   * in it and get a spacer instead, so the card still grows under the finger.
   */
  const hasList = page === 'playlists' || page === 'pond';
  /** The window that list looks through, growing 1:1 with the pull. */
  const listMaxH = useMemo(() => Animated.add(grow, LIST_WINDOW), [grow]);

  const [playlistQuery, setPlaylistQuery] = useState('');
  // What the playlist page shows for what has been typed: the playlists that
  // match, and the name to offer for creation when none of them IS what was
  // typed. The rules live in utils/playlistSearch, so "does this one already
  // exist?" is tested arithmetic rather than a condition inside a render.
  const picks = useMemo(
    () => playlistPicks(playlistQuery, playlists),
    [playlistQuery, playlists],
  );
  // Draft title for the rename page. Seeded from `title` each time that page is
  // opened (not on every render) so typing isn't clobbered by a library refresh.
  const [draftTitle, setDraftTitle] = useState('');
  // Kept mounted through the closing animation so the card slides out instead
  // of vanishing; unmounts once it's off-screen.
  const [mounted, setMounted] = useState(visible);

  // Who in the pond has this track. The SAME exchange a photo board's sharing
  // card holds (utils/usePondAccess) — the rendering differs, the rules must
  // not. Read while the sheet is open and this track is a real row; a shut
  // sheet holds no subscription to the pond directory.
  const pond = usePondAccess(api, {
    kind: 'track',
    id: track?.id,
    enabled: !!api && visible && !!track?.id,
    onChanged: onPondChanged,
  });

  useEffect(() => {
    if (visible) {
      setMounted(true);
      setPage('actions');
      setPlaylistQuery('');
      setDraftTitle('');
      drag.setValue(0);
      Animated.timing(anim, {
        toValue: 1,
        duration: OPEN_MS,
        easing: SHEET_EASING,
        useNativeDriver: true,
      }).start();
    } else if (mounted) {
      Animated.timing(anim, {
        toValue: 0,
        duration: CLOSE_MS,
        easing: SHEET_EASING,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
  }, [visible]);

  const translateY = Animated.add(
    // From its own full height below the edge. The GROWN height is not used:
    // the card always opens at rest, so the slide is always this distance.
    anim.interpolate({ inputRange: [0, 1], outputRange: [cardRestH, 0] }),
    drag,
  );

  const run = useCallback(
    (fn) => () => {
      tapHaptic();
      fn?.();
    },
    [],
  );

  // Commit the rename. A no-op name (empty or unchanged) just closes the card
  // rather than firing a pointless write.
  const commitRename = useCallback(() => {
    const name = draftTitle.trim();
    if (!name || name === title) {
      onClose?.();
      return;
    }
    impactHaptic('medium');
    onRename?.(name);
  }, [draftTitle, title, onRename, onClose]);

  if (!mounted || !track) return null;

  const rowBorder = { borderTopColor: c.border };

  // "Make the one you typed." Built once and placed in one of two spots by the
  // playlist page below — the row is the same offer either way, only its rank
  // among the matches changes.
  const createRow = picks.createName ? (
    <ActionRow
      testID="playlist-create"
      icon="plus"
      label={`New playlist “${picks.createName}”`}
      color={tintInk}
      style={rowBorder}
      onPress={() => {
        impactHaptic('medium');
        onAddToPlaylist?.(picks.createName);
      }}
    />
  ) : null;

  return (
    <View style={[StyleSheet.absoluteFill, styles.layer]} pointerEvents="box-none">
      <Animated.View
        pointerEvents={visible ? 'auto' : 'none'}
        style={[StyleSheet.absoluteFill, styles.scrim, { opacity: anim }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close track options"
          onPress={onClose}
        />
      </Animated.View>

      {/* Keyboard-lift anchor. Carries the absolute bottom-pinning so the card
          inside it is free to keep its own open/drag transform. */}
      <Reanimated.View pointerEvents="box-none" style={[styles.cardAnchor, keyboardLift]}>
      {/* The whole card is the pull-down-to-close zone. */}
      <Animated.View
        testID="track-actions-card"
        {...panHandlers}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h <= 0) return;
          // Only while the card is AT REST. Measured mid-grow this would
          // read back the height the drag just gave it, make that the new
          // resting height, and the card would ratchet taller on every pull
          // — and open from further and further below the edge.
          if (growRef.current !== 0) return;
          setCardRestH((prev) => (prev === h ? prev : h));
        }}
        style={[
          styles.card,
          {
            backgroundColor: c.surfaceElevated,
            borderColor: c.border,
            paddingBottom: bottomInset + 10,
            transform: [{ translateY }],
          },
        ]}
      >
        {/* THE HANDLE, and the only thing on this card that resizes it. Its
            touches are kept from the card-wide pull-to-close for the length
            of one gesture (`noDragProps`), so the two drags never argue
            about who is being asked. The hit area is the full width and
            32pt tall — a 4pt bar is to look at, not to aim for. */}
        <View
          {...noDragProps}
          {...resizePan.panHandlers}
          style={styles.grabArea}
          accessibilityRole="adjustable"
          accessibilityLabel={grown ? 'Drag down to shrink the options card' : 'Drag up to make the options card taller'}
          testID="track-actions-grab"
        >
          <View style={[styles.grabber, { backgroundColor: c.border }]} />
        </View>

        {/* The room the pull buys, ON THE PAGES WITH NOTHING TO FILL IT.
            A spacer rather than a height on the card's own node: that node
            is driven by the native-driver open/close transform, and RN
            refuses to run a JS-driven prop on a node it has moved to the
            native side. Growing a sibling grows the card, which is
            bottom-pinned, so the top edge is what moves and the rows stay
            where your thumb left them.

            The two LIST pages take the room into the list itself instead
            (`listMaxH`) — which is the point of making this card taller, and
            a gap above a list you still can't see four rows of would be the
            gesture doing nothing useful at all. */}
        {hasList ? null : <Animated.View style={{ height: grow }} pointerEvents="none" />}

        {page === 'actions' ? (
          <>
            <View style={styles.headerRow}>
              <View style={[styles.art, { backgroundColor: tint + '22' }]}>
                <TrackSleeve cover={cover} size={20} idleInk={tintInk} />
              </View>
              <View style={styles.headerText}>
                <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1}>
                  {title}
                </Text>
                <Text style={[styles.subtitle, { color: c.textTertiary }]} numberOfLines={1}>
                  {subtitle}
                </Text>
              </View>
            </View>

            <ActionRow
              icon={isActive && isPlaying ? 'pause' : 'play'}
              label={isActive && isPlaying ? 'Pause' : 'Play'}
              color={c.textPrimary}
              style={rowBorder}
              onPress={run(onPlay)}
            />
            {/* Every row from here to Delete is conditional on its own
                handler, and that is what makes this sheet usable on a track
                somebody SHARED WITH ME: the vault hands over only the actions
                that are mine to take on someone else's row (play it, file it
                on my own playlist, give it back) and the rest simply are not
                here. Mark, 2026-11-18. */}
            {onShare ? (
              <ActionRow
                icon="share-variant"
                label="Share"
                color={c.textPrimary}
                style={rowBorder}
                disabled={busy}
                onPress={run(onShare)}
              />
            ) : null}
            {/* Giving the track to a person, as against handing the FILE to
                whatever the OS offers above. Directly under Share because it
                is the other answer to the same question, and the one that
                keeps the track inside the pond. */}
            {api ? (
              <ActionRow
                testID="track-pond-open"
                icon="account-multiple-plus-outline"
                label={pond.people.length
                  ? `In your pond · ${pond.people.length}`
                  : 'Share in your pond…'}
                color={c.textPrimary}
                style={rowBorder}
                chevron
                onPress={() => {
                  tapHaptic();
                  setPage('pond');
                }}
              />
            ) : null}
            {/* Keeping the bytes on the phone. Sat under the two Share rows
                because it answers the same shape of question — where does
                this track live — and the label says what you GET rather than
                what it does, since "Download" already means Share's hand-the-
                file-to-the-OS on this sheet. */}
            {onToggleOffline ? (
              <ActionRow
                testID="track-offline-toggle"
                icon={offlineState === 'done' ? 'cloud-check-outline'
                  : offlineState === 'downloading' ? 'progress-download'
                  : offlineState === 'failed' ? 'alert-circle-outline'
                  : 'cloud-download-outline'}
                label={offlineState === 'done' ? 'Remove from this device'
                  : offlineState === 'downloading' ? `Downloading… ${Math.round((offlineProgress || 0) * 100)}% — stop`
                  : offlineState === 'failed' ? 'Download failed — try again'
                  : 'Keep on this device'}
                color={c.textPrimary}
                style={rowBorder}
                disabled={busy}
                // Deliberately NOT closing the sheet on a start: the label
                // turns into live progress, which is the only confirmation
                // that a download that takes a minute has begun at all.
                onPress={onToggleOffline}
              />
            ) : null}

            {onRename ? (
            <ActionRow
              icon="pencil-outline"
              label="Rename track…"
              color={c.textPrimary}
              style={rowBorder}
              chevron
              onPress={() => {
                tapHaptic();
                setDraftTitle(title || '');
                setPage('rename');
              }}
            />
            ) : null}
            <ActionRow
              icon="playlist-plus"
              label="Add to playlist"
              color={c.textPrimary}
              style={rowBorder}
              chevron
              onPress={() => {
                tapHaptic();
                setPage('playlists');
              }}
            />
            {/* REMOVE FROM THE PLAYLIST YOU ARE IN. Directly under "Add to
                playlist" because it is the same filing job in reverse, and
                named rather than generic: "Remove from this playlist" makes
                you check which one you are in, and the whole point of this
                row is that you already know. Not destructive — the track
                stays in the vault and on its other playlists — so it is not
                drawn in the delete colour. */}
            {inPlaylist && onRemoveFromPlaylist ? (
              <ActionRow
                testID="track-remove-from-playlist"
                icon="playlist-minus"
                label={`Remove from ${inPlaylist}`}
                color={c.textPrimary}
                style={rowBorder}
                onPress={() => {
                  impactHaptic('medium');
                  onRemoveFromPlaylist(inPlaylist);
                }}
              />
            ) : null}
            {/* Voice recordings. A FOLDER, not a playlist, and the label says
                the consequence rather than the mechanism: what goes in there
                leaves the music library and stops playing with everything
                else. Directly under "Add to playlist" because they are the
                two filing actions, and this is the one that MOVES the track
                rather than also listing it. */}
            {onToggleRecording ? (
              <ActionRow
                testID="track-toggle-recording"
                icon={isRecording ? 'music-note' : 'microphone'}
                label={isRecording ? 'Move back to music' : 'Move to Voice recordings'}
                color={c.textPrimary}
                style={rowBorder}
                onPress={run(onToggleRecording)}
              />
            ) : null}
            {/* Transcribe. Above the destructive row and below the filing
                ones, because it is a thing you DO to a track rather than a
                thing you do with the library. */}
            {onTranscribe ? (
              <ActionRow
                icon={transcriptState === 'running' ? 'progress-clock'
                  : transcriptState === 'done' ? 'text-box-check-outline' : 'signature-freehand'}
                label={transcriptState === 'running' ? 'Transcribing…'
                  : transcriptState === 'done' ? 'Transcribe again…' : 'Transcribe…'}
                color={c.textPrimary}
                style={rowBorder}
                chevron
                onPress={run(onTranscribe)}
              />
            ) : null}
            {onDelete ? (
              <ActionRow
                icon="trash-can-outline"
                label="Delete from library"
                color={c.accentError || '#F87171'}
                style={rowBorder}
                onPress={() => {
                  notifyHaptic('warning');
                  onDelete();
                }}
              />
            ) : null}
            {/* A track somebody gave me: handing it back is the only
                destructive thing I can do to it, and it destroys nothing —
                their copy is the copy. Hence the wording and hence not red. */}
            {onLeave ? (
              <ActionRow
                testID="track-leave-shared"
                icon="exit-to-app"
                label="Remove from my music"
                color={c.textPrimary}
                style={rowBorder}
                onPress={() => {
                  notifyHaptic('warning');
                  onLeave();
                }}
              />
            ) : null}
          </>
        ) : page === 'rename' ? (
          <>
            <View style={styles.headerRow}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Back to track options"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                onPress={() => {
                  tapHaptic();
                  setPage('actions');
                }}
              >
                <Icon name="chevron-left" size={26} color={c.textPrimary} />
              </TouchableOpacity>
              <View style={styles.headerText}>
                <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1}>
                  Rename track
                </Text>
                <Text style={[styles.subtitle, { color: c.textTertiary }]} numberOfLines={1}>
                  {subtitle}
                </Text>
              </View>
            </View>

            <View style={[styles.newRow, rowBorder]}>
              <Icon name="pencil-outline" size={20} color={c.textSecondary} />
              <AppTextInput
                testID="rename-track-input"
                style={[styles.newInput, { color: c.textPrimary }]}
                placeholder="Track name"
                placeholderTextColor={c.textMuted}
                value={draftTitle}
                onChangeText={setDraftTitle}
                autoFocus
                selectTextOnFocus
                returnKeyType="done"
                onSubmitEditing={commitRename}
              />
              {draftTitle.trim() && draftTitle.trim() !== title ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Save track name"
                  onPress={commitRename}
                >
                  <Text style={[styles.createText, { color: tintInk }]}>Save</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </>
        ) : page === 'pond' ? (
          <>
            <View style={styles.headerRow}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Back to track options"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                onPress={() => {
                  tapHaptic();
                  setPage('actions');
                }}
              >
                <Icon name="chevron-left" size={26} color={c.textPrimary} />
              </TouchableOpacity>
              <View style={styles.headerText}>
                <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1}>
                  Share in your pond
                </Text>
                <Text style={[styles.subtitle, { color: c.textTertiary }]} numberOfLines={1}>
                  {title}
                </Text>
              </View>
            </View>

            <Text style={[styles.pondNote, { color: c.textTertiary }]}>
              The track turns up in their music. Nothing to send — their access is their login.
            </Text>

            {pond.error ? (
              <TouchableOpacity onPress={() => pond.setError(null)}>
                <Text style={[styles.pondError, { color: c.accentError || '#F87171' }]}>
                  {pond.error}
                </Text>
              </TouchableOpacity>
            ) : null}

            <Animated.ScrollView
              style={[styles.playlistScroll, { maxHeight: listMaxH }]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              {...SCROLL_INDICATOR}
              {...scrollProps}
            >
              {pond.loading ? (
                <Text style={[styles.empty, { color: c.textTertiary }]}>Loading…</Text>
              ) : (
                <>
                  {pond.people.map((person) => (
                    <View key={person.shareId} style={[styles.row, rowBorder]}>
                      <PersonDisc person={person} baseUrl={baseUrl} />
                      <Text style={[styles.rowLabel, { color: c.textPrimary }]} numberOfLines={1}>
                        {person.name}
                      </Text>
                      <TouchableOpacity
                        testID={`track-pond-remove-${person.userId}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Stop sharing ${title} with ${person.name}`}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        disabled={pond.busyId === person.userId}
                        onPress={async () => {
                          notifyHaptic('warning');
                          notifyHaptic(await pond.revoke(person) ? 'success' : 'error');
                        }}
                      >
                        <Text style={[styles.createText, { color: c.textSecondary }]}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  ))}

                  {pond.addable.length === 0 ? (
                    <Text style={[styles.empty, { color: c.textTertiary }]}>
                      {pond.people.length
                        ? 'Everyone in your pond has this track.'
                        : 'Nobody else is in your pond yet.'}
                    </Text>
                  ) : (
                    pond.addable.map((member) => (
                      <ActionRow
                        key={member.id}
                        testID={`track-pond-add-${member.id}`}
                        icon="plus"
                        label={member.name}
                        color={c.textPrimary}
                        style={rowBorder}
                        disabled={!!pond.busyId}
                        onPress={async () => {
                          impactHaptic('medium');
                          notifyHaptic(await pond.grant(member) ? 'success' : 'error');
                        }}
                      />
                    ))
                  )}
                </>
              )}
            </Animated.ScrollView>
          </>
        ) : (
          <>
            <View style={styles.headerRow}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Back to track options"
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                onPress={() => {
                  tapHaptic();
                  setPage('actions');
                }}
              >
                <Icon name="chevron-left" size={26} color={c.textPrimary} />
              </TouchableOpacity>
              <View style={styles.headerText}>
                <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1}>
                  Add to playlist
                </Text>
                <Text style={[styles.subtitle, { color: c.textTertiary }]} numberOfLines={1}>
                  {title}
                </Text>
              </View>
            </View>

            {/* ONE field for both jobs. It was a "New playlist…" box, which
                made finding one a scroll through every playlist you own and
                creating one the only thing the keyboard was good for. Typing
                now filters the list (fuzzily — utils/fuzzyMatch, the same
                matcher the Settings search uses), and a name that is NOT one
                of your playlists turns into the create row below. What exists
                and what doesn't are then the same gesture. */}
            <View style={[styles.newRow, rowBorder]}>
              <Icon name="magnify" size={20} color={c.textSecondary} />
              <AppTextInput
                testID="playlist-search"
                style={[styles.newInput, { color: c.textPrimary }]}
                placeholder="Search or name a playlist…"
                placeholderTextColor={c.textMuted}
                value={playlistQuery}
                onChangeText={setPlaylistQuery}
                autoCorrect={false}
                returnKeyType="done"
                // The keyboard's key never guesses between a playlist you have
                // and one you don't: it takes the ONLY match when exactly one
                // is left standing, and creates only when NOTHING matched.
                // Anything else is a tap on a row.
                //
                // Which matters more than it sounds: "down" is not "Download",
                // so a create row is showing for almost every half-typed
                // search. A Return that took the first row on screen would
                // quietly make a playlist called "down" every time somebody
                // filtered and hit the key out of habit.
                onSubmitEditing={() => {
                  const only = picks.matches.length === 1 ? picks.matches[0] : null;
                  if (only) {
                    if (currentPlaylists.includes(only)) return;
                    impactHaptic('medium');
                    onAddToPlaylist?.(only);
                    return;
                  }
                  if (picks.matches.length > 0 || !picks.createName) return;
                  impactHaptic('medium');
                  onAddToPlaylist?.(picks.createName);
                }}
              />
              {playlistQuery ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Clear playlist search"
                  testID="playlist-search-clear"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  onPress={() => {
                    tapHaptic();
                    setPlaylistQuery('');
                  }}
                >
                  <Icon name="close-circle" size={18} color={c.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Bounded so a long playlist list can't grow the card past the
                screen — it scrolls inside the card instead. */}
            <Animated.ScrollView
              style={[styles.playlistScroll, { maxHeight: listMaxH }]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              {...SCROLL_INDICATOR}
              {...scrollProps}
            >
              {/* Nothing matched, so the only thing left to do is make it:
                  first row, under the thumb, no scrolling past misses. When
                  something DID match, the same row goes at the bottom (below)
                  — a playlist you already have outranks one you have only
                  half-typed, and "down" is not "Download". */}
              {picks.createName && picks.matches.length === 0 ? createRow : null}

              {picks.matches.map((name) => {
                const already = currentPlaylists.includes(name);
                // A ticked row USED TO BE DISABLED, which left no way at all
                // to take a track off a playlist (Mark, 2026-11-18). It is a
                // toggle now: the tick still says "on this one", and the
                // trailing × says what the tap will do about it. The label
                // carries that too, because a screen reader gets the row's
                // name and not its glyphs.
                const removable = already && !!onRemoveFromPlaylist;
                return (
                  <ActionRow
                    key={name}
                    testID={`playlist-row-${name}`}
                    icon="playlist-music"
                    picture={sleeveFor?.(name)}
                    chosen={already}
                    label={name}
                    a11yLabel={removable ? `${name}, remove from this playlist` : name}
                    color={already ? tintInk : c.textPrimary}
                    style={rowBorder}
                    trail={removable ? 'close' : null}
                    // Still inert when there is nowhere for a removal to go —
                    // the recordings' own picker passes no remove handler.
                    disabled={already && !removable}
                    onPress={() => {
                      impactHaptic('medium');
                      if (removable) onRemoveFromPlaylist(name);
                      else onAddToPlaylist?.(name);
                    }}
                  />
                );
              })}

              {picks.createName && picks.matches.length > 0 ? createRow : null}

              {/* Only when the list is empty for a reason the create row
                  does not already answer: nothing typed and nothing to show. */}
              {playlists.length === 0 && !picks.createName ? (
                <Text style={[styles.empty, { color: c.textTertiary }]}>
                  No playlists yet — type a name above to make the first one.
                </Text>
              ) : null}
            </Animated.ScrollView>
          </>
        )}
      </Animated.View>
      </Reanimated.View>
    </View>
  );
}

/**
 * One person's disc — their picture where they have set one, the generated
 * animal underneath as the fallback rather than instead of it (STYLE-RULES §5).
 */
function PersonDisc({ person, size = 24, baseUrl }) {
  const uri = resolveAvatarUrl(person.avatarUrl, baseUrl);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
      <AnimalAvatar id={person.userId || person.id} size={size} fallbackLabel={person.name} />
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFillObject}
          contentFit="cover"
          transition={120}
          recyclingKey={`disc:${uri}`}
        />
      ) : null}
    </View>
  );
}

function ActionRow({
  icon, label, color, onPress, style, disabled, chevron, testID, trail, a11yLabel,
  /** What stands in the icon's place: a playlist's covers. */
  picture,
  /** In a list to pick from: this one is picked. Undefined anywhere else. */
  chosen,
}) {
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      // A row whose tap does something its LABEL does not say gets to say so
      // here — the playlist rows that remove rather than add.
      accessibilityLabel={a11yLabel || label}
      accessibilityState={chosen === undefined ? undefined : { selected: chosen }}
      activeOpacity={0.7}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, picture && styles.rowPictured, style, disabled && styles.rowDisabled]}
    >
      {picture || <Icon name={icon} size={20} color={color} />}
      <Text style={[styles.rowLabel, { color }]} numberOfLines={1}>
        {label}
      </Text>
      {chosen ? <Icon name="check" size={18} color={color} /> : null}
      {trail ? <Icon name={trail} size={18} color={color} /> : null}
      {chevron ? <Icon name="chevron-right" size={20} color={color} /> : null}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  /**
   * ABOVE EVERYTHING IT CAN BE DRAWN BESIDE.
   *
   * Mark, 2026-11-18: the ⋯ card has to be on top "even when you are within
   * an overlay inset like a playlist overlay". Tree order alone was not
   * enough: a nested EdgeSwipePage renders as an in-tree layer at zIndex 150
   * (its `overlay` form), so a sheet that is a LATER sibling of the page it
   * was opened from still lost to it. 400 clears that and the vault's own
   * 200, and is under nothing this is ever a sibling of.
   *
   * It is the other half of the fix — MusicVault draws this inside whichever
   * full-screen page is up, because each of those is a real Modal and no
   * z-index reaches across one.
   */
  layer: { zIndex: 400, elevation: 400 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.5)' },
  // The bottom pin lives on the ANCHOR (which carries the keyboard lift), not
  // on the card — so the card's transform stays free for the open/drag motion.
  cardAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  card: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  grabArea: { alignItems: 'center', paddingTop: 8, paddingBottom: 6 },
  grabber: { width: 38, height: 4, borderRadius: 2 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12 },
  headerText: { flex: 1 },
  art: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  // As tall as the rows beside it: the cover is taller than the glyph.
  rowPictured: { paddingVertical: 8 },
  rowDisabled: { opacity: 0.55 },
  rowLabel: { flex: 1, fontSize: 15, fontWeight: '600' },
  newRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  newInput: {
    ...INPUT_FIELD,
    flex: 1,
    fontSize: 15,
    height: 34,
  },
  createText: { fontSize: 14, fontWeight: '700' },
  // The height is supplied inline (LIST_WINDOW, plus whatever the pull
  // has bought) — a fixed one here would win over nothing and confuse the
  // next reader into thinking the window is fixed.
  playlistScroll: {},
  empty: { fontSize: 13, paddingHorizontal: 18, paddingVertical: 18, lineHeight: 18 },
  pondNote: { fontSize: 12.5, paddingHorizontal: 18, paddingBottom: 12, lineHeight: 17 },
  pondError: { fontSize: 12.5, paddingHorizontal: 18, paddingBottom: 10 },
});
