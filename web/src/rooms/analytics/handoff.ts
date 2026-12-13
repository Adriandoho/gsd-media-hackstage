// "Pune în chatul din Editing Room". The request becomes the unsent text of
// the chat in Editing Room, through the session that room already has. It is
// never sent from here: the creator reads it there and presses Trimite.

import type { EditingSession, SessionState } from '../editing/session';

export interface ChatHandoff {
  /** True when the request can be put in the chat now. */
  ready: boolean;
  /**
   * Why it cannot: there is nothing to put, or Editing Room has no edit yet,
   * and its chat opens with the first edit.
   */
  blocked: 'nothing' | 'no-edit' | null;
  /** True when the chat already holds other unsent text, which the request would replace. */
  replaces: boolean;
}

export function chatHandoff(editing: SessionState, request: string): ChatHandoff {
  const text = request.trim();
  if (text === '') return { ready: false, blocked: 'nothing', replaces: false };
  if ((editing.project?.head_version ?? null) === null) return { ready: false, blocked: 'no-edit', replaces: false };
  const unsent = editing.draft.trim();
  return { ready: true, blocked: null, replaces: unsent !== '' && unsent !== text };
}

/** Puts the request in the chat as unsent text. Returns false, and changes nothing, when it cannot. */
export function putInChat(session: EditingSession, request: string): boolean {
  if (!chatHandoff(session.getState(), request).ready) return false;
  session.setDraft(request.trim());
  return true;
}
