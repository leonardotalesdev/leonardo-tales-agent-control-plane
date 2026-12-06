import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, statfs } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { openHost } from '@leonardo-tales/agent-control-plane';
import { readJson, review, writeOnce } from './reviews.mjs';

const configName = 'adapter.json';
const actionId = 'fixture.rows';
const actionRevision = 1;

function taskPaths(root) {
  return {
    state: join(root, 'state'),
    pending: join(root, 'reviews', 'pending'),
    decisions: join(root, 'reviews', 'decisions'),
  };
}

async function checkPrivateDirectory(directory) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    throw new Error('Task state and review directories must be private and owned by this user');
  }
}

async function createTaskLayout(directory, verification) {
  await mkdir(directory, { mode: 0o700 });
  const root = await realpath(directory);
  const paths = taskPaths(root);
  await mkdir(join(root, 'reviews'), { mode: 0o700 });
  for (const path of Object.values(paths)) await mkdir(path, { mode: 0o700 });
  const config = {
    task: {
      id: 'lt-i2-' + randomBytes(6).toString('hex'),
      purpose: 'Leonardo Tales I2 local synthetic MCP fixture',
      ownerId: 'lab-owner',
      cap: 10,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      actionId, actionRevision,
    },
    agents: [{ id: 'openclaw-lab', runs: ['openclaw-mcp-run'] }],
    approverId: 'lab-operator',
  };
  if (verification) {
    config.agents.push(
      { id: 'verification-peer', runs: ['verification-peer-run'] },
      { id: 'verification-budget', runs: ['verification-budget-run'] },
    );
  }
  return { root, config, paths };
}

async function saveConfig(root, config) {
  await writeOnce(root, configName, config);
  return join(root, configName);
}

function checkL1Option(config) {
  if (Object.hasOwn(config, 'requireL1') && config.requireL1 !== true) {
    throw new Error('requireL1 must be JSON true when present in adapter.json');
  }
}

// Exercise the actual host entry before giving it the Task path. A legacy ACP
// fails resolving the missing parent and cannot acquire a lock or create files.
async function checkL1Support(open) {
  let unexpectedHost;
  try {
    if ((await statfs('/proc')).type !== 0x9fa0) throw new Error('procfs unavailable');
    unexpectedHost = await open('/proc/0/acp-task');
  } catch (cause) {
    if (cause?.code === 'l1-activation-required') return;
    throw new Error('l1-package-support-required', { cause });
  }
  try {
    await unexpectedHost.close();
  } catch (cause) {
    throw new Error('l1-package-support-required', { cause });
  }
  throw new Error('l1-package-support-required');
}

async function openConfiguredHost({ config, paths }, reviewRequest, reopening = false) {
  checkL1Option(config);
  const open = directory => openHost({ ...config, directory, review: reviewRequest });
  if (config.requireL1 === true) await checkL1Support(open);
  if (reopening && (await readdir(paths.state)).length === 0) {
    throw new Error('The operator-initialized ACP state is missing');
  }
  return open(paths.state);
}

export async function openInitialTask(task) {
  const host = await openConfiguredHost(task, async () => 'PENDING');
  await host.close();
}

export async function initializeTask(directory, verification = false) {
  const task = await createTaskLayout(directory, verification);
  await openInitialTask(task);
  return saveConfig(task.root, task.config);
}

export async function prepareL1Task(directory) {
  // The operator needs the Task identity before the first L1-required open.
  const { root, config } = await createTaskLayout(directory, false);
  return saveConfig(root, { ...config, requireL1: true });
}

export async function loadTask(configFile) {
  if (!isAbsolute(configFile) || basename(configFile) !== configName) {
    throw new Error('Use the absolute path to an operator-initialized adapter.json');
  }
  const root = await realpath(dirname(configFile));
  const trustedFile = join(root, configName);
  await checkPrivateDirectory(root);
  const info = await lstat(trustedFile);
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    throw new Error('The adapter config must be a private file owned by this user');
  }
  const config = await readJson(trustedFile);
  if (config?.task?.actionId !== actionId || config.task.actionRevision !== actionRevision) {
    throw new Error('Only the pinned synthetic fixture is supported');
  }
  checkL1Option(config);
  const paths = taskPaths(root);
  await checkPrivateDirectory(join(root, 'reviews'));
  for (const path of Object.values(paths)) await checkPrivateDirectory(path);
  return { config, paths };
}

export async function openTask(task) {
  return openConfiguredHost(task, request => review(task.paths, request), true);
}
