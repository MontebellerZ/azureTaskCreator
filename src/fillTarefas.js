#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { collapseWhitespace, normalizeComparableText, sanitizeTaskTitle, stripMarkdownFormatting } from './text.js';

const DEFAULT_INPUT_DIR = path.resolve(process.cwd(), 'tarefas_resultantes');
const DEFAULT_OUTPUT_FILE = path.resolve(process.cwd(), 'tarefas.json');

function buildUsage() {
  return [
    'Usage: node src/fillTarefas.js [--input-dir "./tarefas_resultantes"] [--output-file "./tarefas.json"]',
    '',
    'Options:',
    '  --input-dir    Directory containing story markdown files.',
    '  --output-file  Output JSON file path. Default: ./tarefas.json',
    '  --help         Show this help message.'
  ].join('\n');
}

function parseCliArgs(argv) {
  const args = {
    help: false,
    inputDir: DEFAULT_INPUT_DIR,
    outputFile: DEFAULT_OUTPUT_FILE
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    switch (token) {
      case '--help':
      case '-h':
        args.help = true;
        break;
      case '--input-dir':
        if (!argv[index + 1]) {
          throw new Error('Missing value for --input-dir.');
        }

        args.inputDir = path.resolve(argv[index + 1]);
        index += 1;
        break;
      case '--output-file':
        if (!argv[index + 1]) {
          throw new Error('Missing value for --output-file.');
        }

        args.outputFile = path.resolve(argv[index + 1]);
        index += 1;
        break;
      default:
        throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

async function collectMarkdownFiles(directoryPath) {
  const dirents = await fs.readdir(directoryPath, { withFileTypes: true });
  const results = [];

  for (const dirent of dirents) {
    const fullPath = path.join(directoryPath, dirent.name);

    if (dirent.isDirectory()) {
      results.push(...(await collectMarkdownFiles(fullPath)));
      continue;
    }

    if (dirent.isFile() && path.extname(dirent.name).toLowerCase() === '.md') {
      results.push(fullPath);
    }
  }

  return results.sort((left, right) => left.localeCompare(right, 'pt-BR'));
}

function isStoryTitleHeading(line) {
  return /^#{1,6}\s*1\.\s*T[ií]tulo da hist[oó]ria\s*$/i.test(line);
}

function isTasksSectionHeading(line) {
  return /^#{1,6}\s*6\.\s*Tasks por Reposit[oó]rio\/Componente\s*$/i.test(line);
}

function isNextSectionHeading(line) {
  return /^#{1,6}\s*7\./.test(line);
}

function extractRepositoryName(line) {
  const normalizedLine = collapseWhitespace(line);

  if (!normalizedLine) {
    return null;
  }

  const isRepositoryLabel = /^#{2,6}\s+/.test(normalizedLine) || /^\*\*/.test(normalizedLine);
  if (!isRepositoryLabel) {
    return null;
  }

  const repositoryMatch = normalizedLine.match(/(fo-seminovos-[a-z0-9-]+|api-autoavaliar)\b/i);
  return repositoryMatch ? repositoryMatch[1] : null;
}

function extractStoryTitle(lines, filePath) {
  for (let index = 0; index < lines.length; index += 1) {
    if (!isStoryTitleHeading(lines[index])) {
      continue;
    }

    for (let nextIndex = index + 1; nextIndex < lines.length; nextIndex += 1) {
      const candidate = stripMarkdownFormatting(lines[nextIndex]);

      if (!candidate) {
        continue;
      }

      if (candidate.startsWith('#')) {
        break;
      }

      return candidate;
    }
  }

  return path.basename(filePath, path.extname(filePath));
}

function cleanTaskText(taskText) {
  return sanitizeTaskTitle(taskText);
}

function extractTasks(lines) {
  const tasks = [];
  let currentRepository = null;
  let insideTasksSection = false;

  for (let index = 0; index < lines.length; index += 1) {
    const normalizedLine = collapseWhitespace(lines[index]);

    if (!insideTasksSection) {
      if (isTasksSectionHeading(normalizedLine)) {
        insideTasksSection = true;
      }

      continue;
    }

    if (isNextSectionHeading(normalizedLine)) {
      break;
    }

    const repositoryName = extractRepositoryName(normalizedLine);
    if (repositoryName) {
      currentRepository = repositoryName;
      continue;
    }

    const bulletMatch = normalizedLine.match(/^-\s*\[(?: |x|X)\]\s*(.+)$/);
    if (!bulletMatch || !currentRepository) {
      continue;
    }

    let rawTask = bulletMatch[1];

    while (index + 1 < lines.length) {
      const nextLine = collapseWhitespace(lines[index + 1]);

      if (!nextLine) {
        break;
      }

      if (
        isNextSectionHeading(nextLine)
        || Boolean(extractRepositoryName(nextLine))
        || /^-\s*\[(?: |x|X)\]\s+/.test(nextLine)
      ) {
        break;
      }

      rawTask = `${rawTask} ${nextLine}`;
      index += 1;
    }

    const cleanedTask = cleanTaskText(rawTask);
    if (!cleanedTask) {
      continue;
    }

    tasks.push({
      tarefa: cleanedTask,
      ambientes: [currentRepository]
    });
  }

  return tasks;
}

async function parseStoryFile(filePath) {
  const content = await fs.readFile(filePath, 'utf8');
  const lines = content.split(/\r?\n/);
  const storyTitle = extractStoryTitle(lines, filePath);
  const tasks = extractTasks(lines);

  return {
    storyTitle,
    tasks,
    filePath
  };
}

function dedupeTasks(tasks) {
  const seen = new Set();
  const uniqueTasks = [];

  for (const task of tasks) {
    const environmentsKey = [...task.ambientes]
      .map((environment) => normalizeComparableText(environment))
      .sort()
      .join('|');
    const key = `${normalizeComparableText(task.tarefa)}||${environmentsKey}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    uniqueTasks.push(task);
  }

  return uniqueTasks;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.help) {
    console.log(buildUsage());
    return;
  }

  const inputDirectoryStat = await fs.stat(args.inputDir).catch(() => null);
  if (!inputDirectoryStat || !inputDirectoryStat.isDirectory()) {
    throw new Error(`Input directory not found: ${args.inputDir}`);
  }

  const markdownFiles = await collectMarkdownFiles(args.inputDir);
  if (markdownFiles.length === 0) {
    throw new Error(`No markdown files found in ${args.inputDir}`);
  }

  const output = {};
  let totalTasks = 0;

  for (const markdownFile of markdownFiles) {
    const story = await parseStoryFile(markdownFile);
    const uniqueTasks = dedupeTasks(story.tasks);

    output[story.storyTitle] = uniqueTasks;
    totalTasks += uniqueTasks.length;

    if (uniqueTasks.length === 0) {
      console.warn(`WARN  No tasks found in ${path.relative(process.cwd(), markdownFile)}`);
    }
  }

  await fs.writeFile(args.outputFile, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log(`INFO  Processed ${markdownFiles.length} markdown file(s).`);
  console.log(`INFO  Wrote ${totalTasks} task(s) to ${path.relative(process.cwd(), args.outputFile) || path.basename(args.outputFile)}.`);
}

main().catch((error) => {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
});