#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { AzureDevOpsClient } from './azureDevopsClient.js';
import { loadConfig, parseCliArgs } from './config.js';
import { loadTarefas } from './loadTarefas.js';
import { matchParentByStoryTitle } from './matchParent.js';
import { isDuplicateTask } from './taskMapper.js';
import { collapseWhitespace } from './text.js';

function buildUsage() {
  return [
    'Usage: node src/getIds.js [--story "titulo"] [--file "./tarefas.json"]',
    '',
    'Options:',
    '  --story     Process only one story title from tarefas.json.',
    '  --file      Override the input file path. Default: ./tarefas.json',
    '  --help      Show this help message.'
  ].join('\n');
}

function createInitialSummary() {
  return {
    stories: [],
    totals: {
      matchedStories: 0,
      notFoundStories: 0,
      idsUpdated: 0,
      idsUnchanged: 0,
      idsRemoved: 0,
      taskIdsNotFound: 0,
      warnings: 0
    }
  };
}

function logStoryWarning(summary, storyResult, message) {
  storyResult.warnings.push(message);
  summary.totals.warnings += 1;
  console.warn(`WARN  ${message}`);
}

function toComparableKey(value) {
  return collapseWhitespace(value).toLocaleLowerCase('pt-BR');
}

function normalizeTaskId(value) {
  if (Number.isInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }

  return undefined;
}

function rebuildTaskEntry(taskEntry, id) {
  const {
    tarefa,
    ambientes,
    id: _previousId,
    ...remainingFields
  } = taskEntry;

  return {
    ...(tarefa !== undefined ? { tarefa } : {}),
    ...(ambientes !== undefined ? { ambientes } : {}),
    ...(id !== undefined ? { id } : {}),
    ...remainingFields
  };
}

async function readRawTasksDocument(filePath) {
  const content = await fs.readFile(filePath, 'utf8');
  let parsed;

  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(`Failed to parse ${filePath} as JSON: ${error.message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('tarefas.json must be a JSON object keyed by story title.');
  }

  return parsed;
}

function buildRawStoryMap(document) {
  return new Map(
    Object.entries(document).map(([rawStoryTitle, rawTasks]) => [
      toComparableKey(rawStoryTitle),
      {
        rawStoryTitle,
        rawTasks
      }
    ])
  );
}

function printSummary(summary) {
  console.log('\nSummary');
  console.log(`  Matched stories: ${summary.totals.matchedStories}`);
  console.log(`  Stories not found: ${summary.totals.notFoundStories}`);
  console.log(`  IDs updated: ${summary.totals.idsUpdated}`);
  console.log(`  IDs unchanged: ${summary.totals.idsUnchanged}`);
  console.log(`  IDs removed: ${summary.totals.idsRemoved}`);
  console.log(`  Tasks not found: ${summary.totals.taskIdsNotFound}`);
  console.log(`  Warnings: ${summary.totals.warnings}`);

  const storiesWithFailures = summary.stories.filter(
    (story) => story.parentLookupFailed || story.taskIdsNotFound.length > 0
  );

  if (storiesWithFailures.length === 0) {
    return;
  }

  console.log('\nLookup details');

  storiesWithFailures.forEach((story) => {
    console.log(`  Story: ${story.storyTitle}`);

    if (story.parentLookupFailed) {
      console.log('    Reason: Parent work item not found.');
      return;
    }

    story.taskIdsNotFound.forEach((taskTitle) => {
      console.log(`    - ${taskTitle}`);
    });
  });
}

async function processStory(client, story, rawTasks, summary) {
  const storyResult = {
    storyTitle: story.storyTitle,
    parentId: undefined,
    parentLookupFailed: false,
    idsUpdated: 0,
    idsUnchanged: 0,
    idsRemoved: 0,
    taskIdsNotFound: [],
    warnings: []
  };

  console.log(`\nStory: ${story.storyTitle}`);

  const match = await matchParentByStoryTitle(client, story.storyTitle);

  if (match.status === 'notFound') {
    storyResult.parentLookupFailed = true;
    summary.totals.notFoundStories += 1;
    console.error(`ERROR Parent work item not found for story "${story.storyTitle}".`);
    summary.stories.push(storyResult);
    return;
  }

  storyResult.parentId = match.parent.id;
  summary.totals.matchedStories += 1;

  match.warnings.forEach((warning) => logStoryWarning(summary, storyResult, warning));

  console.log(
    `INFO  Using parent #${match.parent.id} (${match.parent.title}) [Area: ${match.parent.areaPath || 'n/a'} | Iteration: ${match.parent.iterationPath || 'n/a'}]`
  );

  const knownChildren = (await client.listChildTasks(match.parent.id))
    .slice()
    .sort((left, right) => left.id - right.id);

  for (const [taskIndex, task] of story.tasks.entries()) {
    const rawTask = rawTasks[taskIndex];
    const matchingChildren = knownChildren.filter((existingTask) => isDuplicateTask(existingTask, { title: task.title }));

    if (matchingChildren.length > 1) {
      logStoryWarning(
        summary,
        storyResult,
        `More than one ${client.childWorkItemType} matched "${task.title}" under story "${story.storyTitle}". Using #${matchingChildren[0].id} after ID ASC ordering.`
      );
    }

    if (!matchingChildren.length) {
      storyResult.taskIdsNotFound.push(task.title);
      summary.totals.taskIdsNotFound += 1;

      const previousId = normalizeTaskId(rawTask?.id);

      if (previousId !== undefined) {
        rawTasks[taskIndex] = rebuildTaskEntry(rawTask, undefined);
        storyResult.idsRemoved += 1;
        summary.totals.idsRemoved += 1;
        console.warn(`MISS  Task "${task.title}" was not found in Azure. Removed stale id #${previousId}.`);
      } else {
        console.warn(`MISS  Task "${task.title}" was not found in Azure.`);
      }

      continue;
    }

    const matchedTask = matchingChildren[0];
    const previousId = normalizeTaskId(rawTask?.id);

    rawTasks[taskIndex] = rebuildTaskEntry(rawTask, matchedTask.id);

    if (previousId === matchedTask.id) {
      storyResult.idsUnchanged += 1;
      summary.totals.idsUnchanged += 1;
      console.log(`KEEP  Task "${task.title}" already points to #${matchedTask.id}.`);
      continue;
    }

    storyResult.idsUpdated += 1;
    summary.totals.idsUpdated += 1;
    console.log(`${previousId === undefined ? 'SET' : 'UPDATE'}  Task "${task.title}" -> #${matchedTask.id}.`);
  }

  summary.stories.push(storyResult);
}

async function main() {
  const cliArgs = parseCliArgs(process.argv.slice(2));

  if (cliArgs.help) {
    console.log(buildUsage());
    return;
  }

  const config = loadConfig(cliArgs);
  const rawDocument = await readRawTasksDocument(config.tasksFile);
  const input = await loadTarefas(config.tasksFile, {
    storyTitleFilter: config.storyTitleFilter
  });
  const rawStoryMap = buildRawStoryMap(rawDocument);
  const sourceFile = path.relative(process.cwd(), input.sourceFile) || path.basename(input.sourceFile);
  const client = new AzureDevOpsClient(config);
  const summary = createInitialSummary();

  console.log(`INFO  Loaded ${input.stories.length} stor${input.stories.length === 1 ? 'y' : 'ies'} from ${sourceFile}.`);
  console.log('INFO  Mode: get-ids.');

  input.warnings.forEach((warning) => {
    summary.totals.warnings += 1;
    console.warn(`WARN  ${warning}`);
  });

  for (const story of input.stories) {
    const rawStory = rawStoryMap.get(toComparableKey(story.storyTitle));

    if (!rawStory || !Array.isArray(rawStory.rawTasks)) {
      throw new Error(`Story "${story.storyTitle}" is missing or invalid in the raw tarefas.json document.`);
    }

    await processStory(client, story, rawStory.rawTasks, summary);
  }

  await fs.writeFile(config.tasksFile, `${JSON.stringify(rawDocument, null, 2)}\n`, 'utf8');

  console.log(`\nINFO  Updated ${sourceFile}.`);
  printSummary(summary);

  if (summary.totals.notFoundStories > 0 || summary.totals.taskIdsNotFound > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
});