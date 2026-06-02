import { collapseWhitespace, normalizeComparableText, sanitizeTaskTitle, uniqueValues } from './text.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parseTags(rawTags) {
  if (!rawTags) {
    return [];
  }

  return uniqueValues(
    String(rawTags)
      .split(';')
      .map((tag) => collapseWhitespace(tag))
      .filter(Boolean)
  );
}

export function buildTaskDescription({ storyTitle, taskTitle, environments, tags, sourceFile }) {
  const environmentLabel = environments.length ? environments.join(', ') : 'none';
  const tagLabel = tags.length ? tags.join(', ') : 'none';

  return [
    '<div>',
    '<p>Created automatically by azureTaskCreator.</p>',
    `<p><strong>Story:</strong> ${escapeHtml(storyTitle)}</p>`,
    `<p><strong>Task source:</strong> ${escapeHtml(taskTitle)}</p>`,
    `<p><strong>Ambientes:</strong> ${escapeHtml(environmentLabel)}</p>`,
    `<p><strong>Tags:</strong> ${escapeHtml(tagLabel)}</p>`,
    `<p><strong>Source file:</strong> ${escapeHtml(sourceFile)}</p>`,
    '</div>'
  ].join('');
}

export function buildTaskFingerprint(title, tags = []) {
  return `${normalizeComparableText(title)}||${tags
    .map((tag) => normalizeComparableText(tag))
    .sort()
    .join('|')}`;
}

export function isDuplicateTask(existingTask, draftTask) {
  return normalizeComparableText(existingTask.title) === normalizeComparableText(draftTask.title);
}

export function buildTags(environments, environmentTagMap = {}) {
  return uniqueValues(
    environments
      .map((environment) => environmentTagMap[environment])
      .filter(Boolean)
  );
}

export function createTaskDraft({ storyTitle, task, sourceFile, environmentTagMap = {} }) {
  const title = sanitizeTaskTitle(collapseWhitespace(task.title));
  const tags = buildTags(task.environments, environmentTagMap);
  const unknownEnvironments = task.environments.filter(
    (environment) => !Object.prototype.hasOwnProperty.call(environmentTagMap, environment)
  );

  return {
    title,
    environments: task.environments,
    tags,
    unknownEnvironments,
    fingerprint: buildTaskFingerprint(title, tags),
    description: buildTaskDescription({
      storyTitle,
      taskTitle: title,
      environments: task.environments,
      tags,
      sourceFile
    })
  };
}