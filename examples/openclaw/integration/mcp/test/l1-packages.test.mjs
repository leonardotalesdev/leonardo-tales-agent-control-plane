// Build ACP at the repository root (npm ci && npm run build). In integration/mcp,
// run npm ci, then L1_GATEWAY_TARBALL=/path/to/action-gateway-0.3.0-rc.1.tgz npm run test:l1-packages.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openHost as openReleasedHost } from '@leonardo-tales/agent-control-plane';

const command = promisify(execFile);
const adapter = fileURLToPath(new URL('../', import.meta.url));
const repo = resolve(adapter, '../../../..');
const modules = join(adapter, 'node_modules');
const scope = '@leonardo-tales';
const released = join(modules, scope);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const sha256 = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const publishedHost = join(released, 'agent-control-plane');
const publishedGateway = join(released, 'action-gateway');
const entryDigests = {
  publishedHost: 'd82d89a4089a4fb6e9859c106ce1459c32531de955578348f6f549f6eb53ae7b',
  publishedGateway: '8518d0f01c51bd641af547ce5d96b45657f5b612e8fa5fe5c4d470b859e03aef',
  candidateGateway: '713eca9faa11f6a509ebe5546d167c087cc42217e921207afa55a80df58bf76c',
  policy: '712339d422e2257ace24a972131b42884660a65b981ac8a9344076b13960135d',
};
// Exact public npm release, not the movable next/latest tags.
const candidateVersion = '0.3.0-rc.1';
const candidateIntegrity = 'zwggwUfb+j16ENtWIb9fAhO4pk02qvn6dZAPdgljEE6UPboKLI1DIc42uUog89ANY8JOhDEpgCNzM4tFRR8QIQ==';

async function consumer(directory, hostSource, nestedGateway, outerGateway) {
  await mkdir(directory);
  for (const file of ['operator.mjs', 'task.mjs', 'reviews.mjs', 'server.mjs']) {
    await cp(join(adapter, file), join(directory, file));
  }
  const deps = join(directory, 'node_modules');
  const host = join(deps, scope, 'agent-control-plane');
  const nested = join(host, 'node_modules', scope);
  await mkdir(nested, { recursive: true });
  // A physical host copy makes Node resolve the Gateway relative to this consumer.
  await cp(join(hostSource, 'package.json'), join(host, 'package.json'));
  await cp(join(hostSource, 'dist'), join(host, 'dist'), { recursive: true });
  await symlink(nestedGateway, join(nested, 'action-gateway'));
  await symlink(outerGateway, join(deps, scope, 'action-gateway'));
  await symlink(join(released, 'policy-engine'), join(deps, scope, 'policy-engine'));
  for (const name of ['@modelcontextprotocol', 'zod']) {
    await symlink(join(modules, name), join(deps, name));
  }
  return { directory, hostSource, nestedGateway, outerGateway };
}

function operator({ directory }, args, coverage) {
  return command(process.execPath, [join(directory, 'operator.mjs'), ...args], {
    cwd: directory, env: { ...process.env, ...(coverage && { NODE_V8_COVERAGE: coverage }) },
  });
}

async function callTool({ directory }, config, coverage, args = { rowIds: [7] }) {
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [join(directory, 'server.mjs'), config, 'openclaw-lab'], cwd: directory,
    env: { NODE_V8_COVERAGE: coverage }, stderr: 'pipe' });
  let stderr = '';
  transport.stderr.on('data', chunk => { stderr += chunk; });
  const client = new Client({ name: 'l1-package-test', version: '1' });
  let reply;
  try {
    await client.connect(transport);
    reply = await client.callTool({ name: 'synthetic_rows', arguments: args });
  } finally {
    await client.close();
  }
  return { reply, stderr };
}

async function snapshot(task) {
  const entries = new Map();
  for (const name of ['.', ...(await readdir(task, { recursive: true })).sort()]) {
    const path = join(task, name);
    const info = await stat(path, { bigint: true });
    entries.set(name, [info.mode, info.ino, info.ctimeNs, info.isFile() ? await readFile(path, 'utf8') : null]);
  }
  return entries;
}

async function checkChild(t, phase, coverage, { directory, hostSource, nestedGateway, outerGateway }, expected = {}) {
  const files = (await readdir(coverage)).filter(name => name.endsWith('.json'));
  assert.equal(files.length, 1, 'expected coverage from the actual adapter child');
  const { result } = await json(join(coverage, files[0]));
  const urls = new Set(result.map(script => script.url));
  const host = join(directory, 'node_modules', scope, 'agent-control-plane/dist/host.js');
  const loaded = {};
  for (const [name, entry, expected] of [
    ['acp', host, hostSource === publishedHost ? entryDigests.publishedHost : await sha256(join(hostSource, 'dist/host.js'))],
    ['gateway', join(nestedGateway, 'dist/index.js'),
      nestedGateway === publishedGateway ? entryDigests.publishedGateway : entryDigests.candidateGateway],
    ['policy', join(released, 'policy-engine/dist/index.js'), entryDigests.policy],
  ]) {
    const path = await realpath(entry);
    assert.ok(urls.has(pathToFileURL(path).href), 'child did not load ' + path);
    loaded[name] = { path, sha256: await sha256(path) };
    assert.equal(loaded[name].sha256, expected, 'unexpected bytes at ' + path);
  }
  const implementations = result.filter(script => script.url.endsWith('/dist/internal/action-gateway.js'));
  assert.deepEqual(implementations.map(script => fileURLToPath(script.url)),
    [await realpath(join(nestedGateway, 'dist/internal/action-gateway.js'))]);
  if (outerGateway !== nestedGateway) {
    const decoy = pathToFileURL(await realpath(outerGateway) + '/').href;
    assert.ok(!result.some(script => script.url.startsWith(decoy)), 'child imported the outer Gateway');
  }
  const catalogs = result.filter(script => script.url.endsWith('/agent-control-plane/dist/catalog.js'));
  assert.equal(catalogs.length, 1);
  const handlers = catalogs[0].functions.filter(fn => fn.functionName === 'perform');
  assert.ok(handlers.length, 'missing fixture handler coverage');
  const calls = functions => functions.reduce((sum, fn) => sum + fn.ranges[0].count, 0);
  const hostScript = result.find(script => script.url === pathToFileURL(host).href);
  // If the host never opens, V8 can omit the nested tool.execute function entirely.
  const counts = { toolExecute: calls(hostScript.functions.filter(fn => fn.functionName === 'execute')),
    fixturePerform: calls(handlers) };
  const handlerCalls = expected.handlerCalls ?? 0;
  assert.deepEqual(counts, { toolExecute: handlerCalls, fixturePerform: handlerCalls });
  if (expected.protectedCalls !== undefined) {
    const url = pathToFileURL(await realpath(join(nestedGateway, 'dist/internal/execution-gateway.js'))).href;
    const script = result.find(entry => entry.url === url);
    assert.ok(script, 'missing execution Gateway coverage');
    assert.equal(calls(script.functions.filter(fn => fn.functionName === 'createProtectedExecutionGateway')),
      expected.protectedCalls);
  }
  t.diagnostic(JSON.stringify({ phase, loaded, handlerCalls: counts }));
}

async function seedR1(taskRoot, config) {
  const { task, agents, approverId } = await json(config);
  // Create a real closed R1 through the legacy API without changing the strict adapter config.
  const directory = join(taskRoot, 'state');
  const host = await openReleasedHost({ directory, task, agents, approverId, review: async () => 'PENDING' });
  try {
    const client = host.clients.get('openclaw-lab');
    const { operationHandle } = await client.createOperation('openclaw-mcp-run', { rowIds: [9] });
    assert.equal((await client.submit(operationHandle)).decision, 'APPROVAL_REQUIRED');
  } finally { await host.close(); }
  const records = await readdir(join(directory, 'gateway', 'state'), { recursive: true });
  const allowances = records.filter(path => path.includes('/action-allowance/') && path.endsWith('.json'));
  const envelopes = await Promise.all(allowances.map(path => json(join(directory, 'gateway', 'state', path))));
  const manifests = envelopes.filter(({ record }) => record.id === 'task-allowance');
  assert.equal(manifests.length, 1);
  assert.equal(manifests[0].record.revision, 1);
  assert.deepEqual((await readdir(directory)).filter(name => name.startsWith('effect-')), []);
}

async function setupCandidate(t) {
  assert.ok(process.env.L1_GATEWAY_TARBALL, `set L1_GATEWAY_TARBALL to the official npm Gateway ${candidateVersion} archive`);
  const archive = resolve(process.env.L1_GATEWAY_TARBALL);
  assert.equal(createHash('sha512').update(await readFile(archive)).digest('base64'), candidateIntegrity, 'Gateway npm archive SHA-512 mismatch');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'acp-l1-packages-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const candidate = join(root, 'gateway-candidate');
  await mkdir(candidate);
  await command('tar', ['-xzf', archive, '--strip-components=1', '-C', candidate]);
  const { name, version } = await json(join(candidate, 'package.json'));
  assert.deepEqual([name, version], ['@leonardo-tales/action-gateway', candidateVersion]);
  return { root, candidate };
}

test('strict L1 across installed ACP and Gateway packages', async t => {
  const { root, candidate } = await setupCandidate(t);
  const baseline = await consumer(join(root, 'published'), publishedHost, publishedGateway, publishedGateway);

  await t.test('default operator init and MCP proposal with published packages', async t => {
    const task = join(root, 'default-task');
    const openCoverage = join(root, 'init-coverage');
    await operator(baseline, ['init', task], openCoverage);
    await checkChild(t, 'operator-init', openCoverage, baseline);
    const config = join(task, 'adapter.json');
    assert.equal(Object.hasOwn(await json(config), 'requireL1'), false);
    const coverage = join(root, 'default-coverage');
    const { reply } = await callTool(baseline, config, coverage);
    assert.ok(!reply.isError);
    const receipt = reply.structuredContent.result;
    assert.deepEqual([receipt.decision, receipt.evidenceId, receipt.requested, receipt.settled,
      receipt.held, receipt.remaining], ['APPROVAL_REQUIRED', null, 1, 0, 0, 10]);
    await checkChild(t, 'mcp-proposal', coverage, baseline);
  });

  for (const [name, host, actual, outer, supported] of [
    ['published pair', publishedHost, publishedGateway, publishedGateway, false],
    ['published ACP with candidate Gateway', publishedHost, candidate, candidate, false],
    ['current ACP with nested published Gateway', repo, publishedGateway, candidate, false],
    ['current ACP with nested candidate Gateway', repo, candidate, publishedGateway, true],
  ]) {
    await t.test(name, async t => {
      const fixture = await mkdtemp(join(root, 'variant-'));
      const directory = await consumer(join(fixture, 'adapter'), host, actual, outer);
      const task = join(fixture, 'task');
      const config = join(task, 'adapter.json');
      await operator(directory, ['prepare-l1', task]);
      assert.equal((await json(config)).requireL1, true);
      assert.deepEqual(await readdir(join(task, 'state')), []);
      if (supported) await seedR1(task, config);

      const reason = supported ? 'l1-activation-required' : 'l1-package-support-required';
      const initial = await snapshot(task);
      const openCoverage = join(fixture, 'open-coverage');
      await assert.rejects(operator(directory, ['open', config], openCoverage),
        error => error.code === 1 && error.stderr.trim() === reason);
      assert.deepEqual(await snapshot(task), initial);
      await checkChild(t, 'operator-open', openCoverage, directory);

      if (!supported) await seedR1(task, config);
      const before = await snapshot(task);
      const mcpCoverage = join(fixture, 'mcp-coverage');
      const { reply, stderr } = await callTool(directory, config, mcpCoverage);
      assert.equal(reply.isError, true);
      assert.deepEqual(reply.structuredContent, { error: reason });
      assert.ok(stderr.split('\n').includes('ACP request did not complete: ' + reason), stderr);
      assert.deepEqual(await snapshot(task), before);
      await checkChild(t, 'mcp-reopen', mcpCoverage, directory);
    });
  }
});

test('C: protected R3 approval and replay through the installed MCP adapter', async t => {
  const { root, candidate } = await setupCandidate(t);
  const adapter = await consumer(join(root, 'adapter'), repo, candidate, publishedGateway);
  const taskRoot = join(root, 'private-synthetic-task');
  const config = join(taskRoot, 'adapter.json');
  await operator(adapter, ['prepare-l1', taskRoot]);
  const { task, approverId, requireL1 } = await json(config);
  assert.equal(requireL1, true);
  assert.deepEqual([task.actionId, task.actionRevision, task.cap], ['fixture.rows', 1, 10]);

  const state = join(taskRoot, 'state');
  const directory = join(state, 'gateway');
  assert.deepEqual(await readdir(state), []);
  await mkdir(directory, { mode: 0o700 });
  const { provisionTaskStoreL1 } = await import(pathToFileURL(join(candidate, 'dist/index.js')).href);
  let sessions = 0;
  // This private temporary Task has no other launcher, worker or service.
  // No operator or MCP subprocess is started until maintenance has ended.
  const generation = await provisionTaskStoreL1({
    directory,
    configuration: {
      task: { id: task.id, cap: task.cap, unit: 'rows', expiresAt: task.expiresAt },
      action: task.actionId, revision: task.actionRevision, approverId, timeoutMs: 10_000,
    },
    async runInMaintenance(target, work) {
      assert.equal(++sessions, 1);
      assert.deepEqual(target, { directory, taskId: task.id });
      assert.deepEqual(await readdir(directory), []);
      await work();
    },
  });
  assert.equal(sessions, 1);
  const manifests = (await readdir(directory, { recursive: true }))
    .filter(path => path.endsWith('.json'));
  assert.equal(manifests.length, 1);
  const { record: manifest } = await json(join(directory, manifests[0]));
  assert.deepEqual([manifest.id, manifest.revision], ['task-allowance', 3]);
  assert.match(generation, /^[0-9a-f]{64}$/);
  assert.equal(manifest.payload.sourceManifest.record.payload.storeGeneration, generation);

  const openCoverage = join(root, 'open-coverage');
  assert.equal(JSON.parse((await operator(adapter, ['open', config], openCoverage)).stdout), config);
  await checkChild(t, 'operator-open-r3', openCoverage, adapter);
  async function effects() {
    return [...await snapshot(state)].filter(([name]) => name.startsWith('effect-'));
  }
  assert.deepEqual(await effects(), []);

  async function phase(name, args, expected) {
    const coverage = join(root, name + '-coverage');
    const { reply, stderr } = await callTool(adapter, config, coverage, args);
    assert.ok(!reply.isError, stderr + JSON.stringify(reply.structuredContent));
    await checkChild(t, name, coverage, adapter, expected);
    return reply.structuredContent;
  }
  const summary = receipt => [receipt.decision, receipt.requested, receipt.settled, receipt.held, receipt.remaining];
  const staged = await phase('proposal', { rowIds: [1, 2] }, { protectedCalls: 1 });
  const { operationHandle } = staged;
  assert.ok(operationHandle);
  assert.deepEqual(summary(staged.result), ['APPROVAL_REQUIRED', 2, 0, 0, 10]);
  assert.equal(staged.result.evidenceId, null);
  assert.deepEqual(await effects(), []);

  const records = async () => JSON.parse((await operator(adapter, ['list', config])).stdout);
  const pending = await records();
  assert.equal(pending.length, 1);
  const [{ request, decision, expired }] = pending;
  assert.equal(decision, null);
  assert.equal(expired, false);
  assert.equal(request.operationKey, operationHandle);
  assert.match(request.requestDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(request.input.items, [1, 2]);
  // Only the synthetic test operator has access to this CLI. This is not
  // evidence of a live human decision.
  const approved = JSON.parse((await operator(adapter,
    ['approve', config, request.requestId, request.requestDigest])).stdout);
  assert.deepEqual([approved.decision, approved.requestId, approved.requestDigest],
    ['APPROVED', request.requestId, request.requestDigest]);
  assert.deepEqual(await effects(), []);

  const resumed = await phase('resume', { operationHandle }, { handlerCalls: 1, protectedCalls: 1 });
  assert.equal(resumed.operationHandle, operationHandle);
  assert.deepEqual(summary(resumed.result), ['EXECUTED', 2, 2, 0, 8]);
  assert.equal(resumed.result.reason, 'confirmed-success');
  assert.equal(resumed.result.replayed, false);
  const written = await effects();
  assert.equal(written.length, 1);
  const [[name, metadata]] = written;
  const effect = JSON.parse(metadata[3]);
  assert.equal(name, resumed.result.evidenceId + '.json');
  assert.equal(effect.evidenceId, resumed.result.evidenceId);
  assert.equal(effect.attribution.taskId, task.id);
  assert.equal(effect.attribution.operationKey, operationHandle);
  assert.deepEqual(effect.effect.rowIds, [1, 2]);

  const accessNames = async () => (await readdir(state)).filter(name => name.startsWith('access-'));
  const beforeReplay = await accessNames();
  const replay = await phase('replay', { operationHandle }, { protectedCalls: 0 });
  assert.equal(replay.operationHandle, operationHandle);
  assert.deepEqual(summary(replay.result), summary(resumed.result));
  assert.equal(replay.result.replayed, true);
  assert.equal(replay.result.evidenceId, resumed.result.evidenceId);
  assert.deepEqual(await effects(), written);
  const added = (await accessNames()).filter(name => !beforeReplay.includes(name));
  assert.equal(added.length, 1);
  const access = await json(join(state, added[0]));
  assert.deepEqual([access.kind, access.operationHandle, access.taskId], ['replay', operationHandle, task.id]);
  assert.deepEqual(await records(), [{ request, decision: approved, expired: false }]);
});
