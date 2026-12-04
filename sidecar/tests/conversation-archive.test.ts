import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db';
import { ProjectStore } from '../src/stores/projects';
import { ConversationStore } from '../src/stores/conversations';

function setup() {
  const db = openDb(mkdtempSync(join(tmpdir(), 'pupitre-archive-')));
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const project = projects.create({ name: 'Pupitre', path: '/tmp' });
  function conversation(title: string, idleDays: number) {
    const at = new Date(Date.now() - idleDays * 86_400_000).toISOString();
    const created = conversations.create({ projectId: project.id, provider: 'claude', model: 'test', firstMessage: title });
    conversations.appendEvent(created.id, { type: 'user-message', text: title, images: [] }, at);
    conversations.appendEvent(created.id, { type: 'text-final', text: 'C’est fait.' }, at);
    return created;
  }
  return { db, conversations, conversation };
}

test('archiver ne déplace plus la conversation dans le temps, et un message la désarchive', () => {
  const c = setup();
  const conversation = c.conversation('Sujet', 2);
  const before = c.conversations.get(conversation.id)!.updated_at;

  const archived = c.conversations.setArchived(conversation.id, true)!;
  expect(archived).toMatchObject({ archived: true, archived_by: null, updated_at: before });
  expect(archived.archived_at).not.toBeNull();
  expect(c.conversations.setArchived(conversation.id, false)!.updated_at).toBe(before);

  c.conversations.setArchived(conversation.id, true);
  c.conversations.appendEvent(conversation.id, { type: 'text-final', text: 'Réponse tardive' });
  expect(c.conversations.get(conversation.id)?.archived).toBe(true);
  c.conversations.appendEvent(conversation.id, { type: 'user-message', text: 'Je reprends', images: [] });
  expect(c.conversations.get(conversation.id)).toMatchObject({ archived: false, archived_at: null, archived_by: null });
  c.db.close();
});
