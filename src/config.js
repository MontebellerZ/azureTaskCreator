import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const DEFAULT_API_VERSION = '7.1';
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_RETRY_COUNT = 2;

function parseBoolean(value, fallbackValue) {
  if (value == null || value === '') {
    return fallbackValue;
  }

  const normalized = String(value).trim().toLowerCase();

  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) {
    return true;
  }

  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) {
    return false;
  }

  throw new Error(`Invalid boolean value: ${value}`);
}

function parseInteger(value, fallbackValue, keyName) {
  if (value == null || value === '') {
    return fallbackValue;
  }

  const parsed = Number.parseInt(String(value).trim(), 10);

  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${keyName} must be a non-negative integer.`);
  }

  return parsed;
}

function parseJsonObject(value, keyName) {
  if (value == null || value === '') {
    return {};
  }

  const rawValue = String(value).trim();
  const parseCandidates = [rawValue];

  if (/^(['"]).*\1$/.test(rawValue)) {
    parseCandidates.push(rawValue.slice(1, -1));
  }

  if (rawValue.includes('\"')) {
    parseCandidates.push(rawValue.replace(/\\"/g, '"'));

    if (/^(['"]).*\1$/.test(rawValue)) {
      parseCandidates.push(rawValue.slice(1, -1).replace(/\\"/g, '"'));
    }
  }

  for (const candidate of parseCandidates) {
    let parsed = candidate;

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        parsed = JSON.parse(parsed);

        if (typeof parsed !== 'string') {
          break;
        }
      }

      if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // Try the next normalization candidate.
    }
  }

  throw new Error(`${keyName} must be a valid JSON object string.`);
}

function requireNonEmpty(value, keyName) {
  const normalized = String(value ?? '').trim();

  if (!normalized) {
    throw new Error(`Missing required environment variable: ${keyName}`);
  }

  return normalized;
}

function validatePat(value) {
  const pat = requireNonEmpty(value, 'AZDO_PAT');

  if (/^(your_|your-|change-|paste-|<)/i.test(pat)) {
    throw new Error('AZDO_PAT still looks like a placeholder. Replace it with your real PAT in .env.');
  }

  return pat;
}

function parseEnvironmentTagMap() {
  const keyName = process.env.AZDO_ENVIROMENT_TAG_MAP != null
    ? 'AZDO_ENVIROMENT_TAG_MAP'
    : 'AZDO_ENVIRONMENT_TAG_MAP';
  const rawMap = process.env.AZDO_ENVIROMENT_TAG_MAP ?? process.env.AZDO_ENVIRONMENT_TAG_MAP;
  const parsedMap = parseJsonObject(rawMap, keyName);

  return Object.freeze(
    Object.fromEntries(
      Object.entries(parsedMap).map(([environment, tag]) => {
        const normalizedEnvironment = String(environment ?? '').trim();

        if (!normalizedEnvironment) {
          throw new Error(`${keyName} contains an empty environment name.`);
        }

        if (typeof tag !== 'string' || !tag.trim()) {
          throw new Error(`${keyName} must map environment "${normalizedEnvironment}" to a non-empty string tag.`);
        }

        return [normalizedEnvironment, tag.trim()];
      })
    )
  );
}

export function parseCliArgs(argv) {
  const args = {
    help: false,
    dryRunOverride: undefined,
    storyTitle: undefined,
    filePath: undefined
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    switch (token) {
      case '--help':
      case '-h':
        args.help = true;
        break;
      case '--dry-run':
        args.dryRunOverride = true;
        break;
      case '--apply':
        args.dryRunOverride = false;
        break;
      case '--story':
        if (!argv[index + 1]) {
          throw new Error('Missing value for --story.');
        }

        args.storyTitle = argv[index + 1].trim();
        index += 1;
        break;
      case '--file':
        if (!argv[index + 1]) {
          throw new Error('Missing value for --file.');
        }

        args.filePath = argv[index + 1].trim();
        index += 1;
        break;
      default:
        throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

export function buildUsage() {
  return [
    'Usage: node src/index.js [--dry-run|--apply] [--story "titulo"] [--file "./tarefas.json"]',
    '',
    'Options:',
    '  --dry-run   Query Azure DevOps but do not create tasks.',
    '  --apply     Create tasks for work items that are not duplicates.',
    '  --story     Process only one story title from tarefas.json.',
    '  --file      Override the input file path. Default: ./tarefas.json',
    '  --help      Show this help message.'
  ].join('\n');
}

export function loadConfig(cliArgs = {}) {
  const orgUrl = requireNonEmpty(process.env.AZDO_ORG_URL, 'AZDO_ORG_URL').replace(/\/+$/, '');
  const tasksFile = path.resolve(cliArgs.filePath ?? process.env.TASKS_FILE ?? './tarefas.json');

  if (!fs.existsSync(tasksFile)) {
    throw new Error(`Input file not found: ${tasksFile}`);
  }

  return {
    orgUrl,
    project: requireNonEmpty(process.env.AZDO_PROJECT, 'AZDO_PROJECT'),
    pat: validatePat(process.env.AZDO_PAT),
    parentWorkItemType: requireNonEmpty(process.env.AZDO_PARENT_WI_TYPE ?? 'Product Backlog Item', 'AZDO_PARENT_WI_TYPE'),
    childWorkItemType: requireNonEmpty(process.env.AZDO_CHILD_WI_TYPE ?? 'Task', 'AZDO_CHILD_WI_TYPE'),
    dryRun: typeof cliArgs.dryRunOverride === 'boolean'
      ? cliArgs.dryRunOverride
      : parseBoolean(process.env.AZDO_DRY_RUN, true),
    environmentTagMap: parseEnvironmentTagMap(),
    apiVersion: String(process.env.AZDO_API_VERSION ?? DEFAULT_API_VERSION).trim() || DEFAULT_API_VERSION,
    timeoutMs: parseInteger(process.env.AZDO_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 'AZDO_TIMEOUT_MS'),
    retryCount: parseInteger(process.env.AZDO_RETRY_COUNT, DEFAULT_RETRY_COUNT, 'AZDO_RETRY_COUNT'),
    tasksFile,
    storyTitleFilter: cliArgs.storyTitle?.trim() || undefined
  };
}