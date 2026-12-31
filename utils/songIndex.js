/**
 * WHAT THE INDEX BESIDE THE SONGS SAYS, for the order the songs are in.
 *
 * A to Z, the groups are letters and the letters are printed on the bar: a
 * column of them is an INDEX, 'M' means "M is here". Newest first they are
 * everywhere at once (300 songs make 170 runs of a shared initial), so there
 * the groups are the months the songs arrived in, nothing is printed, and the
 * readout names the month being passed.
 *
 * Shape: what TimelineScrubber reads. `starts[i]` is the first row of group i,
 * `labels` and `countLabels` name it, `yearMarks` is what gets printed.
 */
export const EMPTY_INDEX = Object.freeze({ starts: [], labels: [], countLabels: [], total: 0, yearMarks: [] });

const songsLabel = (n) => `${n} song${n === 1 ? '' : 's'}`;

/** The run a row belongs to: a letter, or '#' for anything that is not one. */
function letterOf(title) {
  const ch = String(title || '').trim().charAt(0).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

function monthOf(row) {
  const raw = row && row.uploadDate;
  const d = raw ? new Date(raw) : null;
  if (!d || Number.isNaN(d.getTime())) return { key: '', label: '' };
  return {
    key: `${d.getFullYear()}-${d.getMonth()}`,
    label: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
  };
}

export function songIndex(rows, { az, titleOf }) {
  const total = rows.length;
  if (total < 2) return EMPTY_INDEX;
  const starts = []; const labels = []; const counts = []; const yearMarks = [];
  let last = null;
  for (let i = 0; i < total; i++) {
    const group = az ? { key: letterOf(titleOf(rows[i])) } : monthOf(rows[i]);
    if (group.key !== last) {
      last = group.key;
      starts.push(i);
      labels.push(az ? group.key : group.label);
      counts.push(0);
      // Real letters only: a '#' at the top of an alphabet is not a letter.
      if (az && group.key !== '#') yearMarks.push({ year: group.key, frac: i / Math.max(1, total - 1) });
    }
    counts[counts.length - 1] += 1;
  }
  return { starts, labels, countLabels: counts.map(songsLabel), total, yearMarks };
}
