import { useEffect, useRef, useState, useCallback } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { serverOrigin, getApiAuthToken } from '../../../context/ServerContext';
import { LOG_CHUNK, LOG_STEP } from '../claudeLogSizes';
import { createTranscriptStore } from './transcriptStore';

// Same room the rest of the turtle app uses, so the server streams Claude
// output back to this client. Single-user app → one shared session id.
const DEFAULT_SESSION_ID = 'turtle-default';

/**
 * TWO SIZES, BECAUSE THEY ARE TWO DIFFERENT JOBS.
 *
 * `LOG_FIRST` is the catch-up — attach, or tapping Live — and is the
 * console's own first window, so it can never ask for less than the console
 * is about to mount. `LOG_PAGE` is reading BACK: one tiny snippet per
 * widening. Shared with the console rather than re-declared; see the file.
 */
const LOG_FIRST = LOG_CHUNK;
const LOG_PAGE = LOG_STEP;

// A little ASCII flourish shown when a session boots, instead of a flat
// "Starting Claude…". Built programmatically (repeat + center-pad) so the
// box stays perfectly aligned regardless of hand-counting. Rendered in a
// horizontally-scrollable monospace line (kind: 'banner') so it never wraps.
const CLAUDE_BANNER = (() => {
  const W = 24;
  const bar = '═'.repeat(W);
  const center = (s) => {
    const total = Math.max(0, W - s.length);
    const left = Math.floor(total / 2);
    return ' '.repeat(left) + s + ' '.repeat(total - left);
  };
  return [
    '╔' + bar + '╗',
    '║' + center('C  L  A  U  D  E') + '║',
    '║' + center('turtle dev session') + '║',
    '╚' + bar + '╝',
    '🐢  awake — ready when you are',
  ].join('\n');
})();

// Condense a Claude tool_use input into a one-line label, e.g.
// Read({file_path}) → "src/app.js".
const summarizeToolInput = (input) => {
  if (!input || typeof input !== 'object') return '';
  const k = input.file_path || input.path || input.pattern || input.command
    || input.url || input.query || input.prompt || input.description;
  if (typeof k !== 'string') return '';
  return k.length > 60 ? `${k.slice(0, 57)}…` : k;
};

/**
 * ── ONE STREAM EVENT → THE LINES IT PRODUCES ─────────────────────────────
 *
 * Pure, and exported, for the same reason `logWindow` is: it is the half of
 * the replay that can be read and tested without a socket, and it is what
 * lets the whole of a re-attach be folded into ONE state update.
 *
 * It decides WHAT is shown. The side effects an event also carries (busy on
 * a turn starting, busy off on its result) stay with the caller — a replay
 * does not want them, because the bundle's own `busy` flag is the truth by
 * the time six hundred buffered events have been read.
 *
 * Returns a (possibly empty) array, never null: the caller concatenates.
 */
export function linesFor(evt) {
  if (!evt || !evt.type) return [];
  if (evt.type === 'turtle_user') {
    // Synthetic user turn emitted by the server (queue-drained tasks, and
    // replayed turns on re-attach). Lets the console show the prompt that
    // was sent even though no one typed it on this device.
    const text = evt.text?.trim();
    return text ? [{ kind: 'user', text }] : [];
  }
  if (evt.type === 'system') {
    if (evt.subtype === 'init') {
      return [{ kind: 'meta', text: `${evt.model || 'claude'} · ${(evt.tools || []).length} tools ready` }];
    }
    // Only the first retry, so a hiccup doesn't flood the panel.
    if (evt.subtype === 'api_retry' && evt.attempt === 1) {
      return [{ kind: 'error', text: `API ${evt.error_status || ''} ${evt.error || ''}`.trim() }];
    }
    return [];
  }
  if (evt.type === 'assistant') {
    // Skip the CLI's synthetic error echo — `result` already reports it.
    if (evt.message?.model === '<synthetic>' || evt.error) return [];
    const out = [];
    for (const block of evt.message?.content || []) {
      if (block.type === 'text' && block.text?.trim()) out.push({ kind: 'assistant', text: block.text.trim() });
      else if (block.type === 'tool_use') out.push({ kind: 'tool', text: `${block.name}(${summarizeToolInput(block.input)})` });
    }
    return out;
  }
  if (evt.type === 'result') {
    if (evt.is_error) return [{ kind: 'error', text: evt.result || 'Error' }];
    const secs = typeof evt.duration_ms === 'number' ? (evt.duration_ms / 1000).toFixed(1) : '?';
    const cost = typeof evt.total_cost_usd === 'number' && evt.total_cost_usd > 0 ? ` · $${evt.total_cost_usd.toFixed(4)}` : '';
    return [{ kind: 'result', text: `done · ${secs}s${cost}` }];
  }
  return [];
}

/**
 * ── WHAT A RE-ATTACH PUTS ON SCREEN BEFORE THE HISTORY ───────────────────
 *
 * Mark, 2026-12-02: "the live claude log does not display right" — with a
 * screenshot of a full-height panel holding one grey line and nothing else.
 *
 * It was not a rendering fault and it was not the break card next to it. The
 * pond's paged log is built from CLI STREAM EVENTS (claudeSessionManager's
 * bufferEvent), so a session that is up but has not yet run a turn has
 * genuinely zero lines in it — and re-attaching clears the transcript and
 * adopts that empty page. Everything that said what you were looking at was
 * client-side and got wiped with it: the boot banner, and the `session
 * started · ⚡ ADMIN` line that `claude:status` pushes once, at the start,
 * long before you came back to the page.
 *
 * The attach bundle already carries all of it — model, admin, permissionMode,
 * startedAt — so the header is rebuilt here rather than fetched or mourned.
 * And when the history really is empty, the log SAYS so: a panel that states
 * the session has not run anything yet is a session, where a blank one is a
 * bug every time you look at it.
 *
 * Pure and exported for the same reason `linesFor` is: it is the half worth
 * testing, and the socket is not.
 */
export function attachLines(bundle, historyCount = 0) {
  const b = bundle || {};
  const model = typeof b.model === 'string' && b.model.trim() ? b.model.trim() : 'claude';
  const access = b.admin ? '⚡ ADMIN — full access' : `${b.permissionMode || 'default'} mode`;
  const started = Number(b.startedAt);
  const when = Number.isFinite(started) && started > 0
    ? new Date(started).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;
  const out = [{
    kind: 'meta',
    text: `↩ re-attached · ${model} · ${access}${when ? ` · started ${when}` : ''}`,
  }];
  if (historyCount <= 0) {
    out.push({ kind: 'meta', text: 'no output yet — this session has not run a turn' });
  }
  return out;
}

/** Does this event mean a turn STARTED (true), ENDED (false), or neither? */
export function busyAfter(evt) {
  if (evt?.type === 'turtle_user' && evt.text?.trim()) return true;
  if (evt?.type === 'result') return false;
  return null;
}

/**
 * useClaudeSession — drives a persistent Claude Code CLI session on the
 * server over socket.io AND owns the rendered transcript.
 *
 * Earlier the screen tried to fold streamed events into the chat's
 * `messages` array; live output didn't reliably appear. This hook instead
 * keeps its OWN `transcript` state, so a dedicated console panel can render
 * it directly (same reliable pattern as the pomodoro card). Each socket
 * event appends a typed line:
 *   { id, kind: 'user'|'assistant'|'tool'|'meta'|'log'|'login'|'result'|'error', text }
 *
 * Exposes: { active, busy, startedAt, mode, transcript, start, send, stop, login,
 *            loginInput, loginStop, close, reset }
 *   mode = null | 'session' | 'login'  (drives panel visibility/behaviour)
 */
export function useClaudeSession(serverIP, token) {
  const [active, setActive] = useState(false); // CLI process running
  const [busy, setBusy] = useState(false);     // a turn is in flight
  // When the live session started, for the stop question — an hour of
  // context is worth naming before it is thrown away. The pond's own clock
  // when we attach to a session that was already up; ours when we start it,
  // because claude:status does not carry a start time and "now" is right.
  const [startedAt, setStartedAt] = useState(null);
  // Live view ON/OFF. When OFF the session keeps running + buffering on the
  // server, but we stop receiving + rendering the per-chunk event firehose
  // (the thing that pegs the phone CPU at 100%). Resuming replays the buffer
  // so we catch up. liveRef mirrors it for the socket callbacks (no stale
  // closure, and so the resume's buffered replay isn't itself ignored).
  const [live, setLive] = useState(true);
  const liveRef = useRef(true);
  // Mirror of `active` for callbacks that must read it without a stale closure
  // (e.g. suspend-on-leave, which only fires when a session is actually live).
  const activeRef = useRef(false);
  activeRef.current = active;
  const [mode, setMode] = useState(null);      // null | 'session' | 'login'
  const [admin, setAdmin] = useState(false);   // full-access (--dangerously-skip-permissions)
  // NOT React state. This hook lives in TurtleScreen, and as state every batch
  // of lines re-rendered that whole screen to reach the one panel that draws
  // them. The store has the same setter shape; the console subscribes to it
  // (see ./transcriptStore), so a batch renders the console and nothing else.
  const transcriptStoreRef = useRef(null);
  if (!transcriptStoreRef.current) transcriptStoreRef.current = createTranscriptStore();
  const transcriptStore = transcriptStoreRef.current;
  const setTranscript = transcriptStore.set;
  // Bumped when the rendered log should collapse back to its first chunk —
  // on leaving the chat. The console watches it; see `suspend`.
  const [logEpoch, setLogEpoch] = useState(0);
  /**
   * Is there more of this session's log on the pond than we have fetched?
   * The console shows its "earlier lines" control off this once it has run
   * out of locally-held lines to widen into.
   */
  const [logHasMore, setLogHasMore] = useState(false);
  /** The oldest server index we hold, and whether anything sits before it. */
  const remote = useRef({ first: 0, hasMore: false });
  const loadingLog = useRef(false);
  // Pending Approve/Deny cards. The server emits `claude:permission` for each
  // gated tool call (incl. ExitPlanMode plan approvals) and blocks until we
  // answer. Each item: { requestId, toolName, summary, input, cwd, timeoutMs }.
  const [permissions, setPermissions] = useState([]);
  // Pending AskUserQuestion cards. The server emits `claude:question` with the
  // tool's questions; the session blocks until we submit picks. Each item:
  // { requestId, questions, timeoutMs }.
  const [questions, setQuestions] = useState([]);
  // The server-side task queue (pending to-do tasks the session works through
  // one at a time). Mirrored here from `claude:queue` / the attach bundle so
  // the banner can show count + let the user clear it. Each item: { id, label }.
  const [queue, setQueue] = useState([]);
  // Recently FINISHED queued tasks, newest last. The server stamps each one's
  // finish time (`claude:queue-done`) and replays the list in the attach bundle
  // so the banner can show "✓ finished <label> at <time>" even after the queue
  // empties. Each item: { id, label, startedAt, finishedAt, durationMs }.
  const [completedQueue, setCompletedQueue] = useState([]);

  // Selected Claude model for new sessions (null = the CLI's configured
  // default). Set via the composer's long-press model picker. Kept in a ref too
  // so the start callbacks emit the latest pick without being re-created.
  const [model, setModelState] = useState(null);
  const modelRef = useRef(null);
  const setModel = useCallback((m) => {
    modelRef.current = m || null;
    setModelState(m || null);
  }, []);

  const socketRef = useRef(null);
  const tokenRef = useRef(token);
  const idRef = useRef(0);
  const loginRespondedRef = useRef(false); // did the server answer a login request?
  const bannerShownRef = useRef(false);    // banner shown once per session lifecycle
  const attachedRef = useRef(false);       // did we already replay a running session?

  useEffect(() => {
    tokenRef.current = token;
    // If the socket connected before the token was ready, re-attach now that
    // we can authenticate — otherwise a running session wouldn't be re-shown.
    if (token && socketRef.current?.connected) {
      socketRef.current.emit('claude:attach', { token, paged: true, limit: LOG_FIRST, lines: true });
    }
  }, [token]);

  // Cap the transcript (mirrors useTerminalSession) so a long live session
  // can't grow the array without bound — keep the most recent MAX_LINES.
  const MAX_LINES = 1000;
  /**
   * Is the transcript full?
   *
   * The cap keeps the NEWEST lines, so once it is reached there is nowhere
   * for OLDER history to go — see `loadEarlierLog`, which is the only thing
   * that asks. A ref written on every render rather than a second piece of
   * state: it is read inside callbacks, and one render of staleness cannot
   * matter for a thousand-line threshold.
   */
  const atHistoryCap = useCallback(
    () => transcriptStore.get().length >= MAX_LINES,
    [transcriptStore],
  );
  /**
   * Append one line, or MANY IN ONE GO.
   *
   * ── Why the array form exists ──────────────────────────────────────────
   * This used to take a single line, and every caller called it per line —
   * including the re-attach replay, which walks the server's whole event
   * buffer (up to CLAUDE_EVENT_BUFFER_MAX, 600 events) the moment you tap
   * Live to catch up.
   *
   * `[...prev, line]` copies the WHOLE transcript, so a replay of ~700 lines
   * did ~700 copies averaging ~350 entries — a quarter of a million element
   * copies, synchronously, on the JS thread, in one socket callback. Past
   * MAX_LINES each push also ran `.slice()`, a second full copy per line. It
   * is the last of "it fetches and loads too much at once" that the 2026-11
   * work did not reach: those three fixes were all about how many rows are
   * MOUNTED, and none of them touched what it costs to get the lines in.
   *
   * Taking the batch collapses that to one concat and one cap check, whatever
   * the length. The ids still come off the same counter in order.
   *
   * The ids are stamped BEFORE the updater, not inside it: an updater must be
   * pure, and `idRef.current++` in there hands out different ids each time
   * React chooses to re-invoke it — which would quietly remount every row
   * below the change (and did, latently, in the single-line version).
   */
  const push = useCallback((line) => {
    const batch = Array.isArray(line) ? line : [line];
    if (batch.length === 0) return;
    const stamped = batch.map((l) => ({ id: `cl_${idRef.current++}`, ...l }));
    setTranscript((prev) => {
      const next = prev.concat(stamped);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, []);

  // Show the ASCII boot banner exactly once per session start (reset when the
  // session ends), so restarting shows it again but a single start never
  // double-prints it.
  const showBannerOnce = useCallback(() => {
    if (bannerShownRef.current) return;
    bannerShownRef.current = true;
    push({ kind: 'banner', text: CLAUDE_BANNER });
  }, [push]);

  /**
   * One live stream event: its lines, and what it says about `busy`.
   *
   * The mapping itself is `linesFor`, above and pure. All that is left here
   * is the live guard and the one piece of state an event carries, so this
   * and the replay below cannot drift into two different readings of the
   * same stream.
   */
  const handleEvent = useCallback((evt) => {
    // Live view paused → ignore the firehose entirely (no setState, no
    // re-render). The server already skips us, but in-flight events (or an
    // older server) are dropped here too. The buffered replay on resume sets
    // liveRef=true first, so this guard never swallows the catch-up.
    if (!liveRef.current) return;
    const nowBusy = busyAfter(evt);
    if (nowBusy !== null) setBusy(nowBusy);
    push(linesFor(evt));
  }, [push]);

  /**
   * Take a page of lines the POND rendered.
   *
   * Server lines arrive already drawn — a kind and a short text — and carry
   * their absolute index `i`, which is both the cursor and a stable key. They
   * are prefixed `srv_` so they can never collide with the `cl_` ids this
   * device mints for the live events it maps itself.
   *
   * `replace` is a catch-up (the newest page becomes the log); otherwise this
   * is older history and goes on the FRONT.
   */
  const adoptPage = useCallback((page, { replace = false } = {}) => {
    const rows = (page?.lines || []).map((l) => ({ id: `srv_${l.i}`, kind: l.kind, text: l.text }));
    remote.current = {
      first: typeof page?.first === 'number' ? page.first : remote.current.first,
      hasMore: !!page?.hasMore,
    };
    /**
     * …and the pond having more is not enough on its own: we also have to
     * have somewhere to put it. `atHistoryCap` is what stops the control
     * offering a tap that cannot do anything — see `loadEarlierLog`.
     */
    setLogHasMore(!!page?.hasMore && !atHistoryCap());
    if (rows.length === 0) return;
    setTranscript((prev) => {
      const next = replace ? prev.concat(rows) : rows.concat(prev);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, [atHistoryCap]);

  /**
   * Take live rows the POND rendered — the lean channel's append.
   *
   * The same shape `adoptPage` takes and the same `srv_<i>` ids, because
   * they are the same lines: one id space for the history and the tail means
   * a page fetched right as output arrives cannot show a line twice.
   *
   * It is NOT `adoptPage`: that one also moves the cursor, and these rows are
   * at the far END of the log. Treating them as a page would walk `first`
   * forward and lose everything between it and the history we hold.
   */
  const adoptLive = useCallback((rows) => {
    const lines = rows.map((l) => ({ id: `srv_${l.i}`, kind: l.kind, text: l.text }));
    setTranscript((prev) => {
      const next = prev.concat(lines);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, []);

  /**
   * Ask the pond for the page BEFORE the oldest line we hold.
   *
   * This is the other half of "one small log at a time": the phone never has
   * the whole session in memory, it has a window of it and a cursor, and
   * reading further back is a request rather than something it was handed on
   * arrival whether it wanted it or not.
   *
   * ── AND IT STOPS AT THE CAP, RATHER THAN PRETENDING ──────────────────
   *
   * The transcript is capped at MAX_LINES and the cap keeps the NEWEST
   * lines — so a page prepended to a full transcript is trimmed straight
   * back off again. The tap did nothing, and the cursor still walked back
   * over a page nobody ever saw: read far enough and the control becomes a
   * button that quietly eats history.
   *
   * It took ~12 widenings to reach that at the old page size and takes ~48
   * at this one, so it was never likely — but "unlikely" is how it stayed
   * unnoticed, and a dead control is worse than an absent one. At the cap
   * the control goes away instead.
   */
  const loadEarlierLog = useCallback(() => {
    if (!remote.current.hasMore || loadingLog.current) return;
    if (atHistoryCap()) { setLogHasMore(false); return; }
    const socket = socketRef.current;
    if (!socket?.connected) return;
    loadingLog.current = true;
    socket.emit('claude:log-page', {
      token: tokenRef.current,
      before: remote.current.first,
      limit: LOG_PAGE,
    });
  }, [atHistoryCap]);

  /**
   * The whole of a re-attach, in ONE batch.
   *
   * This is the catch-up an OLDER POND gives on tapping Live: it hands over
   * its entire event buffer in a single message, and walking it event-by-event
   * through `handleEvent` meant one transcript copy per LINE. See `push`.
   *
   * Pure — it returns the lines rather than pushing them — because the caller
   * has to know HOW MANY there were before it writes the header above them
   * (see `attachLines`), and counting them twice is how the two could come to
   * disagree about whether the log is empty.
   *
   * `busy` is deliberately not derived from the events here — the caller
   * applies the bundle's own flag straight after, which is the truth by the
   * time the last buffered event has been read.
   */
  const replayLines = useCallback((events) => {
    const all = [];
    for (const evt of (Array.isArray(events) ? events : [])) {
      const lines = linesFor(evt);
      for (const line of lines) all.push(line);
    }
    return all;
  }, []);

  useEffect(() => {
    if (!serverIP) return undefined;

    const socket = io(serverOrigin(serverIP), {
      query: { sessionId: DEFAULT_SESSION_ID },
      auth: { token: getApiAuthToken() || undefined },
      transports: ['websocket'],
      reconnection: true,
      // BATTERY: cap reconnect backoff at 30 s (default tops out at 5 s and
      // retries forever) so an unreachable server doesn't spin TLS handshakes
      // every few seconds. See usePomodoroSocket for the full rationale.
      reconnectionDelay: 2000,
      reconnectionDelayMax: 30000,
      randomizationFactor: 0.5,
      // Dedicated connection so this never tangles with the pomodoro socket.
      forceNew: true,
    });
    socketRef.current = socket;

    // On (re)connect, ask the server whether a session is already running so we
    // can re-attach and SHOW it (with its history) instead of a blank panel —
    // this is what makes a session survive the app being closed. Fires on the
    // initial connect and every reconnect; the attach handler de-dupes replay.
    socket.on('connect', () => {
      if (!tokenRef.current) return;
      socket.emit('claude:attach', { token: tokenRef.current, paged: true, limit: LOG_FIRST, lines: true });
      // A reconnected socket is a fresh server-side socket with no paused flag,
      // so re-assert the pause or it would start re-streaming the firehose.
      if (!liveRef.current) socket.emit('claude:pause', { token: tokenRef.current });
    });

    // The server's reply to claude:attach — the full state of the running
    // session: status + buffered transcript + pending prompt cards + queue.
    socket.on('claude:attached', (b) => {
      if (!b) return;
      // Queue can exist even with no live session (tasks queued, awaiting Start).
      setQueue(Array.isArray(b.queue) ? b.queue : []);
      setCompletedQueue(Array.isArray(b.completedQueue) ? b.completedQueue : []);
      if (!b.running) return;
      setActive(true);
      setStartedAt(b.startedAt || Date.now());
      setAdmin(!!b.admin);
      setPermissions(Array.isArray(b.permissions) ? b.permissions : []);
      setQuestions(Array.isArray(b.questions) ? b.questions : []);
      // Live view paused/unloaded (e.g. user left the chat, or a reconnect
      // auto-attached while paused) → keep liveness + cards current but DON'T
      // load the transcript. It's retrieved on demand when the user resumes.
      if (!liveRef.current) { setBusy(!!b.busy); return; }
      // Already showing this session (a mere reconnect) → just refresh liveness.
      if (attachedRef.current) { setBusy(!!b.busy); return; }
      attachedRef.current = true;
      bannerShownRef.current = true; // don't paint the boot banner over real history
      setMode('session');            // reveal the console (parent mounts it on mode)
      setTranscript([]);
      /**
       * ── ONE SMALL PAGE, NOT THE WHOLE BUFFER ──────────────────────────
       *
       * We ask for `paged`, so a catch-up is the newest ~80 RENDERED lines
       * and a cursor — a few kilobytes — rather than up to 600 raw
       * stream-json events carrying every tool input and result in full,
       * which the phone then had to walk and throw most of away.
       *
       * `b.events` is the old shape and is still honoured: a phone on this
       * bundle talking to a pond that predates the change must show its
       * history, not an empty log.
       *
       * The HEADER goes on first and is built from the bundle, not from the
       * history — it is the only thing that still says what this session is
       * once the transcript has been cleared. It needs the history's length,
       * so the page is read before anything is pushed. See `attachLines`.
       */
      const paged = b.log && Array.isArray(b.log.lines);
      const events = paged ? null : replayLines(b.events);
      push(attachLines(b, paged ? b.log.lines.length : events.length));
      if (paged) {
        adoptPage(b.log, { replace: true });
      } else {
        remote.current = { first: 0, hasMore: false };
        setLogHasMore(false);
        push(events);
      }
      setBusy(!!b.busy);
    });

    // A page of older log, answering claude:log-page. Prepended, never
    // appended: it is history, and the newest line must stay the last one.
    socket.on('claude:log-page', (page) => {
      loadingLog.current = false;
      if (!page || !liveRef.current) return;
      adoptPage(page);
    });

    // Live task-queue updates (enqueue/remove/clear/drain on the server).
    socket.on('claude:queue', (d) => { setQueue(Array.isArray(d?.queue) ? d.queue : []); });

    // A queued task just finished — append it (with its finish timestamp) to the
    // completed list so the banner can show "✓ finished <label> at <time>".
    socket.on('claude:queue-done', (d) => {
      if (!d || !d.id) return;
      setCompletedQueue((prev) => {
        const next = prev.filter((e) => e.id !== d.id); // de-dupe on retries
        next.push(d);
        return next.slice(-20); // mirror the server's cap
      });
    });

    socket.on('claude:status', (s) => {
      if (s?.running === true) { setActive(true); setStartedAt((prev) => prev || s.startedAt || Date.now()); setAdmin(!!s.admin); }
      else if (s?.running === false) { setActive(false); setBusy(false); setStartedAt(null); setAdmin(false); setPermissions([]); setQuestions([]); bannerShownRef.current = false; attachedRef.current = false; }
      if (s?.notLoggedIn) push({ kind: 'error', text: 'Not signed in. Type /claude login to use your subscription.' });
      else if (s?.error) push({ kind: 'error', text: s.error });
      else if (s?.running === true) push({ kind: 'meta', text: `session started · ${s.admin ? '⚡ ADMIN — full access' : (s.permissionMode || 'default') + ' mode'}` });
      else if (s?.running === false && !s?.stopped && typeof s?.code === 'number') push({ kind: 'meta', text: `session ended (exit ${s.code})` });
    });
    socket.on('claude:event', handleEvent);
    /**
     * ── THE LEAN LIVE CHANNEL ──────────────────────────────────────────
     *
     * Mark, 2026-12-02: "get pushed for realtime log updates only when
     * there is realtime load updates".
     *
     * `claude:event` is every stream-json event the CLI emits, and MOST OF
     * THEM RENDER TO NOTHING — a tool_result carrying a whole file, a
     * retry past the first, a synthetic error echo. The phone was woken for
     * each one, parsed it in full, and threw it away. That is the firehose,
     * and its cost is paid before `linesFor` ever gets to say "no lines".
     *
     * We ask for `lines: true` and the pond sends this instead: the rows it
     * has ALREADY RENDERED, when there are any, and silence otherwise. Rows
     * carry their absolute index, so a live line and a fetched one share an
     * id space and a page boundary can never double up.
     *
     * The two channels are exclusive — the pond sends one or the other per
     * socket — so a pond that predates this keeps sending `claude:event`
     * above and nothing here ever fires. No version to negotiate, and no
     * line can arrive twice.
     */
    socket.on('claude:lines', (d) => {
      if (!liveRef.current) return;
      const rows = Array.isArray(d?.lines) ? d.lines : [];
      if (rows.length === 0) return;
      if (typeof d.busy === 'boolean') setBusy(d.busy);
      adoptLive(rows);
    });
    // Interactive approval cards. `claude:permission` parks a question; the
    // server blocks on it until we answer (claude:permission-answer) or it
    // times out. `claude:permission-resolved` fires on ANY resolution (our
    // tap, a timeout, or the session ending) so we always clear the card.
    socket.on('claude:permission', (p) => {
      if (!p?.requestId) return;
      setPermissions((prev) => (prev.some((x) => x.requestId === p.requestId) ? prev : [...prev, p]));
      push({ kind: 'meta', text: `⏸ approval needed · ${p.toolName || 'tool'}${p.summary ? `(${p.summary})` : ''}` });
    });
    socket.on('claude:permission-resolved', (p) => {
      if (!p?.requestId) return;
      setPermissions((prev) => prev.filter((x) => x.requestId !== p.requestId));
    });
    // AskUserQuestion option cards. Same park/resolve shape as permissions:
    // `claude:question` parks a card the session blocks on; `claude:question-
    // resolved` fires on ANY resolution (our submit, timeout, session end).
    socket.on('claude:question', (q) => {
      if (!q?.requestId || !Array.isArray(q.questions) || q.questions.length === 0) return;
      setQuestions((prev) => (prev.some((x) => x.requestId === q.requestId) ? prev : [...prev, q]));
      push({ kind: 'meta', text: `❓ Claude is asking ${q.questions.length === 1 ? 'a question' : `${q.questions.length} questions`}` });
    });
    socket.on('claude:question-resolved', (q) => {
      if (!q?.requestId) return;
      setQuestions((prev) => prev.filter((x) => x.requestId !== q.requestId));
    });
    socket.on('claude:log', (l) => { const t = (l?.text || '').trim(); if (t) push({ kind: 'log', text: t }); });
    socket.on('claude:auth', (a) => {
      if (a?.loggedIn === true) push({ kind: 'meta', text: `signed in as ${a.email || 'you'}${a.subscriptionType ? ` (${a.subscriptionType})` : ''} · subscription` });
    });
    socket.on('claude:login', (l) => { loginRespondedRef.current = true; const t = (l?.text || '').trim(); if (t) push({ kind: 'login', text: t }); });
    socket.on('claude:login-done', (d) => {
      loginRespondedRef.current = true;
      if (d?.ok) {
        push({ kind: 'result', text: `signed in as ${d.auth?.email || 'you'} — use /claude to chat` });
        setMode((m) => (m === 'login' ? null : m)); // success → close the login panel
      } else if (d?.cancelled) {
        push({ kind: 'meta', text: 'sign-in cancelled' });
        setMode((m) => (m === 'login' ? null : m));
      } else {
        // Keep the panel OPEN so the error stays visible (don't silently vanish).
        push({ kind: 'error', text: `sign-in didn't complete${d?.error ? `: ${d.error}` : ''}` });
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [serverIP, handleEvent, replayLines, adoptPage, adoptLive, push]);

  // BATTERY: drop the Claude socket while the app is BACKGROUNDED and restore it
  // on return to the foreground. iOS suspends backgrounded JS anyway, so a live
  // socket there delivers nothing in real time — it only costs idle WebSocket
  // keepalive + reconnect churn (the heat the user reported). The foreground
  // "✓ finished" banner is preserved: reconnecting re-fires the `connect` handler
  // above → claude:attach → claude:attached replays the completedQueue, so a task
  // that finished while away still shows on return. This is the SAME
  // disconnect→reconnect→re-attach the hook already survives on any network blip
  // (reconnection:true) — just driven deliberately by app state. We act on the
  // STABLE 'background'/'active' states only; 'inactive' (app-switcher peek,
  // Control Center pull-down) is transient and ignored so a quick glance doesn't
  // churn the connection.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      const sock = socketRef.current;
      if (!sock) return;
      if (s === 'background') {
        sock.disconnect();                    // pause: closes the WS AND halts the reconnect loop
      } else if (s === 'active' && !sock.connected) {
        sock.connect();                       // resume; connect→claude:attach replays session + queue
      }
    });
    return () => sub?.remove();
  }, []);

  // ── Actions ──────────────────────────────────────────────────────────
  // `modelOverride` lets a caller (e.g. the picker restarting a session) force
  // a model without waiting for the model state to settle; otherwise we use the
  // current pick from the ref.
  const start = useCallback((modelOverride) => {
    setMode('session');
    showBannerOnce();
    const m = modelOverride !== undefined ? (modelOverride || null) : modelRef.current;
    socketRef.current?.emit('claude:start', { token: tokenRef.current, model: m });
  }, [showBannerOnce]);

  // Full-access "admin" session — requires the admin password (verified
  // server-side on top of the JWT). Restarts the session in bypass mode.
  const startAdmin = useCallback((password, modelOverride) => {
    setMode('session');
    showBannerOnce();
    push({ kind: 'meta', text: '⚡ requesting full-access (admin) session…' });
    const m = modelOverride !== undefined ? (modelOverride || null) : modelRef.current;
    socketRef.current?.emit('claude:start-admin', { token: tokenRef.current, password, model: m });
  }, [push, showBannerOnce]);

  /**
   * One user turn. `attachments` is a single image or a list of them — the
   * composer can carry several now, and they go as several image blocks.
   */
  const send = useCallback((text, attachments) => {
    setMode('session');
    setBusy(true);
    const list = (Array.isArray(attachments) ? attachments : [attachments])
      .filter((im) => im && im.base64)
      .map((im) => ({ base64: im.base64, mediaType: im.mediaType || 'image/jpeg' }));
    const n = list.length;
    push({ kind: 'user', text: n ? `${n > 1 ? `🖼×${n}` : '🖼'} ${text || (n > 1 ? `${n} images` : 'image')}`.trim() : text });
    socketRef.current?.emit('claude:input', {
      token: tokenRef.current,
      text: text || '',
      // base64 image attachments → image blocks in the turn.
      images: n ? list : undefined,
      // ALSO the first one under the old single-image key. A server that
      // predates the list form reads this and still gets a picture, instead of
      // silently dropping every attachment the moment the phone updates first.
      image: n ? list[0] : undefined,
    });
  }, [push]);

  const stop = useCallback(() => {
    socketRef.current?.emit('claude:stop', { token: tokenRef.current });
    setMode(null);
    setBusy(false);
  }, []);

  const login = useCallback(() => {
    setMode('login');
    loginRespondedRef.current = false;
    push({ kind: 'user', text: '/claude login' });
    push({ kind: 'meta', text: 'requesting sign-in link…' });
    socketRef.current?.emit('claude:login', { token: tokenRef.current });
    // If the server never answers, it's almost certainly running older code
    // (restart it so it has the /claude socket handlers) or the app isn't
    // signed in. Surface that instead of an endless blank panel.
    setTimeout(() => {
      if (!loginRespondedRef.current) {
        push({ kind: 'error', text: 'No response from the server. Restart the server so it has the latest /claude code, and make sure you are signed in to the app.' });
      }
    }, 6000);
  }, [push]);

  const loginInput = useCallback((text) => {
    push({ kind: 'user', text: '••• code pasted' });
    socketRef.current?.emit('claude:login-input', { token: tokenRef.current, text });
  }, [push]);

  const loginStop = useCallback(() => {
    socketRef.current?.emit('claude:login-stop', { token: tokenRef.current });
    setMode(null);
  }, []);

  // Answer a pending approval card. `decision` is 'allow' | 'deny'; `reason`
  // is optional free-text feedback (e.g. "no — use the REST endpoint instead"
  // when declining a plan), surfaced back to Claude as the denial reason.
  const respondPermission = useCallback((requestId, decision, reason) => {
    const norm = decision === 'allow' ? 'allow' : 'deny';
    socketRef.current?.emit('claude:permission-answer', {
      token: tokenRef.current,
      requestId,
      decision: norm,
      reason: typeof reason === 'string' ? reason : '',
    });
    // Optimistically drop the card; the server's claude:permission-resolved
    // echo is idempotent against this.
    setPermissions((prev) => prev.filter((x) => x.requestId !== requestId));
    push({ kind: 'meta', text: `${norm === 'allow' ? '✓ approved' : '✗ denied'}${reason ? ` · ${reason}` : ''}` });
  }, [push]);

  // Submit answers to a pending AskUserQuestion card. `answers` is an array
  // aligned to the card's questions, each { selected: string[], other?: string }.
  const respondQuestion = useCallback((requestId, answers) => {
    socketRef.current?.emit('claude:question-answer', {
      token: tokenRef.current,
      requestId,
      answers: Array.isArray(answers) ? answers : [],
    });
    // Optimistically drop the card; the server's claude:question-resolved echo
    // is idempotent against this.
    setQuestions((prev) => prev.filter((x) => x.requestId !== requestId));
    const summary = (Array.isArray(answers) ? answers : [])
      .map((a) => [...(a?.selected || []), a?.other].filter(Boolean).join(', '))
      .filter(Boolean)
      .join(' · ');
    push({ kind: 'meta', text: `✓ answered${summary ? ` · ${summary}` : ''}` });
  }, [push]);

  // Task-queue controls (the queue lives server-side; these just drive it).
  const removeQueueItem = useCallback((id) => {
    socketRef.current?.emit('claude:queue-remove', { token: tokenRef.current, id });
    setQueue((prev) => prev.filter((x) => x.id !== id)); // optimistic
  }, []);
  const clearQueue = useCallback(() => {
    socketRef.current?.emit('claude:queue-clear', { token: tokenRef.current });
    setQueue([]); // optimistic
  }, []);

  // Hide the panel without killing the session (it keeps running server-side).
  const close = useCallback(() => { setMode(null); }, []);
  // Clear everything.
  const reset = useCallback(() => { setTranscript([]); setMode(null); setBusy(false); bannerShownRef.current = false; }, []);

  // Toggle the live view. PAUSE: tell the server to stop streaming the event
  // firehose to us (session keeps running + buffering). RESUME: clear the flag
  // and force a fresh replay of the server's buffered transcript so we catch up
  // to the live state (re-using the claude:attach path — hence resetting
  // attachedRef so the `claude:attached` handler rebuilds rather than no-ops).
  const setLiveView = useCallback((on) => {
    if (liveRef.current === on) return;
    liveRef.current = on;
    setLive(on);
    if (on) {
      attachedRef.current = false;
      socketRef.current?.emit('claude:resume', { token: tokenRef.current, paged: true, limit: LOG_FIRST, lines: true });
    } else {
      socketRef.current?.emit('claude:pause', { token: tokenRef.current });
    }
  }, []);
  const toggleLive = useCallback(() => setLiveView(!liveRef.current), [setLiveView]);

  // Suspend on LEAVING the chat: pause the stream AND unload the transcript
  // from the frontend (frees the rendered ScrollView + the transcript array) —
  // the session keeps running + buffering server-side, and the user retrieves
  // it on demand (tap Live) which rebuilds from the buffer. Does NOT
  // auto-resume on return (retrieve-on-request).
  const suspend = useCallback(() => {
    /**
     * ── THE SCROLLBACK GOES BACK TO ONE CHUNK, LIVE SESSION OR NOT ──────
     *
     * Mark, 2026-11-30: "can you atleast clear the cache for the Claude log
     * after leaving the Claude chat page if that slows down the app".
     *
     * The console mounts the last LOG_CHUNK lines and grows a chunk at a
     * time as you scroll back (see ClaudeConsole.logWindow). Nothing ever
     * shrank it again except the transcript going empty — so an afternoon
     * of reading back through a long session left six or seven hundred
     * rows mounted, and they STAYED mounted through every keyboard open
     * after that. That is the stall from 2026-11-28 coming back by the
     * side door, and it outlived the page you opened it on.
     *
     * So the view collapses whenever you leave, which costs nothing: the
     * window is taken from the END, so the newest lines — the ones you
     * come back to — are exactly the ones that stay. Scrolling back up
     * grows it again.
     *
     * Before the guard below, because this half is about what is MOUNTED
     * and is true whether or not a session is still running.
     */
    setLogEpoch((n) => n + 1);
    /**
     * …and the transcript ITSELF is only unloaded for a LIVE session,
     * which is the only kind that can be got back: `claude:resume` replays
     * the server's buffer. A finished session is deleted server-side —
     * `getTranscript` answers `events: []` once the process is gone — and
     * the Claude exchange never enters the persisted chat either (the send
     * path stops at the console). So the lines on screen are the only copy
     * that exists, and dropping them to save a bounded array of strings
     * would be throwing away the record of the work to tidy up after it.
     */
    if (!activeRef.current) return;        // no live session → nothing to unload
    liveRef.current = false;
    setLive(false);
    attachedRef.current = false;   // so a later resume rebuilds from the buffer
    bannerShownRef.current = true;  // don't repaint the boot banner on resume
    remote.current = { first: 0, hasMore: false };
    loadingLog.current = false;
    setLogHasMore(false);
    setTranscript([]);              // unload the rendered transcript (idempotent)
    socketRef.current?.emit('claude:pause', { token: tokenRef.current });
  }, []);

  // No `transcript` here any more: the lines are in `transcriptStore`, and
  // whatever draws them subscribes to it (ClaudeConsole) rather than being
  // handed a new array by a re-render of this hook's host.
  return { active, busy, startedAt, live, toggleLive, suspend, mode, admin, model, setModel, transcriptStore, logEpoch, logHasMore, loadEarlierLog, permissions, respondPermission, questions, respondQuestion, queue, completedQueue, removeQueueItem, clearQueue, start, startAdmin, send, stop, login, loginInput, loginStop, close, reset };
}
