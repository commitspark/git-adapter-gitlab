import { ErrorCode, GitAdapterError } from '@commitspark/git-adapter'
import { GitLabRepositoryOptions } from '../index.ts'

const GITLAB_GRAPHQL_API_URL = 'https://gitlab.com/api/graphql'
const GITLAB_REST_API_URL = 'https://gitlab.com/api/v4'

const httpStatusErrorCodes: Record<number, ErrorCode> = {
  400: ErrorCode.BAD_REQUEST,
  401: ErrorCode.UNAUTHORIZED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  429: ErrorCode.TOO_MANY_REQUESTS,
}

/**
 * Sends a query to the GitLab GraphQL API and returns its `data`. Failed requests and GraphQL errors are thrown as
 * `GitAdapterError`. GitLab's GraphQL errors have no documented types, so they are reported as `INTERNAL_ERROR`.
 */
export async function postGraphQL<T>(
  gitRepositoryOptions: GitLabRepositoryOptions,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const response = await postJson<{ data?: T; errors?: unknown }>(
    gitRepositoryOptions,
    GITLAB_GRAPHQL_API_URL,
    { query, variables },
  )
  if (response.errors) {
    throw new GitAdapterError(
      ErrorCode.INTERNAL_ERROR,
      `GitLab request failed: ${JSON.stringify(response.errors)}`,
    )
  }
  return response.data as T
}

export async function postProjectRest<T>(
  gitRepositoryOptions: GitLabRepositoryOptions,
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  return postJson<T>(
    gitRepositoryOptions,
    `${GITLAB_REST_API_URL}/projects/${encodeURIComponent(gitRepositoryOptions.projectPath)}${path}`,
    body,
  )
}

async function postJson<T>(
  gitRepositoryOptions: GitLabRepositoryOptions,
  url: string,
  body: Record<string, unknown>,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${gitRepositoryOptions.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  } catch (error) {
    throw new GitAdapterError(
      ErrorCode.INTERNAL_ERROR,
      `GitLab request failed: ${(error as Error).message}`,
    )
  }

  // error responses are not always JSON, e.g. from a proxy
  const responseBody: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    throw toGitAdapterError(response.status, responseBody)
  }
  return responseBody as T
}

function toGitAdapterError(status: number, body: unknown): GitAdapterError {
  // GitLab usually returns the reason in `message`, and for some invalid parameters in `error`
  const data = body as { message?: unknown; error?: unknown } | undefined
  const gitLabMessage = data?.message ?? data?.error
  return new GitAdapterError(
    httpStatusErrorCodes[status] ?? ErrorCode.INTERNAL_ERROR,
    `GitLab request failed with status ${status}` +
      (gitLabMessage === undefined ? '' : `: ${JSON.stringify(gitLabMessage)}`),
  )
}

export interface ProjectResponse<R> {
  project: { repository: R | null } | null
}

/**
 * Returns the repository of a query response. GitLab returns `null` without an error if the project does not exist or
 * the token may not read it or its repository, so these cases cannot be told apart.
 */
export function getRepository<R>(
  gitRepositoryOptions: GitLabRepositoryOptions,
  data: ProjectResponse<R>,
): R {
  const repository = data.project?.repository
  if (!repository) {
    throw new GitAdapterError(
      ErrorCode.NOT_FOUND,
      `Repository of GitLab project "${gitRepositoryOptions.projectPath}" not found or not readable with the given token`,
    )
  }
  return repository
}

/**
 * Throws `NOT_FOUND` if the commit queried together with files does not exist, as GitLab then returns no files instead
 * of an error.
 */
export function assertCommitFound(
  gitRepositoryOptions: GitLabRepositoryOptions,
  commit: { sha: string } | null,
  commitHash: string,
): void {
  if (!commit) {
    throw new GitAdapterError(
      ErrorCode.NOT_FOUND,
      `Commit "${commitHash}" not found in GitLab project "${gitRepositoryOptions.projectPath}"`,
    )
  }
}

export interface Connection<T> {
  nodes: T[]
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
}

export const EMPTY_CONNECTION: Connection<never> = {
  nodes: [],
  pageInfo: { hasNextPage: false, endCursor: null },
}

export async function fetchAllNodes<T>(
  fetchPage: (after: string | null) => Promise<Connection<T>>,
): Promise<T[]> {
  const nodes: T[] = []
  let after: string | null = null
  do {
    const connection: Connection<T> = await fetchPage(after)
    nodes.push(...connection.nodes)
    after = connection.pageInfo.hasNextPage
      ? connection.pageInfo.endCursor
      : null
  } while (after !== null)
  return nodes
}
