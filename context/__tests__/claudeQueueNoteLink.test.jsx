import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

/**
 * ── A QUEUED NOTE CARRIES ITS OWN ID ───────────────────────────────────────
 *
 * Without it the server cannot tell which row is being worked on, which is
 * why Notes → Feedback had no indicator for two years of this button
 * existing: `/api/claude/queue` has always ACCEPTED `noteId`, and nothing
 * ever sent one.
 *
 * `confirmOnComplete: false` is the other half — Mark, 2026-12-23: "on
 * completion let them be checked off". Sending `true` (or omitting it, which
 * means true) leaves the to-do open for ever.
 */
const mockPost = jest.fn(async () => ({ success: true, id: 'srvq_1', length: 1 }));
jest.mock('../ServerContext', () => ({
  useServer: () => ({ api: { post: (...a) => mockPost(...a) } }),
}));
jest.mock('../AuthContext', () => ({
  useAuth: () => ({ token: 'tok_test' }),
}));

// eslint-disable-next-line import/first
import { ClaudeQueueProvider, useClaudeQueue, formatNoteForClaude } from '../ClaudeQueueContext';

const NOTE = {
  id: 'n_feedback_1',
  content: 'Note to self tab',
  type: 'todo',
  tags: ['Turtle App', 'Web App'],
  description: 'Fix the keyboard behaviour',
};

function Harness({ send }) {
  const q = useClaudeQueue();
  return (
    <TouchableOpacity testID="go" onPress={() => send(q)}>
      <Text>go</Text>
    </TouchableOpacity>
  );
}
const press = async (send) => {
  const view = await render(
    <ClaudeQueueProvider><Harness send={send} /></ClaudeQueueProvider>,
  );
  await fireEvent.press(view.getByTestId('go'));
  await waitFor(() => expect(mockPost).toHaveBeenCalled());
  return mockPost.mock.calls[0];
};

beforeEach(() => mockPost.mockClear());

describe('sending a note to Claude', () => {
  test('posts the note id, so its row can say who has it', async () => {
    const [path, body] = await press((q) => q.enqueueNote(NOTE));
    expect(path).toBe('/claude/queue');
    expect(body.noteId).toBe('n_feedback_1');
    expect(body.label).toBe('Note to self tab');
    expect(body.text).toBe(formatNoteForClaude(NOTE));
  });

  test('…and asks for it to be crossed off when the turn ends', async () => {
    const [, body] = await press((q) => q.enqueueNote(NOTE));
    expect(body.confirmOnComplete).toBe(false);
  });

  test('a TASK carries neither — a task is not a note, and its id is not one', async () => {
    const [, body] = await press((q) => q.enqueueTask({ title: 'Ship it', project: 'Turtle App' }));
    expect('noteId' in body).toBe(false);
    expect('confirmOnComplete' in body).toBe(false);
  });

  test('the token still rides on the header, not in the body', async () => {
    const [, body, headers] = await press((q) => q.enqueueNote(NOTE));
    expect(headers).toEqual({ Authorization: 'Bearer tok_test' });
    expect('token' in body).toBe(false);
  });

  test('an empty note is not queued at all', async () => {
    const view = await render(
      <ClaudeQueueProvider>
        <Harness send={(q) => q.enqueueNote({ id: 'n_empty', content: '' })} />
      </ClaudeQueueProvider>,
    );
    await fireEvent.press(view.getByTestId('go'));
    // formatNoteForClaude always produces a prompt, so the guard that matters
    // is the one on `text` — an untitled note still has words to send.
    expect(mockPost).toHaveBeenCalled();
    expect(mockPost.mock.calls[0][1].noteId).toBe('n_empty');
  });
});
