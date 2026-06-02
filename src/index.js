#!/usr/bin/env node

import path from 'node:path';
import { AzureDevOpsClient } from './azureDevopsClient.js';
import { buildUsage, loadConfig, parseCliArgs } from './config.js';
import { loadTarefas } from './loadTarefas.js';
import { matchParentByStoryTitle } from './matchParent.js';
import { createTaskDraft, isDuplicateTask } from './taskMapper.js';

function logStoryWarning(summary, storyResult, message) {
  storyResult.warnings.push(message);
  summary.totals.warnings += 1;
  console.warn(`WARN  ${message}`);
}

function recordStoryFailure(storyResult, taskTitle, reason) {
  storyResult.failures.push({
    taskTitle,
    reason: reason ? String(reason) : undefined
  });
}

function createInitialSummary() {
  return {
    stories: [],
    totals: {
      matchedStories: 0,
      notFoundStories: 0,
      planned: 0,
      created: 0,
      skipped: 0,
      failed: 0,
      warnings: 0
    }
  };
}

function printSummary(summary, dryRun) {
  console.log('\nSummary');
  console.log(`  Matched stories: ${summary.totals.matchedStories}`);
  console.log(`  Stories not found: ${summary.totals.notFoundStories}`);
  console.log(`  ${dryRun ? 'Planned tasks' : 'Created tasks'}: ${dryRun ? summary.totals.planned : summary.totals.created}`);
  console.log(`  Skipped duplicates: ${summary.totals.skipped}`);
  console.log(`  Failed tasks: ${summary.totals.failed}`);
  console.log(`  Warnings: ${summary.totals.warnings}`);

  const storiesWithFailures = summary.stories.filter((story) => story.failures.length > 0);

  if (storiesWithFailures.length === 0) {
    return;
  }

  console.log('\nFailure details');

  storiesWithFailures.forEach((story) => {
    console.log(`  Story: ${story.storyTitle}`);

    if (story.parentLookupFailed) {
      console.log('    Reason: Parent work item not found.');
    }

    story.failures.forEach((failure) => {
      const suffix = !story.parentLookupFailed && failure.reason ? ` -> ${failure.reason}` : '';
      console.log(`    - ${failure.taskTitle}${suffix}`);
    });
  });
}

async function processStory(client, config, sourceFile, story, summary) {
  const storyResult = {
    storyTitle: story.storyTitle,
    parentId: undefined,
    parentLookupFailed: false,
    planned: 0,
    created: 0,
    skipped: 0,
    failed: 0,
    warnings: [],
    failures: []
  };

  console.log(`\nStory: ${story.storyTitle}`);

  const match = await matchParentByStoryTitle(client, story.storyTitle);

  if (match.status === 'notFound') {
    storyResult.parentLookupFailed = true;
    summary.totals.notFoundStories += 1;
    storyResult.failed += story.tasks.length;
    summary.totals.failed += story.tasks.length;
    story.tasks.forEach((task) => {
      recordStoryFailure(storyResult, task.title, 'Parent work item not found.');
    });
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

  const knownChildren = await client.listChildTasks(match.parent.id);

  for (const task of story.tasks) {
    const draft = createTaskDraft({
      storyTitle: story.storyTitle,
      task,
      sourceFile,
      environmentTagMap: config.environmentTagMap
    });

    draft.unknownEnvironments.forEach((environment) => {
      logStoryWarning(
        summary,
        storyResult,
        `Environment "${environment}" has no tag mapping configured. It will remain only in the task description for "${draft.title}".`
      );
    });

    const duplicate = knownChildren.find((existingTask) => isDuplicateTask(existingTask, draft));

    if (duplicate) {
      storyResult.skipped += 1;
      summary.totals.skipped += 1;
      console.log(`SKIP  Task "${draft.title}" already exists as #${duplicate.id}.`);
      continue;
    }

    if (config.dryRun) {
      storyResult.planned += 1;
      summary.totals.planned += 1;
      knownChildren.push({
        id: `dry-run-${storyResult.planned}`,
        title: draft.title,
        workItemType: config.childWorkItemType,
        tags: draft.tags
      });
      console.log(`PLAN  Create task "${draft.title}" with tags [${draft.tags.join(', ') || 'none'}].`);
      continue;
    }

    try {
      const createdTask = await client.createChildTask({
        parentId: match.parent.id,
        title: draft.title,
        description: draft.description,
        tags: draft.tags,
        areaPath: match.parent.areaPath,
        iterationPath: match.parent.iterationPath
      });

      storyResult.created += 1;
      summary.totals.created += 1;
      knownChildren.push(createdTask);
      console.log(`DONE  Created task #${createdTask.id} "${createdTask.title}".`);
    } catch (error) {
      storyResult.failed += 1;
      summary.totals.failed += 1;
      recordStoryFailure(storyResult, draft.title, error.message);
      console.error(`ERROR Failed to create task "${draft.title}": ${error.message}`);
    }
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
  const input = await loadTarefas(config.tasksFile, {
    storyTitleFilter: config.storyTitleFilter
  });
  const sourceFile = path.relative(process.cwd(), input.sourceFile) || path.basename(input.sourceFile);
  const client = new AzureDevOpsClient(config);
  const summary = createInitialSummary();

  console.log(`INFO  Loaded ${input.stories.length} stor${input.stories.length === 1 ? 'y' : 'ies'} from ${sourceFile}.`);
  console.log(`INFO  Mode: ${config.dryRun ? 'dry-run' : 'apply'}.`);

  input.warnings.forEach((warning) => {
    summary.totals.warnings += 1;
    console.warn(`WARN  ${warning}`);
  });

  for (const story of input.stories) {
    await processStory(client, config, sourceFile, story, summary);
  }

  printSummary(summary, config.dryRun);

  if (summary.totals.failed > 0 || summary.totals.notFoundStories > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`ERROR ${error.message}`);
  process.exitCode = 1;
});