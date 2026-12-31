/**
 * WHAT A CLOSING NOTE HAS TO SAVE.
 *
 * Leaving a note used to throw away what was written in it: the back key and
 * the swipe from the left edge closed the page, and only Done saved. A swipe
 * is easy to make by accident, and a page of writing went with it. Leaving now
 * saves, the way a notes app does (nothing typed, nothing saved), so there is
 * one question to answer here: is there anything new?
 */

/** Longest first line that is taken whole as a title. */
const TITLE_MAX = 120;

/**
 * A note is a title and a body, and the pond refuses one with no title. Text
 * written straight into the body is a note all the same, so its first line
 * becomes the title, as it reads on the page.
 */
export function titleAndBody({ content, description }) {
  const title = String(content || '').trim();
  const body = String(description || '').trim();
  if (title || !body) return { content: title, description: body };
  const end = body.indexOf('\n');
  const first = (end < 0 ? body : body.slice(0, end)).trim();
  if (first.length <= TITLE_MAX) {
    return { content: first, description: end < 0 ? '' : body.slice(end + 1).trim() };
  }
  // A whole paragraph on the first line: its opening words name the note, and
  // the paragraph stays whole where it was written.
  const cut = first.slice(0, 80);
  const space = cut.lastIndexOf(' ');
  return { content: `${(space > 40 ? cut.slice(0, space) : cut).trim()}…`, description: body };
}

const sameList = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Is there something in this page the pond does not have?
 *
 * @param isNew a capture, nothing of it is saved yet
 * @param before what the page was opened with
 * @param now    what it says as it closes
 */
export function hasUnsaved({ isNew, before, now }) {
  const written = !!(String(now.content || '').trim() || String(now.description || '').trim());
  // A note cannot be emptied by leaving it: that is what deleting is for.
  if (!written) return false;
  if (isNew) return true;
  return String(now.content || '') !== String(before.content || '')
    || String(now.description || '') !== String(before.description || '')
    || now.mode !== before.mode
    || !!now.readOnly !== !!before.readOnly
    || !sameList(now.tags, before.tags)
    || !sameList(now.involvedUsers, before.involvedUsers);
}
