import { expect, it } from 'vitest';
import { repositoryFromRemote, assertUniqueBinding, probeRepository } from '../server/paseo/github-config';
import { GithubSettingsSchema } from '../shared/github';
it('recognizes GitHub HTTPS/SSH remotes and rejects other hosts and path tricks', () => {
  for (const remote of ['https://github.com/Acme/Web.git', 'git@github.com:Acme/Web.git', 'ssh://git@github.com/Acme/Web.git']) expect(repositoryFromRemote(remote)).toBe('Acme/Web');
  for (const remote of ['https://github.com.evil.test/acme/web', 'https://gitlab.com/acme/web', 'https://github.com/acme/web/extra', 'file:///tmp/repo']) expect(repositoryFromRemote(remote)).toBeNull();
});
it('prevents duplicate enabled repository bindings across collections case-insensitively', () => {
  const config = GithubSettingsSchema.parse({ enabled: true, repository: 'ACME/Web' });
  const state: any = { sets: [{ id: 'one', members: [{ workspaceId: 'web', github: config }] }] };
  expect(() => assertUniqueBinding(state, 'two', 'other', config)).toThrow();
  expect(() => assertUniqueBinding(state, 'one', 'web', config)).not.toThrow();
  expect(() => assertUniqueBinding(state, 'two', 'other', { ...config, enabled: false })).not.toThrow();
});
it('requires a matching local remote, push access and a concrete CLI identity', async () => {
  const github = GithubSettingsSchema.parse({ enabled: true, repository: 'acme/web', allowed: ['alice'] });
  const commands: any = { gh: async (args: string[]) => args[1] === 'user' ? { login: 'bot', id: 7 } : { full_name: 'acme/web', permissions: { push: true } } };
  expect(await probeRepository('/workspace', github, { remote: async () => 'https://github.com/acme/web.git', commands })).toMatchObject({ login: 'bot', noreply: '7+bot@users.noreply.github.com' });
  await expect(probeRepository('/workspace', github, { remote: async () => 'git@github.com:acme/other.git', commands })).rejects.toThrow('origin');
  await expect(probeRepository('/workspace', github, { remote: async () => 'git@github.com:acme/web.git', commands: { gh: async (args: string[]) => args[1] === 'user' ? { login: 'bot', id: 7 } : { full_name: 'acme/web', permissions: { push: false } } } as any })).rejects.toThrow();
});
