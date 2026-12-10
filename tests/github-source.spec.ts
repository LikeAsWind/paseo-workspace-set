import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepositorySource, sourceId } from '../server/paseo/github-source';
import { Store } from '../server/superagent/app/store.ts';
import { Commands } from '../server/superagent/infra/commands.ts';
import { commentTrigger } from '../server/superagent/sources/github-trigger.ts';
import { KV } from '../server/superagent/kv.ts';

const clean: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const close of clean.splice(0).reverse()) await close(); vi.restoreAllMocks(); vi.useRealTimers(); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'paseo-github-')); clean.push(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'db.sqlite')); clean.push(() => store.close());
  const triggers: any[] = [], health: any[] = [];
  const host: any = { store, receive: (trigger: any) => { triggers.push(trigger); return 'stored'; },
    engine: { bindThread: vi.fn(), threadClosed: vi.fn() }, notify: vi.fn(), paused: () => false,
    active: () => true, report: (_id: string, status: any) => health.push(status) };
  const member = (workspaceId: string, repository: string) => ({ workspaceId, cwd: dir, github: { enabled: true, repository,
    cli: 'gh', login: 'agent-bot', noreply: '1+agent-bot@users.noreply.github.com', allowed: ['alice'], pollSeconds: 60 } }) as any;
  const source = (ws: string, repo: string) => {
    const m = member(ws, repo), commands = new Commands(() => ({ stateDir: dir, repository: repo, github: { cli: 'gh', login: 'agent-bot', noreply: '' } }), {}, new AbortController().signal);
    const source = new RepositorySource(host, m, commands); clean.push(() => source.close());
    return { source, commands, member: m };
  };
  return { store, triggers, health, source, member };
}
const comment = { id: 7, body: '@agent-bot fix this', user: { login: 'alice', type: 'User' }, created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z' };
it('isolates same issue/comment numbers, channel routes and persistent cursors across repositories', async () => {
  const { source, triggers, store } = fixture();
  const a = source('web', 'acme/web'), b = source('api', 'acme/api');
  const event = commentTrigger(comment, { number: 12, isPr: false }, 'conversation', 'agent-bot');
  await a.source.context.receive(event); await b.source.context.receive(event);
  expect(triggers[0].id).not.toBe(triggers[1].id);
  expect(triggers[0].threads[0].source).not.toBe(triggers[1].threads[0].source);
  expect(triggers[0].meta.workspaceId).toBe('web');
  expect(triggers[1].channel.source).toBe(sourceId(b.member));
  a.source.context.state.set(KV.github.since, 'one'); b.source.context.state.set(KV.github.since, 'two');
  expect(a.source.context.state.get(KV.github.since)).toBe('one');
  const restored = new RepositorySource((a.source as any).host, a.member, a.commands);
  clean.push(() => restored.close());
  expect(restored.context.state.get(KV.github.since)).toBe('one');
  expect(store.keys('paseo:github:').length).toBe(2);
});
it('executes the official poll round and honors GitHub polling interval', async () => {
  const { source } = fixture(), { source: github, commands } = source('web', 'acme/web');
  vi.spyOn(Commands.prototype, 'run').mockResolvedValue('HTTP/2 200 OK\r\nx-poll-interval: 120\r\n\r\n[]');
  expect(await github.pollOnce()).toBe(120);
  expect(github.context.state.get(KV.github.since)).toBeTruthy();
});
it('does not ingest events when the repository was disabled or reconfigured', async () => {
  const { source, triggers } = fixture(), { source: github } = source('web', 'acme/web');
  await github.close();
  expect(() => github.context.receive(commentTrigger(comment, { number: 12, isPr: false }, 'conversation', 'agent-bot'))).toThrow();
  expect(triggers).toHaveLength(0);
});

it('retries a temporary identity failure on the next official polling interval', async () => {
  vi.useFakeTimers();
  const { source } = fixture(), { source: github } = source('web', 'acme/web');
  let attempts = 0;
  vi.spyOn(Commands.prototype, 'run').mockImplementation(async (_program, args) => {
    if (args[1] === 'user') { if (++attempts === 1) throw new Error('fetch failed'); return JSON.stringify({ login: 'agent-bot' }); }
    return 'HTTP/2 200 OK\r\nx-poll-interval: 60\r\n\r\n[]';
  });
  github.start();
  await vi.advanceTimersByTimeAsync(1);
  expect(attempts).toBe(1);
  await vi.advanceTimersByTimeAsync(60000);
  expect(attempts).toBe(2);
});
