import fs from 'node:fs/promises';
import { collapseWhitespace, sanitizeTaskTitle, stripWrappingQuotes, uniqueValues } from './text.js';

function normalizeEnvironments(rawValue) {
  const values = Array.isArray(rawValue)
    ? rawValue
    : rawValue == null
      ? []
      : [rawValue];

  return uniqueValues(
    values
      .map((value) => stripWrappingQuotes(value))
      .filter(Boolean)
  );
}

function validateTaskEntry(taskEntry, storyTitle, taskIndex, warnings) {
  if (!taskEntry || typeof taskEntry !== 'object' || Array.isArray(taskEntry)) {
    throw new Error(`Task #${taskIndex + 1} in story "${storyTitle}" must be an object.`);
  }

  const rawTitle = collapseWhitespace(taskEntry.tarefa);
  const title = sanitizeTaskTitle(rawTitle);

  if (!title) {
    throw new Error(`Task #${taskIndex + 1} in story "${storyTitle}" is missing the field "tarefa".`);
  }

  const rawEnvironmentValues = Array.isArray(taskEntry.ambientes)
    ? taskEntry.ambientes
    : taskEntry.ambientes == null
      ? []
      : [taskEntry.ambientes];

  const environments = normalizeEnvironments(taskEntry.ambientes);

  rawEnvironmentValues.forEach((rawValue) => {
    const normalizedValue = stripWrappingQuotes(rawValue);

    if (normalizedValue && String(rawValue).trim() !== normalizedValue) {
      warnings.push(
        `[${storyTitle}] Environment value "${rawValue}" was normalized to "${normalizedValue}" for task "${title}".`
      );
    }
  });

  return {
    title,
    environments
  };
}

export async function loadTarefas(filePath, options = {}) {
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

  const normalizedStoryFilter = options.storyTitleFilter
    ? collapseWhitespace(options.storyTitleFilter)
    : undefined;

  const warnings = [];
  const seenStoryTitles = new Set();
  const stories = [];

  for (const [rawStoryTitle, rawTasks] of Object.entries(parsed)) {
    const storyTitle = collapseWhitespace(rawStoryTitle);

    if (!storyTitle) {
      throw new Error('Found an empty story title in tarefas.json.');
    }

    if (normalizedStoryFilter && storyTitle !== normalizedStoryFilter) {
      continue;
    }

    const comparableTitle = storyTitle.toLocaleLowerCase('pt-BR');

    if (seenStoryTitles.has(comparableTitle)) {
      throw new Error(`Duplicate story title after normalization: "${storyTitle}".`);
    }

    seenStoryTitles.add(comparableTitle);

    if (!Array.isArray(rawTasks)) {
      throw new Error(`Story "${storyTitle}" must contain an array of tasks.`);
    }

    stories.push({
      storyTitle,
      tasks: rawTasks.map((taskEntry, taskIndex) => validateTaskEntry(taskEntry, storyTitle, taskIndex, warnings))
    });
  }

  if (normalizedStoryFilter && stories.length === 0) {
    throw new Error(`No story matched the filter "${normalizedStoryFilter}" in ${filePath}.`);
  }

  if (stories.length === 0) {
    throw new Error(`No stories were loaded from ${filePath}.`);
  }

  return {
    sourceFile: filePath,
    stories,
    warnings
  };
}