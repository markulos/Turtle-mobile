/**
 * PdfViewer — read a PDF without leaving Turtle.
 *
 * Tapping a document used to mean the system share sheet: Quick Look opens
 * over the app, in Apple's chrome, and backing out of it is a different
 * gesture to every other page in the vault. For the one document type we can
 * actually render ourselves, this is the house page instead — same
 * EdgeSwipePage push, same header shape as FolderPage — with the controls a
 * reader wants and nothing else.
 *
 * The one house habit it does NOT keep is the left-edge swipe back, because a
 * zoomed page needs that finger for panning. See the note at the EdgeSwipePage
 * below.
 *
 * CONTROLS, deliberately few:
 *   · page back / forward, with "4 of 31" between them
 *   · fit width ↔ fit page
 *   · the live zoom, but only once you have zoomed (pinch and double-tap are
 *     the native gestures and need no buttons; a "100%" that never changes is
 *     just noise on the bar) — and tapping it puts the page back to the fit,
 *     which is the way out of a deep zoom. See MIN_VISIBLE_PAGE_FRACTION for
 *     how deep that goes and why it is written as a fraction of the page
 *   · Open in … — the old share-sheet path, kept for printing, marking up, or
 *     anything PDFKit won't do
 *
 * The bytes come from ensureLocalCopy, the same cache the share path fills, so
 * a document you have already opened renders straight from disk and works with
 * the pond unreachable.
 *
 * react-native-pdf is required LAZILY and defensively — utils/pdfRenderer
 * explains why and is shared with the canvas, which draws a board's PDF item
 * the same way. Absent → we fall through to the share sheet, which is exactly
 * where this document used to open anyway.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { insetRule } from '../../../../utils/surfaceDepth';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import EdgeSwipePage from '../EdgeSwipePage';
import { tapHaptic, impactHaptic, notifyHaptic } from '../../../../utils/haptics';
import { DOUBLE_TAP } from '../../../../utils/pressBehavior';
import { DOUBLE_TAP_SCALE } from '../../../../utils/zoomMath';
import { useHideDock } from '../../../../context/ChromeContext';
import { ensureLocalCopy, shareDocument } from './documentOpen';
import { messageOf } from './filesUtils';
import PdfIndexPanel from './PdfIndexPanel';
import { flattenOutline } from './pdfOutline';
import { getPdfModule } from '../../../../utils/pdfRenderer';

// 0 = fit width, 2 = fit both (whole page). react-native-pdf's own fitPolicy
// values; named here so the toggle below reads as what it does.
const FIT_WIDTH = 0;
const FIT_PAGE = 2;

/**
 * How far in a pinch may go, written as the least of the page you can be
 * looking at rather than as a magnification.
 *
 * ── Why this is the honest way to express it ────────────────────────────
 * react-native-pdf's `scale` is relative to the FITTED page, not to the
 * document's natural size: the native side keeps `fixScaleFactor` (view ÷ page
 * along whichever axis the fit policy chose) and sets the real
 * PDFKit scale to `fixScaleFactor * scale` (RNPDFPdfView.mm, ~line 454).
 *
 * The useful consequence: along that axis, the fraction of the PAGE on screen
 * is exactly `1 / scale`. So a cap is naturally stated as "you may zoom until
 * only this much of the page is left", and it means the same thing on every
 * document — 1% of an A4 letter and 1% of an A1 drawing both fill the screen,
 * which a fixed "10x" does not. No page measuring is needed to honour it.
 *
 * 1% of a 1000-point-wide page is 10 points across the screen. That is the
 * point: deep enough to look at the hairline rather than the drawing.
 *
 * NOTE: a SCANNED pdf is a bitmap and will go soft long before this — its
 * limit is the resolution it was scanned at, not the cap. A vector one
 * (anything drawn or typeset) stays sharp all the way down, because PDFKit
 * re-renders the curves at whatever scale it is asked for.
 */
const MIN_VISIBLE_PAGE_FRACTION = 0.01;
const MAX_ZOOM = 1 / MIN_VISIBLE_PAGE_FRACTION;

/**
 * What a double-tap should do from where you are.
 *
 *   null  → back to the fitted page (you are zoomed in)
 *   n     → zoom to n (you are at the fit)
 *
 * `requested` is the scale last ASKED for, which is not the same thing as the
 * scale you are at: Fabric only pushes a prop it sees CHANGE, so asking for
 * 2.5 when 2.5 was the last request is a no-op on the native side. Pinching
 * back to the fit by hand and then double-tapping is exactly that case — the
 * live scale says 1, the last request still says 2.5 — so the ask is nudged by
 * a thousandth to make it a different number. 2.5 and 2.501 are the same page
 * to the eye and to PDFKit.
 *
 * The 5% slack on "zoomed" is the canvas's (utils/canvasView.doubleTapScale):
 * a pinch that lands at 1.004 is a fit, not a zoom.
 */
export function doubleTapTarget(scale, requested) {
  const now = Number.isFinite(scale) ? scale : 1;
  if (now > 1.05) return null;
  const asked = Number.isFinite(requested) ? requested : 1;
  return Math.abs(asked - DOUBLE_TAP_SCALE) < 1e-3 ? DOUBLE_TAP_SCALE + 1e-3 : DOUBLE_TAP_SCALE;
}

// The lazy, defensive require lives in utils/pdfRenderer — the canvas draws
// pages too and the guard is not worth having twice. Re-exported because
// FolderPage asks `canRenderPdf()` before routing a row here, and has always
// asked this module.
export { canRenderPdf, __resetPdfModuleForTests } from '../../../../utils/pdfRenderer';

function BarKey({ icon, label, onPress, disabled, theme, testID }) {
  const c = theme.colors;
  return (
    <Pressable
      onPress={onPress}
      onPressIn={disabled ? undefined : tapHaptic}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      hitSlop={8}
      style={({ pressed }) => [styles.barKey, { opacity: disabled ? 0.3 : pressed ? 0.6 : 1 }]}
      testID={testID}
    >
      <Icon name={icon} size={22} color={c.textPrimary} />
    </Pressable>
  );
}

export default function PdfViewer({ visible, item, onClose, getFullUrl, theme }) {
  const c = theme.colors;
  const danger = c.accentError || '#e5484d';
  const insets = useSafeAreaInsets();
  const Pdf = getPdfModule();
  // Reading is a full-screen job: the dock goes while this page is up and
  // comes back when it closes (the hold is released on unmount, so a swipe
  // back returns it as reliably as the chevron does). This is also why the
  // bar below measures off the bare safe area and NOT a tab-bar height —
  // there is no tab bar underneath it any more.
  useHideDock(visible);

  const [uri, setUri] = useState(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [fit, setFit] = useState(FIT_WIDTH);
  const [scale, setScale] = useState(1);
  const pdfRef = useRef(null);
  /**
   * The page we are ASKING the renderer to go to — deliberate jumps only.
   *
   * This is NOT the page you are on. `page` above is that, and feeding it back
   * into the renderer's `page` prop is what made scrolling snap back: every
   * `onPageChanged` re-rendered with a new `page` prop, the native view took
   * that as a fresh instruction and re-anchored the scroll, which reported
   * another page change… a loop that pins the document to whichever page it
   * started the fight on (page 10 of 11, in the report). react-native-pdf's
   * `componentDidUpdate` only watches `source`, so `page` reaches the native
   * side as a raw prop with no guard of its own — the guard has to be here.
   *
   * So: only the page keys and the fit toggle move this. A scroll never does.
   */
  const [jumpTo, setJumpTo] = useState(1);
  // The document's own table of contents, flattened (see pdfOutline.js), plus
  // which list the index panel is showing.
  const [outline, setOutline] = useState([]);
  const [indexOpen, setIndexOpen] = useState(false);
  const [indexMode, setIndexMode] = useState('outline');
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const name = item?.originalName || item?.filename || 'Document';

  // Fetch on OPEN, not on mount: the viewer is mounted by the folder page for
  // whichever row was tapped, and a document swapped underneath it must not
  // keep the previous one's bytes on screen.
  useEffect(() => {
    if (!visible || !item) return undefined;
    let cancelled = false;
    setUri(null);
    setError(null);
    setProgress(0);
    setPage(1);
    setPageCount(0);
    setScale(1);
    setJumpTo(1);
    setOutline([]);
    setIndexOpen(false);
    setIndexMode('outline');
    (async () => {
      try {
        const res = await ensureLocalCopy(item, { getFullUrl, onProgress: (p) => { if (!cancelled) setProgress(p); } });
        if (!cancelled) setUri(res.uri);
      } catch (e) {
        if (!cancelled) { notifyHaptic('error'); setError(messageOf(e)); }
      }
    })();
    return () => { cancelled = true; };
  }, [visible, item, getFullUrl]);

  // A key press IS a deliberate jump, so both halves move: the imperative
  // call (which reaches the native view without a re-render) and `jumpTo`
  // (so a later re-render re-sends the same value rather than an old one).
  // Belt and braces on purpose — when the target happens to equal `jumpTo`
  // already, the prop doesn't change and the ref call is what does the work.
  // The one place a page change is COMMANDED rather than observed. Both the
  // keys and the index panel go through it, so there is a single definition of
  // "move the reader" (and a single place the jumpTo/ref pairing lives).
  const goToPage = useCallback((target) => {
    const next = Math.min(Math.max(1, Math.round(target) || 1), Math.max(1, pageCount || 1));
    if (next === page) return;
    setPage(next);
    setJumpTo(next);
    pdfRef.current?.setPage?.(next);
  }, [page, pageCount]);

  const go = useCallback((delta) => {
    impactHaptic('light');
    goToPage(page + delta);
  }, [page, goToPage]);

  // fitPolicy is consumed once, when the renderer mounts, so the toggle
  // remounts it under a new key and hands back the page you were on. One
  // deliberate tap, one reload from a file already on disk — cheap, and the
  // alternative (no fit control at all) is the thing readers actually miss on
  // a scanned A4 page that arrives too small to read.
  const toggleFit = useCallback(() => {
    impactHaptic('light');
    setJumpTo(page);
    setScale(1);
    setZoomTo(1);   // remounts, so the requested scale resets with it
    setFit((f) => (f === FIT_WIDTH ? FIT_PAGE : FIT_WIDTH));
  }, [page]);

  const openInOtherApp = useCallback(async () => {
    try {
      await shareDocument(item, { getFullUrl });
    } catch (e) {
      notifyHaptic('error');
      setError(messageOf(e));
    }
  }, [item, getFullUrl]);

  /**
   * Back to the fitted page, in one tap, from however far in you are.
   *
   * Pinching out of 100x takes a dozen gestures, and the only existing way
   * back was the fit key — which also flips you to the other fit policy, so it
   * takes two presses and leaves you somewhere you did not ask to be. Deep
   * zoom without a way out is a trap, so the zoom readout IS the way out: it
   * is already on the bar, and it is only ever there when there is something
   * to undo.
   *
   * The remount (via `fit`'s key) is what actually resets the native view —
   * the same mechanism the fit toggle uses — because `scale` as a prop is
   * clamped and re-applied, not re-anchored. Flipping to the same value would
   * not remount, so this re-keys on a counter instead.
   */
  const [zoomResets, setZoomResets] = useState(0);
  const resetZoom = useCallback(() => {
    impactHaptic('light');
    setJumpTo(page);
    setScale(1);
    // The REQUESTED scale too, not just the reported one: the remount below
    // mounts the renderer with `scale={zoomTo}`, so a stale 2.5 left over from
    // a double-tap would bring the page back zoomed — a reset that resets to
    // the wrong place.
    setZoomTo(1);
    setZoomResets((n) => n + 1);
  }, [page]);

  /**
   * DOUBLE-TAP: IN, THEN BACK TO THE FIT. Ours, not the renderer's.
   *
   * Mark, 2026-11-22: "make double click zoom in and then while zoomed in make
   * double click go back to 100% (fit to screen), but make on double click
   * super zoom be possible on pinch zoom."
   *
   * ── Why the native one could not do it ──────────────────────────────────
   * react-native-pdf's `enableDoubleTapZoom` cycles min → mid → max → min,
   * where mid is the ARITHMETIC MEAN of the two (RNPDFPdfView.mm,
   * handleDoubleTap). Our ceiling is MAX_ZOOM — 100, because a pinch should
   * reach the hairline — so its "middle" is 50x: one double-tap threw the
   * reader into a few square millimetres of page, a second went to 100x, and
   * only a THIRD came back. The cycle is not wrong in itself; it is wrong
   * with a deep pinch ceiling, and the pinch ceiling is the thing worth
   * keeping.
   *
   * So the native one is off and this is a two-state toggle instead. Pinch is
   * untouched: `maxScale` is still MAX_ZOOM, so the super zoom is exactly
   * where it was — it just is not something a tap can land you in by accident.
   */
  const [zoomTo, setZoomTo] = useState(1);
  const doubleTapZoom = useCallback(() => {
    const target = doubleTapTarget(scale, zoomTo);
    // null = back to the fit, through the same remount the zoom readout uses
    // (`scale` as a prop is clamped and re-applied, not re-anchored, so it
    // cannot do a reset on its own).
    if (target === null) { resetZoom(); return; }
    impactHaptic('light');
    setZoomTo(target);
  }, [scale, zoomTo, resetZoom]);

  /**
   * The limits are the point, not decoration. This sits on a SCROLLER: with
   * the library's defaults (half a second between touches, no limit on how far
   * either travels) two scroll flicks ARE a double tap, and a reader paging
   * down a long document would be thrown into a zoom. DOUBLE_TAP is the app's
   * answer to "two touches, quick, and still" — utils/pressBehavior says why
   * each number. The same gesture the Notes page uses.
   */
  const doubleTap = useMemo(() => Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(DOUBLE_TAP.maxDuration)
    .maxDelay(DOUBLE_TAP.maxDelay)
    .maxDistance(DOUBLE_TAP.maxDistance)
    .onEnd(() => { 'worklet'; runOnJS(doubleTapZoom)(); }), [doubleTapZoom]);

  const source = useMemo(() => (uri ? { uri, cache: false } : null), [uri]);
  // Only worth saying once it is not 100% — see the header note.
  const zoomLabel = Math.abs(scale - 1) > 0.02 ? `${Math.round(scale * 100)}%` : null;
  const pageLabel = pageCount > 0 ? `${page} of ${pageCount}` : '';

  return (
    /**
     * NO back-swipe on this page, unlike every other pushed page in the vault.
     *
     * A reader zoomed into a page spends the whole time dragging it around, and
     * a drag that begins near the left edge is indistinguishable from the swipe
     * that closes the page — so reading one column of a zoomed-in document
     * closed the document, over and over. The gesture and the feature are
     * asking for the same finger in the same place, and the feature wins: this
     * is the one page whose entire content is a pannable surface.
     *
     * The chevron in the header is the way out, and it has always been there.
     * (It also settles the index drawer, which lives on that same left edge and
     * used to have to turn the swipe off while it was open.)
     */
    <EdgeSwipePage overlay visible={visible} onClose={onClose} swipeEnabled={false}>
      <View style={[styles.page, { backgroundColor: c.background }]}>
        <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
          <Pressable onPress={onClose} onPressIn={tapHaptic} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name="chevron-left" size={28} color={c.textPrimary} />
          </Pressable>
          <Text style={[styles.title, { color: c.textPrimary }]} numberOfLines={1}>{name}</Text>
          <Pressable onPress={openInOtherApp} onPressIn={tapHaptic} hitSlop={10} accessibilityRole="button" accessibilityLabel="Open in another app" style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]} testID="pdf-share">
            <Icon name="export-variant" size={22} color={c.textPrimary} />
          </Pressable>
        </View>
        <View style={insetRule(theme)} />

        <View style={styles.body}>
          {error ? (
            <View style={styles.centre}>
              <Text style={[styles.errorText, { color: danger }]}>{error}</Text>
              <Pressable
                onPress={() => { setError(null); setUri(null); setProgress(0); setPage(1); }}
                onPressIn={tapHaptic}
                accessibilityRole="button"
                accessibilityLabel="Try again"
                style={({ pressed }) => [styles.retry, { backgroundColor: c.surfaceElevated || c.surface, opacity: pressed ? 0.6 : 1 }]}
              >
                <Text style={[styles.retryText, { color: c.textPrimary }]}>Try again</Text>
              </Pressable>
            </View>
          ) : !Pdf ? (
            // No renderer in this binary. Say so plainly and offer the path
            // this document opened by before the viewer existed.
            <View style={styles.centre}>
              <Text style={[styles.errorText, { color: c.textSecondary }]}>The built-in reader arrives with the next app build.</Text>
              <Pressable onPress={openInOtherApp} onPressIn={tapHaptic} accessibilityRole="button" accessibilityLabel="Open in another app" style={({ pressed }) => [styles.retry, { backgroundColor: c.surfaceElevated || c.surface, opacity: pressed ? 0.6 : 1 }]}>
                <Text style={[styles.retryText, { color: c.textPrimary }]}>Open in…</Text>
              </Pressable>
            </View>
          ) : !source ? (
            <View style={styles.centre}>
              <ActivityIndicator size="large" color={c.textMuted} />
              {progress > 0 && progress < 1 && (
                <Text style={[styles.progressText, { color: c.textMuted }]}>{`${Math.round(progress * 100)}%`}</Text>
              )}
            </View>
          ) : (
            // The detector wraps the renderer rather than floating over it: an
            // overlay would have to be transparent to pans and pinches to let
            // the page work at all, and a tap recognizer on the parent costs
            // the native view nothing — it keeps its own scroll, pinch and
            // single-tap recognizers.
            <GestureDetector gesture={doubleTap}>
            <Pdf
              // Remount on a fit change so the new fitPolicy is picked up; the
              // page below puts the reader back where they were.
              key={`fit-${fit}-${zoomResets}`}
              ref={pdfRef}
              source={source}
              page={jumpTo}
              fitPolicy={fit}
              spacing={8}
              minScale={1}
              // PINCH keeps the whole range — the deep zoom is the point of
              // this viewer. Only the TAP is bounded (see doubleTapZoom).
              maxScale={MAX_ZOOM}
              // What a double-tap asked for. Deliberate jumps only, like
              // `jumpTo` above: a pinch never writes it, so the renderer is
              // never told its own live scale back.
              scale={zoomTo}
              enablePaging={false}
              // OURS instead — the native cycle's middle step is half of
              // MAX_ZOOM, i.e. 50x. See doubleTapZoom.
              enableDoubleTapZoom={false}
              enableAntialiasing
              trustAllCerts={false}
              onLoadComplete={(n, _path, _size, tableContents) => {
                if (!mountedRef.current) return;
                const total = Number(n) || 0;
                setPageCount(total);
                const rows = flattenOutline(tableContents, { pageCount: total });
                setOutline(rows);
                // A document with no contents opens the panel on its page list
                // rather than on an empty "Contents" nobody asked for.
                if (rows.length === 0) setIndexMode('pages');
              }}
              // The label follows the document. `jumpTo` deliberately does
              // NOT — see the note on it; echoing a scroll back as a `page`
              // prop is the snap-back bug.
              onPageChanged={(p, n) => {
                if (!mountedRef.current) return;
                setPage(Number(p) || 1);
                if (n) setPageCount(Number(n) || 0);
              }}
              onScaleChanged={(s) => { if (mountedRef.current) setScale(Number(s) || 1); }}
              onError={(e) => { if (mountedRef.current) { notifyHaptic('error'); setError(messageOf(e) || 'This PDF could not be opened.'); } }}
              style={[styles.pdf, { backgroundColor: c.background }]}
              testID="pdf-surface"
            />
            </GestureDetector>
          )}
        </View>

        {!error && !!Pdf && !!source && (
          <View style={[styles.bar, { backgroundColor: c.surfaceElevated || c.surface, borderTopColor: c.border, paddingBottom: insets.bottom + 8 }]}>
            <BarKey icon="chevron-left" label="Previous page" onPress={() => go(-1)} disabled={page <= 1} theme={theme} testID="pdf-prev" />
            <Text style={[styles.pageLabel, { color: c.textPrimary }]} numberOfLines={1} testID="pdf-page-label">{pageLabel}</Text>
            <BarKey icon="chevron-right" label="Next page" onPress={() => go(1)} disabled={pageCount > 0 && page >= pageCount} theme={theme} testID="pdf-next" />
            {/* Between the page keys and the fit key, because it is the third
                way to move through the document and belongs with the other
                two rather than off in the header with Open in…. */}
            <BarKey
              icon="format-list-numbered"
              label="Contents and pages"
              onPress={() => { impactHaptic('light'); setIndexOpen(true); }}
              disabled={pageCount <= 0}
              theme={theme}
              testID="pdf-index"
            />
            <View style={styles.barSpacer} />
            {!!zoomLabel && (
              <Pressable
                onPress={resetZoom}
                onPressIn={tapHaptic}
                accessibilityRole="button"
                accessibilityLabel={`Zoom ${zoomLabel}. Back to the fitted page`}
                hitSlop={10}
                testID="pdf-zoom-reset"
                style={({ pressed }) => [styles.zoomKey, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Text style={[styles.zoomLabel, { color: c.textMuted }]} numberOfLines={1} testID="pdf-zoom-label">{zoomLabel}</Text>
              </Pressable>
            )}
            <BarKey
              icon={fit === FIT_WIDTH ? 'fit-to-page-outline' : 'arrow-expand-horizontal'}
              label={fit === FIT_WIDTH ? 'Fit whole page' : 'Fit width'}
              onPress={toggleFit}
              theme={theme}
              testID="pdf-fit"
            />
          </View>
        )}

        <PdfIndexPanel
          visible={indexOpen}
          rows={outline}
          pageCount={pageCount}
          page={page}
          mode={indexMode}
          onModeChange={setIndexMode}
          onPick={(p) => { setIndexOpen(false); goToPage(p); }}
          onClose={() => setIndexOpen(false)}
          theme={theme}
        />
      </View>
    </EdgeSwipePage>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  // The bottom edge comes from `insetRule` at the call site (STYLE-RULES §1).
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 8, minHeight: 44 },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, minWidth: 0, fontSize: 15, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  body: { flex: 1 },
  pdf: { flex: 1, width: '100%' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 14 },
  errorText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  progressText: { fontSize: 13 },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, borderRadius: 22 },
  retryText: { fontSize: 15, fontWeight: '700' },
  bar: { flexDirection: 'row', alignItems: 'center', paddingTop: 8, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
  barKey: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  // Sized to the widest label it takes ("100 of 100") so the keys either side
  // don't shuffle sideways as the page number grows.
  pageLabel: { fontSize: 13.5, fontWeight: '700', minWidth: 74, textAlign: 'center', flexShrink: 1 },
  barSpacer: { flex: 1 },
  // The readout is a control now (tap = back to the fitted page), so it gets
  // a touch target rather than being bare text on the bar. Height matches the
  // keys either side of it; the width is its own, since "10000%" is as wide as
  // this ever gets.
  zoomKey: { height: 44, justifyContent: 'center', paddingHorizontal: 6 },
  zoomLabel: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
});
