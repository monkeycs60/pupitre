import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db';
import { ProjectStore } from '../src/stores/projects';
import { ConversationStore } from '../src/stores/conversations';
import { SettingsStore } from '../src/stores/settings';
import {
  ConversationTriageService,
  STALE_REASON,
  parseTriageJudgements,
  triagePrompt,
  type TriageCandidate,
  type TriageJudgement,
} from '../src/conversation-triage';

const NOW = Date.parse('2026-12-04T09:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

function setup(judge: (candidates: TriageCandidate[]) => TriageJudgement[] = () => []) {
  const db = openDb(mkdtempSync(join(tmpdir(), 'pupitre-triage-')));
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const settings = new SettingsStore(db);
  const project = projects.create({ name: 'Pupitre', path: '/tmp' });
  const running = new Set<string>();
  const dirty = new Set<string>();
  const calls: TriageCandidate[][] = [];
  const archivedIds: string[] = [];
  const service = new ConversationTriageService({
    db,
    judge: async (candidates) => { calls.push(candidates); return judge(candidates); },
    isRunning: (id) => running.has(id),
    isDirty: async (path) => dirty.has(path),
    getMode: () => settings.get('conversationTriageMode'),
    setMode: (mode) => settings.set('conversationTriageMode', mode),
    onArchived: (id) => archivedIds.push(id),
    now: () => NOW,
    sleep: async () => {},
  });
  function conversation(title: string, idleDays: number, answer = 'C’est fait.') {
    const created = conversations.create({ projectId: project.id, provider: 'claude', model: 'test', firstMessage: title });
    conversations.appendEvent(created.id, { type: 'user-message', text: title, images: [] }, daysAgo(idleDays));
    conversations.appendEvent(created.id, { type: 'text-final', text: answer }, daysAgo(idleDays));
    conversations.markAnswered(created.id);
    conversations.markRead(created.id);
    return created;
  }
  return { db, conversations, settings, service, running, dirty, calls, archivedIds, conversation };
}

const verdict = (value: TriageJudgement['verdict'], reason: string) =>
  (candidates: TriageCandidate[]) => candidates.map((candidate) => ({ conversationId: candidate.conversationId, verdict: value, reason }));

test('le premier passage liste sans rien archiver', async () => {
  const c = setup(verdict('done', 'Question posée, réponse donnée'));
  const done = c.conversation('Config Vite', 2);
  const old = c.conversation('Vieux sujet', 45);
  const fresh = c.conversation('Sujet du jour', 0.2);

  expect(await c.service.pass()).toEqual({ judged: 2, archived: 0 });

  const state = c.service.state();
  expect(state.mode).toBe('preview');
  expect(state.proposals.map((item) => [item.conversationId, item.verdict, item.reason])).toEqual([
    [done.id, 'done', 'Question posée, réponse donnée'],
    [old.id, 'stale', STALE_REASON],
  ]);
  expect(c.calls.flat().map((candidate) => candidate.conversationId)).toEqual([done.id]);
  expect(c.conversations.get(done.id)?.archived).toBe(false);
  expect(c.conversations.get(fresh.id)?.archived).toBe(false);
  c.db.close();
});

test('doute et travail en cours restent, sauf après 30 jours sans activité', async () => {
  const c = setup((candidates) => candidates.map((candidate) => ({
    conversationId: candidate.conversationId,
    verdict: candidate.title.startsWith('Plan') ? 'ongoing' : 'doubt',
    reason: 'À reprendre',
  })));
  const plan = c.conversation('Plan de migration', 5);
  c.conversation('Sujet flou', 3);
  const forgotten = c.conversation('Plan oublié', 31);

  await c.service.pass();

  expect(c.service.state().proposals.map((item) => item.conversationId)).toEqual([forgotten.id]);
  expect(c.service.state().proposals.some((item) => item.conversationId === plan.id)).toBe(false);
  c.db.close();
});

test('« done » sans raison compte comme un doute', async () => {
  const c = setup(verdict('done', ''));
  c.conversation('Sujet', 2);
  await c.service.pass();
  expect(c.service.state().proposals).toEqual([]);
  c.db.close();
});

test('exclusions dures : épinglée, en cours, non lue, worktree modifié', async () => {
  const c = setup(verdict('done', 'Terminé'));
  const pinned = c.conversation('Épinglée', 2);
  c.conversations.setPinned(pinned.id, true);
  const busy = c.conversation('En cours', 2);
  c.running.add(busy.id);
  const unread = c.conversation('Non lue', 2);
  c.db.query('UPDATE conversations SET answered_turn = last_read_turn + 1 WHERE id = ?').run(unread.id);
  const worktree = c.conversation('Worktree', 2);
  c.db.query('UPDATE conversations SET worktree_path = ? WHERE id = ?').run('/tmp/wt-sale', worktree.id);
  c.dirty.add('/tmp/wt-sale');
  const clean = c.conversation('Propre', 2);

  await c.service.pass();

  expect(c.service.state().proposals.map((item) => item.conversationId)).toEqual([clean.id]);
  c.db.close();
});

test('la relecture range la sélection, garde le reste et active le tri quotidien', async () => {
  const c = setup(verdict('done', 'Terminé'));
  const first = c.conversation('Un', 2);
  const second = c.conversation('Deux', 3);

  await c.service.pass();
  expect(await c.service.apply([first.id], [second.id])).toEqual({ archived: 1, kept: 1 });

  expect(c.conversations.get(first.id)).toMatchObject({ archived: true, archived_by: 'triage' });
  expect(c.conversations.get(second.id)?.archived).toBe(false);
  expect(c.archivedIds).toEqual([first.id]);
  expect(c.service.mode()).toBe('auto');
  expect(c.service.state().archived.map((item) => item.conversationId)).toEqual([first.id]);

  await c.service.pass();
  expect(c.conversations.get(second.id)?.archived).toBe(false);
  c.db.close();
});

test('en mode automatique, une passe range seule et « Tout remettre » annule', async () => {
  const c = setup(verdict('done', 'Terminé'));
  c.settings.set('conversationTriageMode', 'auto');
  const done = c.conversation('Fini', 2);

  expect(await c.service.pass()).toEqual({ judged: 1, archived: 1 });
  expect(c.service.restore([done.id])).toBe(1);
  expect(c.conversations.get(done.id)?.archived).toBe(false);

  await c.service.pass();
  expect(c.conversations.get(done.id)?.archived).toBe(false);
  c.db.close();
});

test('une conversation reprise est rejugée, pas rangée sur un vieux verdict', async () => {
  const c = setup(verdict('done', 'Terminé'));
  const resumed = c.conversation('Reprise', 2);
  await c.service.pass();
  c.conversations.appendEvent(resumed.id, { type: 'user-message', text: 'Et maintenant ?', images: [] }, daysAgo(1.5));
  c.conversations.appendEvent(resumed.id, { type: 'text-final', text: 'Voici la suite.' }, daysAgo(1.5));
  c.conversations.markAnswered(resumed.id);
  c.conversations.markRead(resumed.id);

  expect(c.service.state().proposals).toEqual([]);
  await c.service.pass();
  expect(c.calls).toHaveLength(2);
  expect(c.service.state().proposals.map((item) => item.conversationId)).toEqual([resumed.id]);
  c.db.close();
});

test('le plafond d’appels met la passe en pause au lieu de perdre le lot', async () => {
  let attempts = 0;
  const c = setup();
  const service = new ConversationTriageService({
    db: c.db,
    judge: async (candidates) => {
      attempts++;
      if (attempts === 1) throw new Error('Plafond des appels automatiques atteint : tri des conversations');
      return verdict('done', 'Terminé')(candidates);
    },
    isRunning: () => false,
    isDirty: async () => false,
    getMode: () => 'preview',
    setMode: () => {},
    now: () => NOW,
    sleep: async () => {},
  });
  const done = c.conversation('Fini', 2);
  await service.pass();
  expect(attempts).toBe(2);
  expect(service.proposals().map((item) => item.conversationId)).toEqual([done.id]);
  c.db.close();
});

test('le prompt demande de ne pas ranger au moindre doute et le JSON est filtré', () => {
  const prompt = triagePrompt([{
    conversationId: 'c1', projectName: 'pupitre', title: 'Config Vite', summary: '', ticket: 'TECH-1, statut code review',
    origin: null, messageCount: 2, idleDays: 3, lastQuestion: 'Pourquoi ?', lastAnswer: 'Parce que.',
  }]);
  expect(prompt).toContain('Au moindre doute, ne range pas.');
  expect(prompt).toContain('Ticket : TECH-1, statut code review');
  expect(prompt).not.toContain('Clément');
  expect(prompt).toContain("Dernier message de l'utilisateur :");
  expect(triagePrompt([], 'Camille')).toContain('lisible par Camille');
  expect(parseTriageJudgements({ verdicts: [{ conversationId: 'c1', verdict: 'done', reason: 'ok' }, { verdict: 'done' }] }))
    .toEqual([{ conversationId: 'c1', verdict: 'done', reason: 'ok' }]);
});
