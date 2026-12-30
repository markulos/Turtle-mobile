import fs from 'fs';
import React from 'react';
import { render } from '@testing-library/react-native';

import ClaudeWorkChip, { CLAUDE_WORK_LABELS } from '../ClaudeWorkChip';

/**
 * ── A FEEDBACK NOTE SAYS WHO HAS IT ────────────────────────────────────────
 *
 * Mark, 2026-12-23, over Notes → Feedback: "let the feedback notes that have
 * been queued / actively being worked on by Claude have an indicator of being
 * worked on and on completion let them be checked off."
 *
 * The chip is the indicator. The checking-off is the server's (`done`), which
 * is why the only thing held here about completion is that a finished row
 * never ALSO wears a status — the tick is the ending, and two marks for one
 * fact is how they drift apart.
 */
const theme = {
  colors: {
    accent: '#F5A524', accentInk: '#8A5A00', accentInfo: '#3B82F6',
    textPrimary: '#111', textMuted: '#888',
  },
};

describe('ClaudeWorkChip', () => {
  test('says it is waiting, with a dot that does not move', async () => {
    const view = await render(<ClaudeWorkChip status="queued" theme={theme} />);
    expect(view.getByText('Queued for Claude')).toBeTruthy();
    expect(view.getByTestId('claude-work-dot-still')).toBeTruthy();
    expect(view.queryByTestId('claude-work-dot-live')).toBeNull();
  });

  test('says it is being worked on, and THAT one breathes', async () => {
    // Only the live state animates: a list of queued feedback would otherwise
    // be a column of pulsing chips, none of which meant "now".
    const view = await render(<ClaudeWorkChip status="working" theme={theme} />);
    expect(view.getByText('Claude is on it')).toBeTruthy();
    expect(view.getByTestId('claude-work-dot-live')).toBeTruthy();
    expect(view.queryByTestId('claude-work-dot-still')).toBeNull();
  });

  test('draws nothing for a note nobody has — or a status this build predates', async () => {
    for (const status of [null, undefined, '', 'planned', 'in_progress']) {
      const view = await render(<ClaudeWorkChip status={status} theme={theme} />);
      expect(view.queryByTestId('claude-work-chip')).toBeNull();
    }
  });

  test('the label is announced, so the state is not colour-only', async () => {
    const view = await render(<ClaudeWorkChip status="working" theme={theme} />);
    expect(view.getByTestId('claude-work-chip').props.accessibilityLabel).toBe('Claude is on it');
  });

  test('a theme with no accent still draws a legible chip', async () => {
    // Every colour has a fallback: a half-built theme must not paint the text
    // `undefined`, which renders as the platform default on an accent fill.
    const view = await render(<ClaudeWorkChip status="queued" theme={{}} />);
    expect(view.getByText('Queued for Claude')).toBeTruthy();
  });

  test('the two labels are the whole vocabulary', () => {
    expect(Object.keys(CLAUDE_WORK_LABELS).sort()).toEqual(['queued', 'working']);
  });
});

/**
 * The row's half of it. A scan, for the reason noteCardFooter.scan gives: what
 * regresses is WHERE the chip hangs and WHICH key is suppressed, and a render
 * tree puts the same elements on screen either way.
 */
describe('the note row shows it, and drops the key that would double it', () => {
  const SRC = fs.readFileSync('screens/NotesScreen/index.jsx', 'utf8');
  const noteRow = (() => {
    const from = SRC.indexOf('function NoteRowImpl(');
    const to = SRC.indexOf('const NoteRow = React.memo', from);
    if (from < 0 || to < 0) throw new Error('NoteRowImpl not found — this scan is reading the wrong file');
    return SRC.slice(from, to);
  })();

  test('the status comes from the server, never from the client', () => {
    expect(noteRow).toContain('const claudeWork = !isDone ? note.claudeStatus : null;');
  });

  test('a ticked note wears no status — the tick IS the ending', () => {
    // `!isDone ?` above is that rule; this names it so a refactor that drops
    // the guard fails here rather than shipping a row that is both done and
    // "being worked on".
    expect(noteRow).toMatch(/!isDone \? note\.claudeStatus/);
  });

  test('the chip is drawn in the tag row, before the tags', () => {
    const row = noteRow.indexOf('{(claudeWork || (Array.isArray(note.tags) && note.tags.length > 0)) && (');
    const chip = noteRow.indexOf('<ClaudeWorkChip status={claudeWork} theme={theme} />');
    const tags = noteRow.indexOf('.slice(0, 4).map((t) => (');
    expect(row).toBeGreaterThan(-1);
    expect(chip).toBeGreaterThan(row);
    expect(tags).toBeGreaterThan(chip);
  });

  test('…and on a note with no tags at all', () => {
    // The old condition was `note.tags.length > 0`, which would have hidden
    // the chip on exactly the notes that are most often untagged.
    expect(noteRow).toContain('{(claudeWork || (Array.isArray(note.tags) && note.tags.length > 0)) && (');
  });

  test('the send-to-Claude key goes while Claude already has it', () => {
    expect(noteRow).toContain('{isTodo && onSendToClaude && !claudeWork && (');
  });

  test('the screen imports the chip from its own folder', () => {
    expect(SRC).toContain("import ClaudeWorkChip from './ClaudeWorkChip';");
  });
});
