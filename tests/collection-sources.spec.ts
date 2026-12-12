import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CollectionSources } from '../server/paseo/collection-sources';
import { RepositorySource, sourceId } from '../server/paseo/github-source';
import { Store } from '../server/superagent/app/store.ts';
import { commentTrigger } from '../server/superagent/sources/github-trigger.ts';
import { KV } from '../server/superagent/kv.ts';

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks(); });
function fixture() {
  vi.spyOn(RepositorySource.prototype, 'start').mockImplementation(() => {});
  const directory = mkdtempSync(join(tmpdir(), 'collection-intake-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const member = { workspaceId: 'web', cwd: directory, wireEnabled: true, manuallyStopped: false,
    github: { enabled: true, repository: 'acme/web', cli: 'gh', login: 'bot', allowed: ['alice'], pollSeconds: 60 } };
  const set: any = { id: 'set', members: [member], orchestratorAgentId: 'a', listenerSessionId: 'a', sessions: ['a', 'b'].map(id => ({ id, name: id, createdAt: '', mode: 'collection', workspaceIds: ['web'], projects: {} })) };
  const runtimes = ['a', 'b'].map(sessionId => {
    const store = new Store(join(directory, sessionId + '.sqlite')); cleanup.push(() => store.close());
    return { sessionId, projectId: undefined, store, allowedWorkspace: vi.fn(() => true), paused: () => false, health: { claim: () => ({ set: vi.fn() }) },
      passes: { receive: vi.fn((trigger: any) => { store.triggers.save(trigger); return 'stored'; }) },
      engine: { bindThread: vi.fn(), threadClosed: vi.fn() }, notify: vi.fn() };
  });
  const options: any = { set, directory, runtimes: () => runtimes, resolve: async (id: string, project?: string) => runtimes.find(runtime => runtime.sessionId === id && runtime.projectId === project)! };
  const intake = new CollectionSources(options); cleanup.push(() => intake.close());
  const event = (number: number) => commentTrigger({ id: number, body: '@bot fix', user: { login: 'alice', type: 'User' }, created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z' }, { number, isPr: false }, 'conversation', 'bot');
  intake.reconcile(set);
  return { intake, runtimes, set, options, event, source: () => intake.github.get(sourceId(member))! };
}
it('filters new threads for disconnected projects but preserves existing conversations', async () => {
  const f = fixture();
  await f.source().context.receive(f.event(1));
  f.runtimes[0].allowedWorkspace.mockReturnValue(false);
  await f.source().context.receive(f.event(2));
  expect(f.runtimes[0].passes.receive).toHaveBeenCalledTimes(1);
  await f.source().context.receive(f.event(1));
  expect(f.runtimes[0].passes.receive).toHaveBeenCalledTimes(2);
});
it('keeps existing thread ownership across listener switches and restart', async () => {
  const f = fixture();
  await f.source().context.receive(f.event(1));
  f.set.listenerSessionId = 'b'; f.intake.reconcile(f.set);
  await f.source().context.receive(f.event(1)); await f.source().context.receive(f.event(2));
  expect(f.runtimes[0].passes.receive).toHaveBeenCalledTimes(2);
  expect(f.runtimes[1].passes.receive).toHaveBeenCalledTimes(1);
  const id = f.source().id;
  await f.intake.close();
  const restored = new CollectionSources(f.options); cleanup.push(() => restored.close()); restored.reconcile(f.set);
  await restored.github.get(id)!.context.receive(f.event(1));
  expect(f.runtimes[0].passes.receive).toHaveBeenCalledTimes(3);
});
it('disables new intake explicitly while continuing owned threads without rerouting a paused owner', async () => {
  const f = fixture(); await f.source().context.receive(f.event(1));
  f.set.listenerSessionId = null; f.intake.reconcile(f.set);
  expect(await f.source().context.receive(f.event(2))).toBe('filtered');
  f.runtimes[0].paused = () => true;
  await f.source().context.receive(f.event(1));
  expect(f.runtimes[0].passes.receive).toHaveBeenCalledTimes(2);
  expect(f.runtimes[1].passes.receive).not.toHaveBeenCalled();
});
it('copies legacy source cursors once without deleting the original', () => {
  const f = fixture(), prefix = 'paseo:github:' + f.source().id + ':';
  f.runtimes[0].store.set(prefix + KV.github.since, 'legacy');
  f.intake.reconcile(f.set);
  expect(f.source().context.state.get(KV.github.since)).toBe('legacy');
  f.source().context.state.set(KV.github.since, 'new');
  f.intake.reconcile(f.set);
  expect(f.source().context.state.get(KV.github.since)).toBe('new');
  expect(f.runtimes[0].store.get(prefix + KV.github.since)).toBe('legacy');
});
it('rejects a second session claiming an owned external thread', async () => {
  const f = fixture(); await f.source().context.receive(f.event(1));
  expect(() => f.intake.claimThread(f.runtimes[1] as any, { ...f.event(1).threads[0], source: f.source().id })).toThrow(/owner|belongs/i);
});

it('preserves a legacy thread owner before its first intake poll', () => {
  const f = fixture(), ref = { ...f.event(3).threads[0], source: f.source().id };
  const name = ref.source + ":" + ref.id;
  f.runtimes[0].store.threads.save({ key: name, ref, subscriptions: [], meta: {} } as any);
  expect(() => f.intake.claimThread(f.runtimes[1] as any, ref)).toThrow(/owner|belongs/i);
  expect(() => f.intake.claimThread(f.runtimes[0] as any, ref)).not.toThrow();
});
