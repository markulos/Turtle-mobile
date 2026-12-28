/**
 * Tapping a "download finished" notification opens what was downloaded.
 *
 * Mark, 2026-12-27: "on notification of download finished ... on click
 * redirect to that notification element, for a downloaded video let it be
 * viewing this element on its board." On a phone the first thing a
 * notification means is the banner, and tapping one of these did nothing at
 * all: the app came up on whatever tab you left it on and the video you had
 * just been told about was somewhere in the vault.
 *
 * The push already carries the answer — `{ type: 'download', subjectId }`,
 * which is the media row the download became (server/services/batchNotices) —
 * so this is a hand-off and no lookup: the vault resolves the id, opens the
 * item in the viewer and puts its board up behind it
 * (MediaGallery.openMediaById). A download that FAILED has no row and sends no
 * id, so its banner stays what it is, which is a notice and not an errand.
 *
 * ── Why the OpenTarget bus and not a service of its own ───────────────────
 *
 * That bus already PARKS: the Photos tab is lazy, so on a cold start the vault
 * does not exist when the tap is handled, and the target waits in the bus's one
 * slot until it mounts and takes it. It is the same channel the bell's rows and
 * a global-search hit use, so there is exactly one way into the vault from
 * outside it.
 *
 * Root-mounted and renders nothing, like MessageNotifications next door, and
 * for the same reason: a listener that lives inside a tab does not exist until
 * that tab has been opened, which is never true of the cold start this mostly
 * has to serve. The cold-start replay is read ONCE per run — it answers with
 * the same tap every time it is asked, and a remount must not re-open
 * something the user has already closed.
 */
import { useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { useOpenTarget } from '../context/OpenTargetContext';
import { navigateToTab } from '../services/navigationRef';

/** The vault, which owns every panel one of these can land in. */
const VAULT_TAB = 'Photos';

/** Module scope, not a ref: it is per RUN, not per mount. */
let coldStartRead = false;

/**
 * What one tapped notification does. Exported for the test: the component
 * around it is an effect and a `return null`.
 *
 * `open` is the bus's own function. Called BEFORE navigating, like the chat
 * intent next door: on a cold start the vault reads the target as it mounts,
 * and the navigator is what mounts it.
 */
export function handleDownloadResponse(resp, open) {
  const data = resp?.notification?.request?.content?.data || {};
  if (data.type !== 'download') return false;
  // Only the grain that became something. 'download-failed' arrives under the
  // same type — one notice family, because "tell me about downloads" is one
  // question — and carries no id.
  if (data.subjectType && data.subjectType !== 'download') return false;
  const id = String(data.subjectId || '').trim();
  if (!id) return false;
  open?.({ kind: 'media', id });
  navigateToTab(VAULT_TAB);
  return true;
}

export default function DownloadNotifications() {
  const { open } = useOpenTarget();

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(
      (resp) => handleDownloadResponse(resp, open),
    );

    if (!coldStartRead) {
      coldStartRead = true;
      Notifications.getLastNotificationResponseAsync?.()
        .then((r) => { if (r) handleDownloadResponse(r, open); })
        .catch(() => { /* no launch notification, which is the normal case */ });
    }

    return () => sub?.remove?.();
  }, [open]);

  return null;
}

/** Tests only — the cold-start guard is module state. */
export function __resetColdStart() {
  coldStartRead = false;
}
