import type { Deployment } from '../../../server/superagent/deployment.ts';
export const testDeployment = (overrides: Partial<Deployment> = {}): Deployment => ({ stateDir: '/tmp/test', repository: 'acme/widgets', github: { cli: '/bin/false', login: 'agent-bot', noreply: '7+agent-bot@users.noreply.github.com' }, ...overrides });
