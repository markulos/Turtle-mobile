/**
 * DownloadsContext (mobile) — the app's ONE always-on Socket.IO connection.
 *
 * It started life watching the server's ghost-download queue, modeled on
 * usePomodoroSocket: connect on serverIP, subscribe, clean up on change. It is
 * now also the app's cross-device SYNC listener, because it is the only socket
 * that exists from boot: the other three (pomodoro, claude, terminal) live
 * inside TurtleScreen, and the bottom-tab navigator is LAZY, so until the user
 * taps the Turtle tab this process had no listener for any of them. A focus
 * block started on the desktop was therefore invisible on the phone, and a task
 * or note edited anywhere else could sit unseen indefinitely — mobile had no
 * task socket AND no focus refetch.
 *
 * This socket is authenticated (auth.token), which is what puts it in the
 * server's `user:<userId>` room and its `pomodoro:<userId>` room — see the
 * io.on('connection') handler: both rooms are keyed off the VERIFIED user, not
 * off any client-sent sessionId, and the server replays pomodoro-state /
 * pomodoro-durations to each socket the moment it connects. So nothing here
 * needs a second connection, and nothing needs to poll.
 *
 * Server broadcasts, download queue + vault (io.emit, no room):
 *   download:job       — a download_jobs row (media_id stripped server-side:
 *                        unauthenticated surface, and media ids are capabilities)
 *   download:progress  — { id, percent } (yt-dlp) OR { id, downloaded, total }
 *   media:added        — a media row landed → bump mediaVersion so the gallery
 *                        can live-refresh (downloads land in the vault).
 *
 * Server pings, room `user:<userId>` — EVERY payload is empty on purpose, so a
 * ping cannot go stale between emit and read. Each one bumps a counter and the
 * screen that cares REFETCHES over authenticated HTTP:
 *   tasks:changed          — a task of theirs (or one they are on) was created,
 *                            edited, ticked or deleted → tasksVersion
 *   notes:changed          — a note changed → notesVersion
 *   calendars:changed      — a calendar brought in from elsewhere was synced,
 *                            hidden or removed → calendarsVersion
 *   pomodoro-task-changed  — a TASK-LINKED focus block started/stopped/finished
 *                            → focusVersion (re-read /pomodoro/widget and
 *                            /pomodoros/active, which those screens already read)
 *   pomodoro-state         — the shared timer changed; the payload IS the state,
 *                            so it is kept rather than counted
 *   pomodoro-durations     — the saved focus/break minutes changed
 *   message:new            — a direct message arrived; no chat UI yet, ignored.
 */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { io } from 'socket.io-client';
import { useServer, serverOrigin } from './ServerContext';
import { useAuth } from './AuthContext';
import { endedIdentity, visibleTimer, taskSessionFromPush } from '../utils/pomodoroState';

// The ended card the user last dismissed, by its server stamps. Persisted,
// because the server replays its last ended state to every socket on connect
// and the card would otherwise come back after every reload. Used to live in
// the Turtle tab's hook; it moved here with the timer, so that the app-level
// Live Activity driver honours a dismissal the same instant the card does.
const POMODORO_DISMISSED_KEY = 'pomodoroDismissedEndedId';

const DownloadsContext = createContext({
  jobs: [], active: 0, mediaVersion: 0,
  control: async () => {}, remove: async () => {}, enqueue: async () => {}, refresh: async () => {},
});

export const useDownloads = () => useContext(DownloadsContext);

// mediaVersion lives in its OWN context: the jobs value churns on every
// download:progress tick, and MediaGallery (which only cares about "did the
// vault change") was re-rendering per tick through useDownloads.
const MediaVersionContext = createContext({ mediaVersion: 0 });
export const useMediaVersion = () => useContext(MediaVersionContext);

// Its own context for the same reason: MediaGallery is the reader, and one of its
// renders is far too heavy to spend on a timer tick.
const SharedBoardsVersionContext = createContext(0);
export const useSharedBoardsVersion = () => useContext(SharedBoardsVersionContext);

// The cross-device sync signals, in their OWN context for the same reason
// mediaVersion has one: `jobs` churns on every download:progress tick, and a
// screen that only wants to know "did my tasks change on another device"
// must not re-render six times a second because something is downloading.
const SyncContext = createContext({
  tasksVersion: 0, notesVersion: 0, focusVersion: 0, calendarsVersion: 0,
  // Person-to-person messages. The counter is the "something arrived" bell; the
  // ping says WHO it was with, so an open thread can tell a message meant for
  // it from one in another conversation. Content-free by design — see
  // routes/messages.js.
  messagesVersion: 0, messagesPing: null,
  pomodoroState: null, pomodoroDurations: null,
  // The timer as the user should SEE it (translated, minus a dismissed ended
  // card), and the one way to dismiss. Both the Turtle tab's card and the
  // app-level Live Activity driver read this, never the raw payload.
  pomodoroView: null, dismissEndedTimer: () => {},
  // The last task-linked focus push ({ payload, receivedAt }) — see the listener.
  focusPush: null,
  // …and that push READ: the task-linked block as this device knows it, or
  // null. One copy, because two readers translating it separately is how the
  // Lock Screen and the chat header would come to disagree about one timer.
  focusSession: null,
});
export const useSyncSignals = () => useContext(SyncContext);

const pctOf = (j) =>
  typeof j.percent === 'number'
    ? j.percent
    : (j.total_bytes && j.downloaded_bytes != null)
      ? Math.min(100, Math.round((j.downloaded_bytes / j.total_bytes) * 100))
      : null;

export function DownloadsProvider({ children }) {
  const { serverIP, isConnected, api } = useServer();
  const { isAuthenticated, token, authIdentity, authGeneration } = useAuth();
  const [jobs, setJobs] = useState([]);
  const [mediaVersion, setMediaVersion] = useState(0);
  // Cross-device sync. The three counters are "something changed over there, go
  // and read it"; the two pomodoro values are the payload itself, because the
  // shared timer's state IS small and complete (see utils/pomodoroState).
  const [tasksVersion, setTasksVersion] = useState(0);
  const [notesVersion, setNotesVersion] = useState(0);
  const [sharedBoardsVersion, setSharedBoardsVersion] = useState(0);
  const [calendarsVersion, setCalendarsVersion] = useState(0);
  const [focusVersion, setFocusVersion] = useState(0);
  const [messagesVersion, setMessagesVersion] = useState(0);
  const [messagesPing, setMessagesPing] = useState(null);
  const [pomodoroState, setPomodoroState] = useState(null);
  const [pomodoroDurations, setPomodoroDurations] = useState(null);
  // The last `focus:changed` push, raw: { payload, receivedAt }.
  const [focusPush, setFocusPush] = useState(null);
  /**
   * THE TASK-LINKED BLOCK, read once for the whole app.
   *
   * It used to be read inside components/PomodoroLiveEffects, which is the
   * only place that needed it when the Lock Screen card was the only surface
   * drawing it. The chat header draws it now too, and a second reader doing
   * its OWN push-apply-and-rehydrate is exactly the shape that gave the pond's
   * timer two separately-translated copies before (see the note on
   * usePomodoroSocket) — plus a second `/pomodoros/active` on every change.
   *
   * So it lives beside `pomodoroView`: one socket, one read, one answer.
   */
  const [focusSession, setFocusSession] = useState(null);
  // Restored once from disk; a dismissal writes through. Until the read lands,
  // a replayed ended card may flash for a frame — the same race the hook had.
  const [dismissedEndedId, setDismissedEndedId] = useState(null);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(POMODORO_DISMISSED_KEY)
      .then((v) => { if (alive && v) setDismissedEndedId(v); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const socketRef = useRef(null);
  const authGenerationRef = useRef(authGeneration);
  authGenerationRef.current = authGeneration;

  const refresh = useCallback(async () => {
    const generation = authGeneration;
    if (!isAuthenticated || !generation) return;
    try {
      const r = await api.get('/downloads');
      if (authGenerationRef.current !== generation) return;
      if (r?.jobs) setJobs(r.jobs.map((j) => ({ ...j, percent: pctOf(j) })));
    } catch { /* offline / unauthorized */ }
  }, [api, authGeneration, isAuthenticated]);

  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);
  useEffect(() => { if (isAuthenticated && isConnected) refresh(); }, [isAuthenticated, isConnected, refresh]);

  useEffect(() => {
    setJobs([]);
    // A different account's timer is not this account's: drop the last one and
    // wait for the new socket's connect replay rather than showing the previous
    // user's focus block for a frame.
    setPomodoroState(null);
    setPomodoroDurations(null);
    setFocusPush(null);
    if (!serverIP || !isAuthenticated || !token || !authGeneration) return undefined;
    const generation = authGeneration;
    const accountId = String(authIdentity || '').split(':').slice(1).join(':');
    const isCurrent = () => authGenerationRef.current === generation;
    const accepts = (payload) =>
      isCurrent() &&
      (!payload?.userId || !accountId || String(payload.userId) === accountId);
    const socket = io(serverOrigin(serverIP), {
      auth: { token },
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 30000,
      randomizationFactor: 0.5,
    });
    socketRef.current = socket;

    /**
     * EVERY SYNC PING IS LIVE-ONLY. `tasks:changed`, `notes:changed`,
     * `message:new` and the media ping are fire-and-forget — socket.io does
     * not replay what was emitted while we were disconnected, so anything that
     * happened in that window is simply gone.
     *
     * We disconnect on purpose whenever the app backgrounds (battery), and the
     * network drops a websocket on its own often enough besides. So a RECONNECT
     * has to be treated as "catch up on everything", or a surface that is
     * already mounted sits there showing what it had before — which is exactly
     * the "I had to leave the chat and come back" bug: the push arrived (that
     * goes through APNs, not the socket), but the open thread was never told.
     *
     * `messagesPing` is CLEARED rather than left alone. The thread only
     * refetches when the ping names the person it is showing, so a stale ping
     * naming somebody else would make this catch-up skip the very conversation
     * being looked at. A null ping means "something happened, we do not know
     * with whom", which every listener takes at face value.
     */
    const catchUp = () => {
      setMediaVersion((v) => v + 1);
      setTasksVersion((v) => v + 1);
      setNotesVersion((v) => v + 1);
      setSharedBoardsVersion((v) => v + 1);
      setMessagesPing(null);
      setMessagesVersion((v) => v + 1);
    };

    // First connect needs no catch-up: every screen loads on mount anyway, and
    // bumping here would make each one fetch twice on launch.
    let connectedBefore = false;
    socket.on('connect', () => {
      if (!isCurrent()) return;
      refreshRef.current();
      if (connectedBefore) catchUp();
      connectedBefore = true;
    });

    socket.on('download:job', (job) => {
      if (!accepts(job)) return;
      setJobs((prev) => {
        const i = prev.findIndex((j) => j.id === job.id);
        const merged = i === -1 ? { ...job } : { ...prev[i], ...job };
        merged.percent = pctOf(merged);
        if (i === -1) return [merged, ...prev];
        const next = prev.slice(); next[i] = merged; return next;
      });
    });
    socket.on('download:progress', (p) => {
      if (!accepts(p)) return;
      setJobs((prev) => prev.map((j) => {
        if (j.id !== p.id) return j;
        const m = {
          ...j,
          downloaded_bytes: p.downloaded ?? j.downloaded_bytes,
          total_bytes: p.total ?? j.total_bytes,
          // Byte-style events carry no percent — clear the stale one so pctOf
          // recomputes from fresh bytes (else the bar freezes at first value).
          percent: typeof p.percent === 'number' ? p.percent : null,
        };
        m.percent = pctOf(m);
        return m;
      }));
    });
    // Any vault change → let the gallery reload: additions (ghost download,
    // upload from another device, folder-watcher ingest), deletions, and
    // in-place updates (JIT compress, AI re-understanding). The payload is
    // deliberately empty (unauthenticated surface) — the reload goes through
    // the authenticated list endpoints.
    const bumpMedia = (payload) => {
      if (accepts(payload)) setMediaVersion((v) => v + 1);
    };
    socket.on('media:added', bumpMedia);
    socket.on('media:removed', bumpMedia);
    socket.on('media:updated', bumpMedia);

    // ── Cross-device sync ────────────────────────────────────────────────────
    // Tasks had NO realtime path at all on mobile, and no focus refetch either,
    // so a task added, ticked or deleted on the desktop stayed invisible here
    // for as long as the app ran. The ping carries nothing (it cannot go stale);
    // the counter is what the Tasks / Notes screens watch to re-read over HTTP.
    // The server pings the ACTOR too, which is harmless: the refetch those
    // screens run is throttled and coalescing, and it overlays any optimistic
    // write still in flight.
    socket.on('tasks:changed', (p) => { if (accepts(p)) setTasksVersion((v) => v + 1); });
    socket.on('notes:changed', (p) => { if (accepts(p)) setNotesVersion((v) => v + 1); });
    // Somebody put something on a board I share, or took it off.
    socket.on('shared-boards:changed', (p) => { if (accepts(p)) setSharedBoardsVersion((v) => v + 1); });
    socket.on('calendars:changed', (p) => { if (accepts(p)) setCalendarsVersion((v) => v + 1); });
    // A message from a friend. Lives HERE rather than in the thread screen for
    // the same reason the focus listener moved up: the tab navigator is lazy,
    // so anything mounted inside a tab does not exist until that tab is first
    // opened, and a listener that is not there cannot ring. The ping carries no
    // text (socket auth is in observe mode on the pond — routes/messages.js);
    // whoever is listening refetches over authenticated HTTP.
    socket.on('message:new', (p) => {
      if (!isCurrent()) return;
      setMessagesPing({ withUserId: p?.withUserId ?? null, at: p?.at ?? Date.now() });
      setMessagesVersion((v) => v + 1);
    });
    // A TASK-LINKED focus block lives in `task_pomodoros`, not in the pond's
    // in-memory timer, so starting one never reached another device — the only
    // surface that noticed was the tray HUD, because it polls.
    socket.on('pomodoro-task-changed', (p) => { if (accepts(p)) setFocusVersion((v) => v + 1); });
    // THE HEADLINE FIX. This listener used to exist only inside the Turtle tab,
    // which the lazy tab navigator does not mount until it is first opened — so
    // a focus block started anywhere else simply did not exist on the phone.
    // The raw server payload is kept, not a translated one: the ended-card
    // "already dismissed" memory is keyed on the SERVER stamps (see
    // utils/pomodoroState.endedIdentity), which a local translation destroys.
    socket.on('pomodoro-state', (data) => {
      if (!accepts(data)) return;
      setPomodoroState(data || null);
      // The pond's timer changing is also the moment /pomodoro/widget starts
      // answering something else, so the Focus page's figures follow it. Replayed
      // on every (re)connect, which is exactly when a screen should catch up.
      setFocusVersion((v) => v + 1);
    });
    socket.on('pomodoro-durations', (d) => {
      if (accepts(d) && typeof d?.focus === 'number' && typeof d?.break === 'number') {
        setPomodoroDurations({ focus: d.focus, break: d.break });
      }
    });
    // The TASK-LINKED block, WITH its state: the pond now sends the block it
    // holds (its own start stamp, planned end, titles) and serverNow, on every
    // start / stop / finish on any of this person's devices. The Focus page
    // applies it straight off (utils/pomodoroState.taskSessionFromPush), no
    // round trip; the payload-free ping above still bumps focusVersion, so the
    // re-read that follows confirms rather than discovers. Kept raw, with the
    // moment it arrived, so the same push is never applied twice.
    socket.on('focus:changed', (p) => {
      if (!accepts(p)) return;
      setFocusPush({ payload: p && typeof p === 'object' ? p : {}, receivedAt: Date.now() });
    });

    return () => { socket.removeAllListeners(); socket.disconnect(); socketRef.current = null; };
  }, [authGeneration, authIdentity, isAuthenticated, serverIP, token]);

  // Battery: drop the socket while backgrounded, reconnect on return (same
  // pattern as the Claude session socket). Only the stable 'background' /
  // 'active' states — 'inactive' (app-switcher peek) is ignored so a quick
  // peek doesn't churn the connection.
  //
  // The CATCH-UP that follows is not here any more: it hangs off the socket's
  // own 'connect' event instead. Coming back from the background is only one
  // of the ways the connection drops — a websocket also dies on a network
  // blip, a tunnel reconnect, or the pond restarting, and all of those lose
  // exactly the same pings while the app is wide open in front of you. Doing
  // it on reconnect covers every one; doing it here covered only this one.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      const sock = socketRef.current;
      if (!sock) return;
      if (s === 'background') sock.disconnect();
      else if (s === 'active' && !sock.connected) sock.connect();
    });
    return () => sub?.remove();
  }, []);

  const control = useCallback(async (id, action) => {
    try { await api.post(`/downloads/${id}/${action}`, {}); await refresh(); } catch { /* ignore */ }
  }, [api, refresh]);
  const remove = useCallback(async (id) => {
    try { await api.delete(`/downloads/${id}`); } catch { /* ignore */ }
    setJobs((prev) => prev.filter((j) => j.id !== id));
  }, [api]);
  const enqueue = useCallback(async (url) => {
    try { await api.post('/downloads', { url }); await refresh(); } catch { /* ignore */ }
  }, [api, refresh]);

  const active = jobs.filter((j) => ['queued', 'downloading', 'ingesting'].includes(j.status)).length;

  const value = useMemo(
    () => ({ jobs, active, mediaVersion, control, remove, enqueue, refresh }),
    [jobs, active, mediaVersion, control, remove, enqueue, refresh],
  );
  const mediaValue = useMemo(() => ({ mediaVersion }), [mediaVersion]);
  // Dismiss the ended card currently on show. Remembering its identity is what
  // keeps the server's replay of it from bringing it back after a reload;
  // nothing to remember if what is showing is not an ended card.
  const pomodoroStateRef = useRef(pomodoroState);
  pomodoroStateRef.current = pomodoroState;
  const dismissEndedTimer = useCallback(() => {
    const id = endedIdentity(pomodoroStateRef.current);
    if (!id) return;
    setDismissedEndedId(id);
    AsyncStorage.setItem(POMODORO_DISMISSED_KEY, id).catch(() => {});
  }, []);
  const pomodoroView = useMemo(() => visibleTimer(pomodoroState, dismissedEndedId), [pomodoroState, dismissedEndedId]);

  /**
   * Apply the task-linked push, or go and ask when it cannot say.
   *
   * A push carries the whole block, so a start or a stop on any device lands
   * here with no round trip. What a push cannot cover is arriving LATE — the
   * app launching into a block that began an hour ago, or a reconnect that
   * missed the event — and `/pomodoros/active` is the pond's answer for
   * exactly that. Every bump of focusVersion (the payload-free ping, and the
   * reconnect catch-up) sends us there too, so the read confirms rather than
   * discovers.
   */
  useEffect(() => {
    let cancelled = false;
    const rehydrate = async () => {
      try {
        const res = await api.get('/pomodoros/active');
        if (cancelled) return;
        const p = res?.pomodoro;
        const applied = taskSessionFromPush({
          session: p ? { ...p, status: p.status || 'in_progress' } : null,
          serverNow: res?.serverNow,
        });
        setFocusSession(applied.action === 'set' ? applied.session : null);
      } catch {
        // Offline, or a pond too old to answer. Keep what we had: a failed
        // read is not evidence that the block stopped.
      }
    };
    const fromPush = focusPush ? taskSessionFromPush(focusPush.payload) : { action: 'resync' };
    if (fromPush.action === 'set') setFocusSession(fromPush.session);
    else if (fromPush.action === 'clear') setFocusSession(null);
    else rehydrate();
    return () => { cancelled = true; };
  }, [api, focusPush, focusVersion]);

  /**
   * …and let go of it ON TIME. Nothing is pushed at the instant a block's last
   * second passes — the pond settles stale rows when something next reads them
   * — so without this it would sit at 0:00 until the next event. While the app
   * is awake, this is what takes it down the moment it is over.
   */
  useEffect(() => {
    const endsAt = Number(focusSession?.endsAt);
    if (!Number.isFinite(endsAt)) return undefined;
    const left = endsAt - Date.now();
    if (left <= 0) { setFocusSession(null); return undefined; }
    const timer = setTimeout(() => setFocusSession(null), left);
    return () => clearTimeout(timer);
  }, [focusSession]);

  const syncValue = useMemo(
    () => ({ tasksVersion, notesVersion, focusVersion, calendarsVersion, messagesVersion, messagesPing, pomodoroState, pomodoroDurations, pomodoroView, dismissEndedTimer, focusPush, focusSession }),
    [tasksVersion, notesVersion, focusVersion, calendarsVersion, messagesVersion, messagesPing, pomodoroState, pomodoroDurations, pomodoroView, dismissEndedTimer, focusPush, focusSession],
  );
  return (
    <DownloadsContext.Provider value={value}>
      <MediaVersionContext.Provider value={mediaValue}>
        <SharedBoardsVersionContext.Provider value={sharedBoardsVersion}>
          <SyncContext.Provider value={syncValue}>{children}</SyncContext.Provider>
        </SharedBoardsVersionContext.Provider>
      </MediaVersionContext.Provider>
    </DownloadsContext.Provider>
  );
}
