import { setTimeout as delay } from 'node:timers/promises';
import { parseTags } from './taskMapper.js';

function buildApiUrl(orgUrl, path, apiVersion) {
  const separator = path.includes('?') ? '&' : '?';
  return `${orgUrl}${path}${separator}api-version=${encodeURIComponent(apiVersion)}`;
}

function escapeWiqlLiteral(value) {
  return String(value ?? '').replaceAll("'", "''");
}

function extractWorkItemId(url) {
  const match = String(url ?? '').match(/workItems\/(\d+)(?:\?.*)?$/i);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

function toWorkItemSummary(workItem) {
  const fields = workItem.fields ?? {};

  return {
    id: workItem.id,
    title: fields['System.Title'] ?? '',
    workItemType: fields['System.WorkItemType'] ?? '',
    areaPath: fields['System.AreaPath'] ?? '',
    iterationPath: fields['System.IterationPath'] ?? '',
    changedDate: fields['System.ChangedDate'] ?? '',
    tags: parseTags(fields['System.Tags'])
  };
}

async function parseResponseBody(response) {
  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    return response.json();
  }

  return response.text();
}

function buildErrorMessage(status, payload, url) {
  if (typeof payload === 'string' && payload.trim()) {
    return `Azure DevOps request failed with ${status} for ${url}: ${payload}`;
  }

  const message = payload?.message
    ?? payload?.error?.message
    ?? payload?.value
    ?? 'Unknown Azure DevOps error';

  return `Azure DevOps request failed with ${status} for ${url}: ${message}`;
}

function shouldRetry(status) {
  return status === 429 || status >= 500;
}

export class AzureDevOpsClient {
  constructor(config) {
    this.orgUrl = config.orgUrl;
    this.project = config.project;
    this.parentWorkItemType = config.parentWorkItemType;
    this.childWorkItemType = config.childWorkItemType;
    this.apiVersion = config.apiVersion;
    this.timeoutMs = config.timeoutMs;
    this.retryCount = config.retryCount;
    this.authorizationHeader = `Basic ${Buffer.from(`:${config.pat}`).toString('base64')}`;
  }

  async request({ method, path, body, contentType = 'application/json' }) {
    const url = buildApiUrl(this.orgUrl, path, this.apiVersion);

    for (let attempt = 0; attempt <= this.retryCount; attempt += 1) {
      const abortController = new AbortController();
      const timeoutId = setTimeout(() => abortController.abort(), this.timeoutMs);

      try {
        const response = await fetch(url, {
          method,
          headers: {
            Accept: 'application/json',
            Authorization: this.authorizationHeader,
            ...(body ? { 'Content-Type': contentType } : {})
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: abortController.signal
        });

        if (!response.ok) {
          const payload = await parseResponseBody(response);
          const error = new Error(buildErrorMessage(response.status, payload, url));
          error.status = response.status;
          error.payload = payload;

          if (shouldRetry(response.status) && attempt < this.retryCount) {
            await delay(250 * (attempt + 1));
            continue;
          }

          throw error;
        }

        return parseResponseBody(response);
      } catch (error) {
        if (error.name === 'AbortError') {
          const timeoutError = new Error(`Request timed out after ${this.timeoutMs}ms for ${url}`);

          if (attempt < this.retryCount) {
            await delay(250 * (attempt + 1));
            continue;
          }

          throw timeoutError;
        }

        if (attempt < this.retryCount && error.status && shouldRetry(error.status)) {
          await delay(250 * (attempt + 1));
          continue;
        }

        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    }

    throw new Error(`Request failed after ${this.retryCount + 1} attempts for ${url}`);
  }

  async getWorkItemsByIds(ids, fields = []) {
    if (!ids.length) {
      return [];
    }

    const params = new URLSearchParams();
    params.set('ids', ids.join(','));

    if (fields.length) {
      params.set('fields', fields.join(','));
    }

    const response = await this.request({
      method: 'GET',
      path: `/_apis/wit/workitems?${params.toString()}`
    });

    return (response.value ?? []).map((workItem) => toWorkItemSummary(workItem));
  }

  async searchParentByTitle(title) {
    const response = await this.request({
      method: 'POST',
      path: `/${encodeURIComponent(this.project)}/_apis/wit/wiql`,
      body: {
        query: [
          'SELECT [System.Id], [System.Title], [System.ChangedDate]',
          'FROM WorkItems',
          'WHERE [System.TeamProject] = @project',
          `  AND [System.WorkItemType] = '${escapeWiqlLiteral(this.parentWorkItemType)}'`,
          `  AND [System.Title] = '${escapeWiqlLiteral(title)}'`,
          'ORDER BY [System.ChangedDate] DESC'
        ].join('\n')
      }
    });

    const ids = (response.workItems ?? []).map((item) => item.id);

    return this.getWorkItemsByIds(ids, [
      'System.Id',
      'System.Title',
      'System.WorkItemType',
      'System.AreaPath',
      'System.IterationPath',
      'System.ChangedDate'
    ]);
  }

  async getWorkItemWithRelations(workItemId) {
    const params = new URLSearchParams();
    params.set('$expand', 'Relations');

    const response = await this.request({
      method: 'GET',
      path: `/_apis/wit/workitems/${workItemId}?${params.toString()}`
    });

    return {
      ...toWorkItemSummary(response),
      relations: Array.isArray(response.relations) ? response.relations : []
    };
  }

  async listChildTasks(parentId) {
    const parent = await this.getWorkItemWithRelations(parentId);
    const childIds = parent.relations
      .filter((relation) => relation.rel === 'System.LinkTypes.Hierarchy-Forward')
      .map((relation) => extractWorkItemId(relation.url))
      .filter((childId) => Number.isInteger(childId));

    if (!childIds.length) {
      return [];
    }

    const childWorkItems = await this.getWorkItemsByIds(childIds, [
      'System.Id',
      'System.Title',
      'System.WorkItemType',
      'System.Tags'
    ]);

    return childWorkItems.filter((workItem) => workItem.workItemType === this.childWorkItemType);
  }

  async createChildTask({ parentId, title, description, tags, areaPath, iterationPath }) {
    const operations = [
      {
        op: 'add',
        path: '/fields/System.Title',
        value: title
      },
      {
        op: 'add',
        path: '/fields/System.Description',
        value: description
      },
      {
        op: 'add',
        path: '/relations/-',
        value: {
          rel: 'System.LinkTypes.Hierarchy-Reverse',
          url: `${this.orgUrl}/_apis/wit/workItems/${parentId}`,
          attributes: {
            comment: 'Created by azureTaskCreator'
          }
        }
      }
    ];

    if (areaPath) {
      operations.push({
        op: 'add',
        path: '/fields/System.AreaPath',
        value: areaPath
      });
    }

    if (iterationPath) {
      operations.push({
        op: 'add',
        path: '/fields/System.IterationPath',
        value: iterationPath
      });
    }

    if (tags.length) {
      operations.push({
        op: 'add',
        path: '/fields/System.Tags',
        value: tags.join('; ')
      });
    }

    const response = await this.request({
      method: 'POST',
      path: `/${encodeURIComponent(this.project)}/_apis/wit/workitems/$${encodeURIComponent(this.childWorkItemType)}`,
      body: operations,
      contentType: 'application/json-patch+json'
    });

    return toWorkItemSummary(response);
  }
}