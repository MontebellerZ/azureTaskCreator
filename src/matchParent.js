export async function matchParentByStoryTitle(client, storyTitle) {
  const candidates = await client.searchParentByTitle(storyTitle);

  if (!candidates.length) {
    return {
      status: 'notFound',
      parent: undefined,
      candidateCount: 0,
      warnings: []
    };
  }

  const parent = candidates[0];
  const warnings = [];

  if (candidates.length > 1) {
    warnings.push(
      `More than one ${client.parentWorkItemType} matched "${storyTitle}". Using #${parent.id} (${parent.title}) after ChangedDate DESC ordering.`
    );
  }

  return {
    status: 'matched',
    parent,
    candidateCount: candidates.length,
    warnings
  };
}