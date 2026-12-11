import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PaseoRuntime } from '../server/paseo/runtime';
import { Commands } from '../server/superagent/infra/commands.ts';
import { commentTrigger } from '../server/superagent/sources/github-trigger.ts';
import { createWorkerTools, createOrchestratorTools } from '../server/router-tools';
import { observePull } from '../server/superagent/sources/github-pull.ts';
import { sourceId } from '../server/paseo/github-source';
import { GithubSettingsSchema } from '../shared/github';

let runtime: PaseoRuntime | undefined, directory: string;
afterEach(async () => { await runtime?.close(); runtime = undefined; if (directory) rmSync(directory, { recursive: true, force: true }); vi.restoreAllMocks(); });
function setup() {
  directory = mkdtempSync(join(tmpdir(), 'paseo-github-runtime-'));
  const run = vi.spyOn(Commands.prototype, 'run').mockImplementation(async (_program, args) => {
    if (args[1] === 'user') return JSON.stringify({ login: 'agent-bot' });
    if (args.includes('--include')) return 'HTTP/2 200 OK\r\nx-poll-interval: 60\r\n\r\n[]';
    if (args.includes('--paginate')) return '[[]]';
    if (args.includes('POST')) return '{}';
    throw new Error('Unexpected GitHub request: ' + args.join(' '));
  });
  const refs = new Map<string, any>();
  const ref = (id: string) => { if (!refs.has(id)) refs.set(id, { id, send: vi.fn(async () => {}), reload: vi.fn(async () => {}), refresh: async () => ({ agent: { provider: 'codex' } }), backgroundWork: { list: async () => [], stop: async () => {} } }); return refs.get(id); };
  const set: any = { id: 'set', name: 'Test', orchestratorAgentId: 'router', orchestratorWorkspaceId: 'root', backgroundWorkers: true, maxConcurrentWorkers: 2,
    contracts: [], attentions: [], members: ['web', 'api'].map(workspaceId => ({ workspaceId, cwd: directory, role: 'shared', alias: workspaceId,
      intentRule: 'tasks', wireEnabled: true, manuallyStopped: false, status: 'idle', flowDirection: 'idle', lastReport: '', workerAgentId: null,
      github: GithubSettingsSchema.parse({ enabled: true, repository: 'acme/' + workspaceId, cli: 'gh', login: 'agent-bot', allowed: ['alice'] }) })) };
  runtime = new PaseoRuntime({ set, directory, paseo: { agents: { ref, create: async (options: any) => ref(options.agentId) } } as any, prepareWorkspace: async ticket => ticket.execution!.directory });
  const event = (login = 'alice') => commentTrigger({ id: 9, body: '@agent-bot fix it', user: { login, type: 'User' }, updated_at: '2026-12-10T00:00:00Z' }, { number: 12, isPr: false }, 'conversation', 'agent-bot');
  return { runtime, run, set, ref, event };
}
it('refreshes only the selected repository labels and retains the last good cache on a CLI failure', async () => {
  const { runtime, set, run } = setup();
  const id = sourceId(set.members[0]);
  const original = run.getMockImplementation()!;
  let fail = false;
  run.mockImplementation(async (program, args, ...rest) => {
    if (args[1]?.includes('/labels?')) {
      if (fail) throw new Error('GitHub unavailable');
      return JSON.stringify([[{ name: 'bug', color: 'ff0000', description: null }], [{ name: 'help', color: '00ff00' }]]);
    }
    return original(program, args, ...rest);
  });
  expect(await runtime.github.refreshLabels(id)).toHaveLength(2);
  expect(run.mock.calls.some(([, args]) => args[1] === 'repos/acme/web/labels?per_page=100')).toBe(true);
  expect(runtime.store.get(`paseo:github-labels:${sourceId(set.members[1])}`)).toBeUndefined();
  fail = true;
  await expect(runtime.github.refreshLabels(id)).rejects.toThrow('GitHub unavailable');
  expect(runtime.store.get<any[]>(`paseo:github-labels:${id}`)).toHaveLength(2);
  run.mockImplementation(async (program, args, ...rest) => args[1]?.includes('/labels?') ? '{"invalid":true}' : original(program, args, ...rest));
  await expect(runtime.github.refreshLabels(id)).rejects.toThrow();
  expect(runtime.store.get<any[]>(`paseo:github-labels:${id}`)).toHaveLength(2);
  await expect(runtime.github.refreshLabels('missing')).rejects.toThrow('未启用');
});
it('routes same-number GitHub requests to distinct workspace tickets and replies in the original repository', async () => {
  const { runtime, set, event, run } = setup();
  for (const member of set.members) await runtime.github.get(sourceId(member))!.context.receive(event());
  await runtime.idle();
  const triggers = runtime.store.read.recentTriggers();
  expect(triggers).toHaveLength(2);
  for (const trigger of triggers) runtime.engine.decide(trigger.id, { kind: 'accept', title: 'Fix', scope: 'Fix', name: 'fix-widget', reason: 'requested', acknowledgement: 'Working on it' });
  await runtime.idle();
  expect(runtime.store.tickets.list()).toHaveLength(2);
  expect(runtime.store.tickets.list().map(ticket => runtime.store.triggers.get(ticket.origin.triggerId)!.meta.workspaceId).sort()).toEqual(['api', 'web']);
  const posts = run.mock.calls.filter(([, args]) => args.includes('POST')).map(([, args]) => args[1]);
  expect(posts.sort()).toEqual(['repos/acme/api/issues/12/comments', 'repos/acme/web/issues/12/comments']);
});
it('rejects requests from accounts outside the repository allowlist', async () => {
  const { runtime, set, event } = setup();
  await runtime.github.get(sourceId(set.members[0]))!.context.receive(event('intruder'));
  await runtime.idle();
  const trigger = runtime.store.read.recentTriggers()[0];
  expect(() => runtime.engine.decide(trigger.id, { kind: 'accept', title: 'Fix', scope: 'Fix', reason: 'requested' })).toThrow();
  expect(runtime.store.tickets.list()).toHaveLength(0);
});
it('drops an old queued reply after its repository binding changes instead of posting to the replacement', async () => {
  const { runtime, set, event, run } = setup();
  await runtime.github.get(sourceId(set.members[0]))!.context.receive(event());
  const trigger = runtime.store.read.recentTriggers()[0];
  const decision = runtime.engine.decide(trigger.id, { kind: 'accept', title: 'Fix', scope: 'Fix', reason: 'requested' });
  await runtime.idle();
  runtime.report(decision.ticketId!, { state: 'ready', summary: 'Fixed' });
  await runtime.idle();
  runtime.pause(true);
  const reply = runtime.engine.reply({ purpose: 'result', ticketId: decision.ticketId, text: 'Fixed' });
  set.members[0].github = { ...set.members[0].github, repository: 'acme/replacement' };
  runtime.update({ ...set }); runtime.pause(false);
  await runtime.idle();
  expect(runtime.store.replyStatus(reply.id)).toBe('dropped');
  expect(run.mock.calls.filter(([, args]) => args.includes('POST'))).toHaveLength(0);
});

it('cancels a pending reply when its source is removed during identity verification', async () => {
  const { runtime, set, run } = setup();
  const member = set.members[0], id = sourceId(member);
  await runtime.idle();
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  run.mockImplementation(async (_program, args) => {
    if (args[1] === 'user') { entered(); await new Promise<void>(resolve => { release = resolve; }); return JSON.stringify({ login: 'agent-bot' }); }
    if (args.includes('--paginate')) return '[[]]';
    if (args.includes('POST')) return '{}';
    return 'HTTP/2 200 OK\r\nx-poll-interval: 60\r\n\r\n[]';
  });
  const sending = runtime.github.send({ id: 'reply', kind: 'reply', text: 'Result', channel: { source: id, thread: id + ':12', address: { number: '12', repository: member.github.repository } } });
  await started;
  runtime.update({ ...set, members: [{ ...member, github: { ...member.github, enabled: false } }, set.members[1]] });
  release();
  expect(await sending).toBe('gone');
  expect(run.mock.calls.filter(([, args]) => args.includes('POST'))).toHaveLength(0);
});

it('uses the current source context for PR reports after changing polling settings and closes the correct ticket on merge', async () => {
  const { runtime, set, event, run } = setup();
  const member = set.members[0];
  await runtime.github.get(sourceId(member))!.context.receive(event());
  const trigger = runtime.store.read.recentTriggers()[0];
  const decision = runtime.engine.decide(trigger.id, { kind: 'accept', title: 'Fix', scope: 'Fix', name: 'fix-widget', reason: 'requested' });
  await runtime.idle();
  const ticket = runtime.store.tickets.get(decision.ticketId!)!, binding = runtime.worker(ticket.id)!;
  const report = createWorkerTools(set.id, runtime, ticket.id, binding.assignmentId).find(tool => tool.name === 'orchestrator_report')!;
  const pull: any = { number: 20, title: 'Fix', state: 'open', html_url: 'https://github.com/acme/web/pull/20', user: { login: 'agent-bot' }, head: { sha: 'abc', ref: 'superagent/' + ticket.execution!.name, repo: { full_name: 'acme/web' } } };
  run.mockImplementation(async (_program, args) => {
    if (args[1] === 'user') return JSON.stringify({ login: 'agent-bot' });
    if (args[1]?.endsWith('/pulls/20')) return JSON.stringify(pull);
    if (args.includes('--include')) return 'HTTP/2 200 OK\r\nx-poll-interval: 60\r\n\r\n[]';
    return '[[]]';
  });
  runtime.update({ ...set, members: [{ ...member, github: { ...member.github, pollSeconds: 120 } }, set.members[1]] });
  await report.execute({ state: 'ready', summary: 'Verified', pr_number: 20 }, { agent: { id: binding.agentId }, signal: new AbortController().signal } as any);
  expect(runtime.store.tickets.get(ticket.id)!.follows?.[0].thread).toBe(sourceId(member) + ':20');
  expect(runtime.store.tickets.get(ticket.id)!.ended).toBeUndefined();
  await observePull(runtime.github.get(sourceId(member))!.context, { ...pull, state: 'closed', merged: true, merged_at: '2026-12-10T00:00:01Z' });
  expect(runtime.store.tickets.get(ticket.id)!.ended?.outcome).toBe('merged');
});

it('refuses coordinator attach across repositories instead of subscribing one worker to another repository', async () => {
  const { runtime, set, event } = setup();
  for (const member of set.members) await runtime.github.get(sourceId(member))!.context.receive(event());
  const triggers = runtime.store.read.recentTriggers();
  const a = triggers.find(trigger => trigger.meta.workspaceId === 'web')!, b = triggers.find(trigger => trigger.meta.workspaceId === 'api')!;
  const decision = runtime.engine.decide(a.id, { kind: 'accept', title: 'Fix', scope: 'Fix', reason: 'requested' });
  const route = createOrchestratorTools(set.id, runtime).find(tool => tool.name === 'orchestrator_route')!;
  const result = await route.execute({ decisions: [{ kind: 'attach', trigger_id: b.id, ticket_id: decision.ticketId }] }, { agent: { id: 'router' }, signal: new AbortController().signal } as any);
  expect((result.structuredContent as any).results[0].refused).toBeTruthy();
  expect(runtime.store.threads.get(b.threads[0].source + ':' + b.threads[0].id)!.subscriptions).not.toContain(decision.ticketId);
});
