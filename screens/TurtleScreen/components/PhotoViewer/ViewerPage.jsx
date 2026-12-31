/**
 * ViewerPage — one page of the viewer. Dumb on purpose.
 *
 * A page is a full-screen absolutely positioned view whose transform is a pure
 * function of the stage's shared values (useAnimatedStyle → no JS on a gesture
 * frame), and whose content is ONE expo-image (or one expo-video view), over the
 * tile's own picture until it has arrived (utils/viewerPicture). The page on
 * screen asks for its picture at once; a neighbour asks when MediaGallery's HD
 * manager says it is on the phone, so it never competes with the photo being
 * looked at. That flag flips only on quiet frames. No dwell timers, no commit
 * latches, no drag subscriptions — every one of those used to live in a cell
 * and could fire React state on the frame a finger landed.
 *
 * Layout (spec §5):
 *   translateX = pageTranslate(index, active, pagerX) + (isActive ? dragX : 0)
 *   translateY = isActive ? dragY : 0
 *   scale      = isActive ? dismissScale(dragY) × (zoomOwner ? scale : 1) : 1
 *   opacity    = isActive ? fade(openProgress) : (dragY > 0 || openProgress < 1 ? 0 : 1)
 * The zoom transform belongs to `zoomIndex`, which lags `activeIndex` until a
 * page settle finishes, so a zoomed page stays zoomed while it slides out and
 * the incoming page never inherits it. Neighbours vanish during a pull and
 * during the open/close pop, because scaling the active page about its centre
 * would otherwise let the next page peek in from the side.
 *
 * The tile crop: inside the page sits a FRAME that clips the media. At rest
 * (openProgress 1) it is the whole page, so nothing is cropped; as the pop
 * runs toward 0 — opening out of a grid tile, or flying back into one — it
 * closes down to a square the size of the photo's letterboxed short side,
 * centred, while the page fades. Combined with the stage scaling to the tile,
 * the picture ends as a tile-shaped, cover-cropped square exactly where the
 * tile is (iOS Photos' shared-element feel). The frame's aspect comes from
 * the ACTIVE photo; neighbours are hidden whenever the frame is not full.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { VideoView } from 'expo-video';
import { useAppVideoPlayer } from '../../../../utils/useAppVideoPlayer';

import { useMusicPlayer } from '../../../../context/MusicPlayerContext';
import { useOfflineMedia } from '../../../../context/OfflineMediaContext';
import { dismissScale, pageTranslate } from '../../../../utils/viewerGestureMath';
import { containSize } from '../../../../utils/zoomMath';
import { rotationOf } from '../../../../utils/mediaRotation';
import { photoShape } from '../../../../utils/photoShape';
import { photoBox, pictureSources, tileBox, tileSource } from '../../../../utils/viewerPicture';
import { useHdReady, useIsActive, useMotionPlaying } from './stores';

/**
 * On the way OUT the picture does not fade at all: it stays fully opaque for
 * the whole flight and switches off the instant it is on its tile (the last
 * ~2 % of the curve is sub-pixel motion), handing over to the thumbnail
 * underneath. A gradual fade read as the picture dissolving in mid-air.
 */
const ARRIVAL = 0.02;
/** Seconds between the player's time reports while a video is active. */
const TIME_UPDATE_INTERVAL = 0.25;
/**
 * Fullscreen = landscape, and turning the phone back upright leaves it.
 *
 * `autoExitOnRotate` waits until the phone has actually been ROTATED INTO
 * landscape before it will act on a rotation out of it — otherwise entering
 * fullscreen while holding the phone upright would exit immediately. So a
 * video opened with the fullscreen key, then turned sideways, then turned
 * back, ends where it started. (It also does nothing if rotation lock is on,
 * which is the correct reading of that setting.)
 */
const FULLSCREEN_OPTIONS = { enable: true, orientation: 'landscape', autoExitOnRotate: true };

function usePageStyle(index, sv) {
  return useAnimatedStyle(() => {
    const active = index === sv.activeIndex.value;
    const zoomOwner = index === sv.zoomIndex.value;
    const p = Math.min(1, Math.max(0, sv.openProgress.value));
    const x = pageTranslate(index, sv.activeIndex.value, sv.pagerX.value, sv.pageW) + (active ? sv.dragX.value : 0);
    const y = active ? sv.dragY.value : 0;
    const pull = active ? dismissScale(sv.dragY.value, sv.height) : 1;
    const zoom = zoomOwner ? sv.scale.value : 1;
    const zx = zoomOwner ? sv.tx.value : 0;
    const zy = zoomOwner ? sv.ty.value : 0;
    const hidden = !active && (sv.dragY.value > 0 || p < 1);
    const arrived = sv.closing.value === 1 && p <= ARRIVAL;
    return {
      opacity: hidden || arrived ? 0 : 1,
      transform: [
        { translateX: x + zx },
        { translateY: y + zy },
        { scale: pull * zoom },
      ],
    };
  }, [index, sv]);
}

/** The clipping frame: full page at rest, a centred square at the tile. */
function useFrameStyle(sv) {
  return useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, sv.openProgress.value));
    const content = containSize(sv.width, sv.height, sv.aspect.value);
    const side = Math.min(content.width, content.height);
    const fw = side + (sv.width - side) * p;
    const fh = side + (sv.height - side) * p;
    return {
      width: fw,
      height: fh,
      left: (sv.width - fw) / 2,
      top: (sv.height - fh) / 2,
    };
  }, [sv]);
}

/** The media stays page-sized and page-centred inside the moving frame. */
function useMediaStyle(sv) {
  return useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, sv.openProgress.value));
    const content = containSize(sv.width, sv.height, sv.aspect.value);
    const side = Math.min(content.width, content.height);
    const fw = side + (sv.width - side) * p;
    const fh = side + (sv.height - side) * p;
    return {
      left: (fw - sv.width) / 2,
      top: (fh - sv.height) / 2,
    };
  }, [sv]);
}

// ── Photo ────────────────────────────────────────────────────────────────────
/** The tile stays under the photo this long after it landed: its fade-in. */
const TILE_LINGERS_MS = 240;

/** What stands in for a picture on its way: the tile's own, over its blur. */
const StandIn = React.memo(({ item, aspect, width, height, getFullUrl }) => {
  const tile = tileSource(item, getFullUrl);
  const blur = item.blurhash ? { blurhash: item.blurhash } : null;
  return (
    <>
      {aspect > 0 && !!blur && (
        <Image source={blur} style={photoBox(aspect, width, height)} contentFit="fill" />
      )}
      {(!!tile || !!blur) && (
        <Image
          source={tile ? { uri: tile } : blur}
          style={tileBox(aspect, width, height)}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={item.id}
          placeholder={blur}
          placeholderContentFit="cover"
        />
      )}
    </>
  );
});
StandIn.displayName = 'StandIn';

const PhotoBody = React.memo(({ item, isActive, hdStore, getFullUrl, onAspect, width, height }) => {
  const hdReady = useHdReady(hdStore, item.id);
  const { uriFor } = useOfflineMedia();
  // A picture the user kept: read the local file and nothing else. These are
  // the display tier's own bytes, so this is the same picture the HD path
  // would have fetched — it just doesn't need the pond to be reachable.
  const offlineUri = uriFor(item.id);

  // Best address first; `failed` counts the ones that did not answer. Coming
  // back to the photo starts over, so a dropped connection is not remembered.
  const [failed, setFailed] = useState(0);
  useEffect(() => { if (isActive) setFailed(0); }, [isActive]);
  const sources = pictureSources(item, getFullUrl);
  const uri = offlineUri || (isActive || hdReady ? (sources[failed] || null) : null);

  // The shape as DRAWN, always reported: the pond's own numbers are missing for
  // two photos in three and on their side for one in twelve (utils/photoShape).
  const [seen, setSeen] = useState(0);
  const [landed, setLanded] = useState(false);
  const [standIn, setStandIn] = useState(true);
  const handleLoad = useCallback((e) => {
    const src = e?.source || e?.nativeEvent?.source || {};
    if (src.width > 0 && src.height > 0) {
      setSeen(src.width / src.height);
      onAspect?.(item.id, src.width / src.height);
    }
    setLanded(true);
  }, [onAspect, item.id]);
  useEffect(() => {
    if (!landed) return undefined;
    const t = setTimeout(() => setStandIn(false), TILE_LINGERS_MS);
    return () => clearTimeout(t);
  }, [landed]);

  const handleError = useCallback((e) => {
    // Degraded, not broken: the previous texture stays visible.
    try {
      const native = e?.nativeEvent || e || {};
      console.warn('[PhotoViewer] image load failed:', JSON.stringify({
        uri, mediaId: item.id, hdReady, error: native?.error || native?.message || String(native),
      }));
    } catch { /* logger must never throw */ }
    if (!offlineUri) setFailed((n) => n + 1);
  }, [uri, item.id, hdReady, offlineUri]);

  return (
    <>
      {standIn && (
        <StandIn item={item} aspect={photoShape(item, seen)} width={width} height={height} getFullUrl={getFullUrl} />
      )}
      <Image
        source={uri ? { uri } : null}
        style={StyleSheet.absoluteFillObject}
        contentFit="contain"
        transition={160}
        recyclingKey={item.id}
        // On disk, not in memory: three pages are mounted, and those are the
        // only full-size pictures held. Leafing through a hundred photos used to
        // keep a hundred of them, 4 to 8 MB each, until the phone complained.
        cachePolicy="disk"
        onLoad={handleLoad}
        onError={handleError}
        accessibilityLabel={item.filename || 'Photo'}
      />
    </>
  );
});
PhotoBody.displayName = 'PhotoBody';

// ── Live Photo motion ────────────────────────────────────────────────────────
/**
 * The ~3s clip of a Live Photo, played over its own still while a finger is
 * held down. Mounted ONLY while playing: `useVideoPlayer` is a hook, so the
 * only way to not pay for a player on every live photo in the mounted window
 * is for the component holding it not to exist. Unmounting is also what stops
 * playback and releases the decoder — there is no pause path to get wrong.
 *
 * Silent, and mixing. Photos plays the audio on a long press; here the viewer
 * may be sitting over the music player, and stealing the audio session for
 * three seconds of room tone would be a bad trade. `muted` keeps the session
 * untouched (see VideoBody for the same reasoning at length).
 *
 * ROTATION. The still is rotated by the POND — `rotatedUrl` asks for an
 * already-turned image — but the clip is stored as the phone recorded it. So
 * the angle is applied here, with the same frame swap the photo editor uses:
 * on a quarter turn the width and height are exchanged BEFORE the rotation, so
 * the turned video lands inside the stage instead of overflowing it. Without
 * this a rotated Live Photo plays sideways the moment you touch it.
 */
const MotionBody = React.memo(({ item, getFullUrl, width, height }) => {
  const source = getFullUrl(item.motionUrl);
  const player = useAppVideoPlayer(source, (p) => {
    p.loop = false;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
    p.play();
  });

  const degrees = rotationOf(item);
  const quarterTurn = degrees % 180 !== 0;
  const frame = quarterTurn ? { width: height, height: width } : { width, height };

  return (
    <VideoView
      style={[frame, degrees ? { transform: [{ rotate: `${degrees}deg` }] } : null]}
      player={player}
      contentFit="contain"
      nativeControls={false}
      testID={`viewer-motion-${item.id}`}
    />
  );
});
MotionBody.displayName = 'MotionBody';

// ── Video ────────────────────────────────────────────────────────────────────
const VideoBody = React.memo(({ item, isActive, getFullUrl, onVideoControls, onVideoState, width, height }) => {
  const sourceUrl = getFullUrl(item.rawUrl || item.url || '');
  const { pause: pauseMusic } = useMusicPlayer();
  // The native player view, for fullscreen. expo-video presents its own
  // AVPlayerViewController, which overrides `supportedInterfaceOrientations`
  // while fullscreen — that is what lets the video turn landscape inside an
  // app whose every other screen is portrait.
  const viewRef = useRef(null);
  const player = useAppVideoPlayer(sourceUrl, (p) => {
    // No loop: a video plays to its end and PAUSES there, like Photos; play
    // from the end starts it over (see togglePlay).
    p.loop = false;
    p.muted = true;
    p.timeUpdateEventInterval = TIME_UPDATE_INTERVAL;
    // Opening a video preview must NOT stop whatever the music player is
    // playing: 'auto' claims the audio session as soon as playback starts,
    // muted or not. Muted playback mixes; the session is taken only when the
    // user asks to hear this video.
    p.audioMixingMode = 'mixWithOthers';
  });

  // Truth about the player, from its own events — the play/pause and mute
  // icons follow this, never an optimistic guess that the native side may
  // not have honoured yet.
  const [state, setState] = useState({ playing: false, muted: true, currentTime: 0, duration: 0 });
  const stateRef = useRef(state);
  stateRef.current = state;
  // While the scrubber's finger is down: playback paused, the player's own
  // time reports ignored (they would fight the finger), and whether to resume.
  const scrubRef = useRef({ active: false, resume: false });
  // Its tile stands in until there is a frame to show.
  const [drawn, setDrawn] = useState(false);
  // A neighbour reads ahead two seconds, enough to start on arrival, and leaves
  // the connection (and the memory) to the page being looked at.
  useEffect(() => {
    try {
      player.bufferOptions = { preferredForwardBufferDuration: isActive ? 0 : 2 };
    } catch { /* a player already let go */ }
  }, [isActive, player]);
  // Native controls, on ONLY while fullscreen — see enterFullscreen below.
  const [fullscreenControls, setFullscreenControls] = useState(false);
  const pendingFullscreenRef = useRef(false);

  useEffect(() => {
    if (isActive) {
      player.play();
    } else {
      player.pause();
      player.currentTime = 0;
      player.muted = true;
      player.audioMixingMode = 'mixWithOthers';
    }
  }, [isActive, player]);

  useEffect(() => {
    if (!isActive || typeof player.addListener !== 'function') return undefined;
    const subs = [
      player.addListener('playingChange', (e) => {
        const playing = typeof e?.isPlaying === 'boolean' ? e.isPlaying : !!player.playing;
        setState((s) => (s.playing === playing ? s : { ...s, playing }));
      }),
      player.addListener('mutedChange', (e) => {
        const muted = typeof e?.muted === 'boolean' ? e.muted : !!player.muted;
        setState((s) => (s.muted === muted ? s : { ...s, muted }));
      }),
      player.addListener('timeUpdate', (e) => {
        if (scrubRef.current.active) return;
        const currentTime = Number.isFinite(e?.currentTime) ? e.currentTime : 0;
        const duration = Number.isFinite(player.duration) ? player.duration : 0;
        setState((s) => ({ ...s, currentTime, duration }));
      }),
      // The end: stay on the last frame, paused, with the bar full.
      player.addListener('playToEnd', () => {
        const duration = Number.isFinite(player.duration) ? player.duration : 0;
        setState((s) => ({ ...s, playing: false, currentTime: duration || s.currentTime, duration: duration || s.duration }));
      }),
    ];
    // Seed from the player: it may already be playing/loaded by now.
    setState({
      playing: !!player.playing,
      muted: player.muted !== false,
      currentTime: Number.isFinite(player.currentTime) ? player.currentTime : 0,
      duration: Number.isFinite(player.duration) ? player.duration : 0,
    });
    return () => subs.forEach((s) => { try { s?.remove?.(); } catch { /* already gone */ } });
  }, [isActive, player]);

  // Hand the shell the live state while active — the chrome draws from it.
  useEffect(() => {
    if (!isActive || !onVideoState) return undefined;
    onVideoState(item.id, state);
    return undefined;
  }, [isActive, onVideoState, item.id, state]);

  // The chrome owns the buttons; the active video page lends it the player.
  useEffect(() => {
    if (!isActive || !onVideoControls) return undefined;
    const controls = {
      togglePlay: () => {
        const next = !player.playing;
        if (next) {
          // Play from the end = start over.
          const { currentTime, duration } = stateRef.current;
          if (duration > 0 && currentTime >= duration - 0.05) {
            player.currentTime = 0;
            setState((s) => ({ ...s, currentTime: 0 }));
          }
          player.play();
        } else {
          player.pause();
        }
        // Reflect immediately; the playingChange event confirms or corrects.
        setState((s) => ({ ...s, playing: next }));
      },
      // Unmuting is the ONLY thing that stops the music: the user explicitly
      // asked to hear this video. Re-muting hands the session back.
      toggleMute: () => {
        const nextMuted = !player.muted;
        player.muted = nextMuted;
        player.audioMixingMode = nextMuted ? 'mixWithOthers' : 'doNotMix';
        if (!nextMuted) pauseMusic?.();
        setState((s) => ({ ...s, muted: nextMuted }));
      },
      seekTo: (seconds) => {
        const duration = stateRef.current.duration || (Number.isFinite(player.duration) ? player.duration : 0);
        const t = Math.min(Math.max(0, seconds), duration > 0 ? duration : seconds);
        player.currentTime = t;
        setState((s) => ({ ...s, currentTime: t }));
      },
      // iOS pauses while you scrub and resumes where you let go. Seeking a
      // playing player dozens of times a second is what made the timeline
      // jump: every seek restarted decoding and reported stale times back.
      beginScrub: () => {
        if (scrubRef.current.active) return;
        scrubRef.current = { active: true, resume: !!player.playing };
        if (player.playing) player.pause();
      },
      endScrub: () => {
        const { active, resume } = scrubRef.current;
        if (!active) return;
        scrubRef.current = { active: false, resume: false };
        if (resume) player.play();
      },
      // Hand the video to the native fullscreen player: landscape, the
      // platform's own controls, and back out when the phone is turned upright
      // again.
      //
      // The controls are the whole reason this is a two-step. The docs say
      // fullscreen enables them "regardless", and it doesn't: presented from a
      // view with `nativeControls={false}`, fullscreen is a bare landscape
      // rectangle — no timeline, no pause, and NO WAY OUT short of guessing
      // that turning the phone upright works. So the flag is flipped first and
      // the presentation is opened on the next frame, once that prop has
      // actually reached the native view; `onFullscreenExit` puts it back so
      // the inline video returns to the viewer's own chrome.
      enterFullscreen: () => { pendingFullscreenRef.current = true; setFullscreenControls(true); },
    };
    onVideoControls(item.id, controls);
    return () => onVideoControls(item.id, null);
  }, [isActive, player, item.id, onVideoControls, pauseMusic]);

  // Second half of enterFullscreen: present once `nativeControls` has been
  // committed to the native view. A frame, not a promise — there is no signal
  // for "the prop landed", and opening in the same tick presents the player
  // that was still built without controls.
  useEffect(() => {
    if (!fullscreenControls || !pendingFullscreenRef.current) return undefined;
    const id = requestAnimationFrame(() => {
      pendingFullscreenRef.current = false;
      try {
        const p = viewRef.current?.enterFullscreen?.();
        // A rejected promise here is a redbox in dev and nothing useful in
        // release — the video simply stays inline.
        if (p && typeof p.catch === 'function') p.catch(() => { setFullscreenControls(false); });
      } catch { setFullscreenControls(false); /* no native view yet */ }
    });
    return () => cancelAnimationFrame(id);
  }, [fullscreenControls]);

  // A page that goes inactive (swiped past, viewer closed) can't be left
  // holding the fullscreen flag — it would come back wearing platform controls
  // over the viewer's own chrome.
  useEffect(() => {
    if (isActive) return undefined;
    pendingFullscreenRef.current = false;
    setFullscreenControls(false);
    return undefined;
  }, [isActive]);

  return (
    <>
    {!drawn && <StandIn item={item} aspect={0} width={width} height={height} getFullUrl={getFullUrl} />}
    <VideoView
      ref={viewRef}
      onFirstFrameRender={() => setDrawn(true)}
      style={StyleSheet.absoluteFillObject}
      player={player}
      contentFit="contain"
      // Inline, the viewer's own chrome IS the controls. Fullscreen gets the
      // platform's — timeline, pause, and the Done/back affordance that gets
      // you out of landscape — which only happens if this is true before the
      // presentation opens.
      nativeControls={fullscreenControls}
      fullscreenOptions={FULLSCREEN_OPTIONS}
      // Covers every way out: Done, the back gesture, and the rotate-upright
      // auto-exit. Whichever fired, the inline video goes back to bare.
      onFullscreenExit={() => { pendingFullscreenRef.current = false; setFullscreenControls(false); }}
    />
    </>
  );
});
VideoBody.displayName = 'VideoBody';

// ── The page ─────────────────────────────────────────────────────────────────
export const ViewerPage = React.memo(({
  item, index, sv, activeStore, hdStore, motionStore, getFullUrl, onAspect, onVideoControls, onVideoState,
}) => {
  const isActive = useIsActive(activeStore, item.id);
  const motionPlaying = useMotionPlaying(motionStore, item.id);
  const style = usePageStyle(index, sv);
  const frameStyle = useFrameStyle(sv);
  const mediaStyle = useMediaStyle(sv);
  const frame = useMemo(() => ({ width: sv.width, height: sv.height }), [sv.width, sv.height]);

  return (
    <Animated.View
      style={[styles.page, frame, style]}
      collapsable={false}
      pointerEvents="none"
      testID={`viewer-page-${item.id}`}
    >
      <Animated.View style={[styles.frame, frameStyle]} collapsable={false}>
        <Animated.View style={[styles.media, frame, mediaStyle]} collapsable={false}>
          {item.type === 'video' ? (
            <VideoBody
              item={item}
              isActive={isActive}
              getFullUrl={getFullUrl}
              onVideoControls={onVideoControls}
              onVideoState={onVideoState}
              width={sv.width}
              height={sv.height}
            />
          ) : (
            <>
              <PhotoBody
                item={item}
                isActive={isActive}
                hdStore={hdStore}
                getFullUrl={getFullUrl}
                onAspect={onAspect}
                width={sv.width}
                height={sv.height}
              />
              {/* The clip sits OVER the still rather than replacing it, so the
                  frame underneath is still there the instant the finger lifts
                  and this unmounts — no gap, no reload, no blurhash flash. */}
              {motionPlaying && !!item.motionUrl && (
                <View style={styles.motion} pointerEvents="none">
                  <MotionBody
                    item={item}
                    getFullUrl={getFullUrl}
                    width={sv.width}
                    height={sv.height}
                  />
                </View>
              )}
            </>
          )}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
});
ViewerPage.displayName = 'ViewerPage';

const styles = StyleSheet.create({
  page: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  // Transparent, not black: the backdrop behind the stage is the black. A
  // black box would shrink and fly along with the photo on a pull-down, and
  // iOS moves only the picture.
  frame: {
    position: 'absolute',
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  media: {
    position: 'absolute',
  },
  // Centres the clip's (possibly axis-swapped) frame over the still.
  motion: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default ViewerPage;
