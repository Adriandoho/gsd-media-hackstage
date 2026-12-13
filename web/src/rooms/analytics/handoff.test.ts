import { describe, expect, it } from 'vitest';
import { analyticsExample } from '../../data/analytics';
import { createMockApi } from '../../data/mockApi';
import { createEditingSession } from '../editing/session';
import { chatHandoff, putInChat } from './handoff';

const REQUEST = analyticsExample.expected.suggested_request;
const open = () => createEditingSession(createMockApi({ delay: 0 }), { jobPollMs: 1, projectPollMs: 60_000 });

/** A session with a project and its first edit, so the chat is open. */
async function withEdit() {
  const session = open();
  await session.pickSource(null);
  await session.createFirstEdit();
  return session;
}

describe('Pune în chatul din Editing Room', () => {
  it('puts the request in the chat as unsent text and sends nothing', async () => {
    const session = await withEdit();
    const before = session.getState();
    expect(chatHandoff(before, REQUEST)).toEqual({ ready: true, blocked: null, replaces: false });
    expect(putInChat(session, `  ${REQUEST}  `)).toBe(true);
    const state = session.getState();
    expect(state.draft).toBe(REQUEST);
    // Nothing was sent: the same project, the same versions, no new line in the chat, nothing running.
    expect(state.project).toBe(before.project);
    expect(state.versions).toBe(before.versions);
    expect(state.thread).toBe(before.thread);
    expect(state.busy).toBeNull();
  });

  it('says that other unsent text will be replaced, then replaces it (D2)', async () => {
    const session = await withEdit();
    session.setDraft('Fă hook-ul mai agresiv.');
    expect(chatHandoff(session.getState(), REQUEST)).toEqual({ ready: true, blocked: null, replaces: true });
    expect(putInChat(session, REQUEST)).toBe(true);
    expect(session.getState().draft).toBe(REQUEST);
  });

  it('does not count the same text, or blanks, as text to replace', async () => {
    const session = await withEdit();
    session.setDraft(`${REQUEST} `);
    expect(chatHandoff(session.getState(), REQUEST).replaces).toBe(false);
    session.setDraft('   ');
    expect(chatHandoff(session.getState(), REQUEST).replaces).toBe(false);
  });

  it('is blocked before the first edit, with or without a project (D3)', async () => {
    const empty = open();
    expect(chatHandoff(empty.getState(), REQUEST)).toEqual({ ready: false, blocked: 'no-edit', replaces: false });
    expect(putInChat(empty, REQUEST)).toBe(false);
    expect(empty.getState().draft).toBe('');

    const noEdit = open();
    await noEdit.pickSource(null);
    expect(chatHandoff(noEdit.getState(), REQUEST).blocked).toBe('no-edit');
    expect(putInChat(noEdit, REQUEST)).toBe(false);
    expect(noEdit.getState().draft).toBe('');
  });

  it('puts nothing in the chat when there is no request, and keeps the text that was there', async () => {
    const session = await withEdit();
    session.setDraft('Textul meu.');
    expect(chatHandoff(session.getState(), '   ')).toEqual({ ready: false, blocked: 'nothing', replaces: false });
    expect(putInChat(session, '')).toBe(false);
    expect(session.getState().draft).toBe('Textul meu.');
  });
});
