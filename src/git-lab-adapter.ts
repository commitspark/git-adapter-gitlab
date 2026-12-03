import {
  createBlobContentQuery,
  createBlobQuery,
  createLatestCommitQuery,
} from './util/graphql-query-factory.ts'
import {
  Commit,
  CommitDraft,
  Entry,
  EntryHash,
  ErrorCode,
  GitAdapterError,
  isHiddenPath,
  validateCommitAuthor,
  validateEntryId,
} from '@commitspark/git-adapter'
import {
  CommitAction,
  convertEntriesToActions,
} from './util/entries-to-actions-converter.ts'
import { parse } from 'yaml'
import { AxiosInstance } from 'axios'
import { GitLabRepositoryOptions } from './index.ts'
import {
  getEntryIdFromPath,
  getPathEntry,
  getPathEntryFolder,
  getPathSchema,
} from './util/path-factory.ts'
import { ENTRY_EXTENSION } from './util/types.ts'
import {
  assertCommitFound,
  getRepository,
  postGraphQL,
  postProjectRest,
  ProjectResponse,
} from './util/gitlab-api.ts'

// symbolic links are stored as blobs, but are not files
const SYMBOLIC_LINK_MODE = '120000'
// number of blob paths requested at once; the complexity score of a blob query grows by about 2 per path, and GitLab
// rejects queries scoring above 200 (unauthenticated) or 250 (authenticated)
const BLOB_PATHS_BATCH_SIZE = 50

interface Connection<T> {
  nodes: T[]
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
}

const EMPTY_CONNECTION: Connection<never> = {
  nodes: [],
  pageInfo: { hasNextPage: false, endCursor: null },
}

async function fetchAllNodes<T>(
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

export async function getEntryHashes(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitHash: string,
): Promise<EntryHash[]> {
  const pathEntryFolder = getPathEntryFolder(gitRepositoryOptions)

  const queryBlobs = createBlobQuery()
  const blobs = await fetchAllNodes<{
    path: string
    sha: string
    mode: string
  }>(async (after) => {
    const repository = getRepository(
      gitRepositoryOptions,
      await postGraphQL<
        ProjectResponse<{
          commit: { sha: string } | null
          tree: {
            blobs: Connection<{ path: string; sha: string; mode: string }>
          } | null
        }>
      >(gitRepositoryOptions, axiosInstance, queryBlobs, {
        projectFullPath: gitRepositoryOptions.projectPath,
        ref: commitHash,
        path: pathEntryFolder,
        after: after,
      }),
    )
    assertCommitFound(gitRepositoryOptions, repository.commit, commitHash)
    // GitLab returns no tree if the entry folder does not exist
    return repository.tree?.blobs ?? EMPTY_CONNECTION
  })

  return blobs
    .filter(
      (blob) =>
        blob.mode !== SYMBOLIC_LINK_MODE &&
        blob.path.startsWith(pathEntryFolder) &&
        blob.path.endsWith(ENTRY_EXTENSION) &&
        !isHiddenPath(blob.path.substring(pathEntryFolder.length)),
    )
    .map((blob) => ({
      id: getEntryIdFromPath(gitRepositoryOptions, blob.path),
      hash: blob.sha,
    }))
}

async function getBlobContents(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitHash: string,
  paths: string[],
): Promise<{ path: string; rawBlob: string }[]> {
  const queryContent = createBlobContentQuery()
  const blobs: { path: string; rawBlob: string }[] = []
  for (let index = 0; index < paths.length; index += BLOB_PATHS_BATCH_SIZE) {
    const batchPaths = paths.slice(index, index + BLOB_PATHS_BATCH_SIZE)
    blobs.push(
      ...(await fetchAllNodes<{ path: string; rawBlob: string }>(
        async (after) => {
          const repository = getRepository(
            gitRepositoryOptions,
            await postGraphQL<
              ProjectResponse<{
                commit: { sha: string } | null
                blobs: Connection<{ path: string; rawBlob: string }>
              }>
            >(gitRepositoryOptions, axiosInstance, queryContent, {
              projectFullPath: gitRepositoryOptions.projectPath,
              ref: commitHash,
              paths: batchPaths,
              after: after,
            }),
          )
          assertCommitFound(gitRepositoryOptions, repository.commit, commitHash)
          return repository.blobs
        },
      )),
    )
  }
  return blobs
}

export async function getEntriesByIds(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitHash: string,
  ids: string[],
): Promise<Entry[]> {
  ids.forEach(validateEntryId)
  if (ids.length === 0) {
    return []
  }

  const blobs = await getBlobContents(
    gitRepositoryOptions,
    axiosInstance,
    commitHash,
    ids.map((id) => getPathEntry(gitRepositoryOptions, id)),
  )

  return blobs.map((blob) =>
    parseEntry(
      getEntryIdFromPath(gitRepositoryOptions, blob.path),
      blob.rawBlob,
    ),
  )
}

const parseEntry = (id: string, fileContent: string): Entry => {
  let content: unknown
  try {
    content = parse(fileContent)
  } catch (error) {
    throw new GitAdapterError(
      ErrorCode.BAD_REPOSITORY_DATA,
      `Entry file of entry "${id}" is no valid YAML: ${(error as Error).message}`,
    )
  }
  if (
    typeof content !== 'object' ||
    content === null ||
    Array.isArray(content)
  ) {
    throw new GitAdapterError(
      ErrorCode.BAD_REPOSITORY_DATA,
      `Entry file of entry "${id}" does not contain a YAML mapping`,
    )
  }
  const { metadata, data } = content as Pick<Entry, 'metadata' | 'data'>
  return { id: id, metadata: metadata, data: data }
}

export async function getSchema(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitHash: string,
): Promise<string> {
  const projectPath = gitRepositoryOptions.projectPath
  const schemaFilePath = getPathSchema(gitRepositoryOptions)

  const blobs = await getBlobContents(
    gitRepositoryOptions,
    axiosInstance,
    commitHash,
    [schemaFilePath],
  )

  // an unknown commit is reported as not found by getBlobContents()
  if (blobs.length === 0) {
    throw new GitAdapterError(
      ErrorCode.BAD_REPOSITORY_DATA,
      `"${schemaFilePath}" not found in Git repository "${projectPath}" at commit "${commitHash}"`,
    )
  }

  return blobs[0].rawBlob
}

export async function getLatestCommitHash(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  ref: string,
): Promise<string> {
  const repository = getRepository(
    gitRepositoryOptions,
    await postGraphQL<
      ProjectResponse<{
        branch: { sha: string } | null
        commit: { sha: string } | null
      }>
    >(gitRepositoryOptions, axiosInstance, createLatestCommitQuery(), {
      projectFullPath: gitRepositoryOptions.projectPath,
      ref: ref,
      branchRef: `refs/heads/${ref}`,
    }),
  )

  // a branch takes precedence over a tag of the same name, unlike in GitLab's ref lookup
  const commit = repository.branch ?? repository.commit
  if (!commit) {
    throw new GitAdapterError(
      ErrorCode.NOT_FOUND,
      `No commit found for ref "${ref}"`,
    )
  }

  return commit.sha
}

/**
 * Commits the entry drafts with GitLab's REST API for creating commits, which, unlike GitLab's GraphQL mutation
 * `commitCreate`, can set the author of a commit. GitLab cannot move a branch only if it still points to a given
 * commit, so the commit precondition of the adapter interface is approximated as follows:
 * - The branch head is compared with `parentSha` right before committing; if it has moved, `CONFLICT` is thrown.
 * - Each updated or deleted entry file and a written schema file are sent with `last_commit_id` set to `parentSha`, so
 *   that GitLab itself rejects the commit if the file was changed after `parentSha`. Whether an entry is created or
 *   updated is decided from the entries at `parentSha`, so that GitLab also rejects creating an entry that was created
 *   concurrently.
 * - If GitLab rejects the commit and the branch has moved since `parentSha`, `CONFLICT` is thrown.
 * Commits by others between the head check and the commit that change entry files not written by this commit are not
 * detected, e.g. the deletion of an entry that this commit references.
 */
export async function createCommit(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitDraft: CommitDraft,
): Promise<Commit> {
  if (commitDraft.author !== undefined) {
    validateCommitAuthor(commitDraft.author)
  }
  commitDraft.entries.forEach((entryDraft) => validateEntryId(entryDraft.id))
  const pathEntryFolder = getPathEntryFolder(gitRepositoryOptions)

  await assertBranchHasNotMoved(
    gitRepositoryOptions,
    axiosInstance,
    commitDraft,
  )

  const parentEntryHashes = await getEntryHashes(
    gitRepositoryOptions,
    axiosInstance,
    commitDraft.parentSha,
  )
  const existingIdMap = new Map<string, boolean>()
  parentEntryHashes.forEach((entryHash) =>
    existingIdMap.set(entryHash.id, true),
  )

  const actions: CommitAction[] = convertEntriesToActions(
    commitDraft.entries,
    existingIdMap,
    commitDraft.parentSha,
    pathEntryFolder,
  )
  if (commitDraft.schema !== undefined) {
    // the schema file exists in every usable repository, as reads require it
    actions.push({
      action: 'update',
      file_path: getPathSchema(gitRepositoryOptions),
      content: commitDraft.schema,
      last_commit_id: commitDraft.parentSha,
    })
  }

  let commit: { id: string }
  try {
    commit = await postProjectRest<{ id: string }>(
      gitRepositoryOptions,
      axiosInstance,
      '/repository/commits',
      {
        branch: commitDraft.ref, // if `ref` is a hash and not a branch, commits are rejected by GitLab
        // GitLab takes a single Git commit message, in which a blank line separates the body
        commit_message:
          commitDraft.body === undefined
            ? commitDraft.message
            : `${commitDraft.message}\n\n${commitDraft.body}`,
        actions,
        // only the author is set, GitLab sets the committer itself
        ...(commitDraft.author === undefined
          ? {}
          : {
              author_name: commitDraft.author.name,
              author_email: commitDraft.author.email,
            }),
      },
    )
  } catch (error) {
    // GitLab rejects commits with status 400, which is mapped to BAD_REQUEST; rejections due to concurrent changes are
    // detected by the branch having moved instead of by GitLab's error messages, which are not part of its API
    // contract. Other failures, e.g. timeouts or server errors, are not checked, as the commit may have been created
    // and the moved branch would then be reported as CONFLICT, leading callers to commit again.
    if (
      error instanceof GitAdapterError &&
      error.code === ErrorCode.BAD_REQUEST
    ) {
      await assertBranchHasNotMovedAfterRejection(
        gitRepositoryOptions,
        axiosInstance,
        commitDraft,
        error,
      )
    }
    throw error
  }

  return { commitHash: commit.id }
}

// throws CONFLICT if the branch has moved, and otherwise returns, also if the check itself fails, so that the error of
// the rejected commit is reported
async function assertBranchHasNotMovedAfterRejection(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitDraft: CommitDraft,
  rejection: GitAdapterError,
): Promise<void> {
  try {
    await assertBranchHasNotMoved(
      gitRepositoryOptions,
      axiosInstance,
      commitDraft,
    )
  } catch (error) {
    if (error instanceof GitAdapterError && error.code === ErrorCode.CONFLICT) {
      throw new GitAdapterError(
        ErrorCode.CONFLICT,
        `${error.message}; GitLab rejected the commit: ${rejection.message}`,
      )
    }
  }
}

async function assertBranchHasNotMoved(
  gitRepositoryOptions: GitLabRepositoryOptions,
  axiosInstance: AxiosInstance,
  commitDraft: CommitDraft,
): Promise<void> {
  // the fully qualified name resolves the branch even if a tag has the same name, as GitLab resolves the tag otherwise
  const headCommitHash = await getLatestCommitHash(
    gitRepositoryOptions,
    axiosInstance,
    `refs/heads/${commitDraft.ref}`,
  )
  if (headCommitHash !== commitDraft.parentSha) {
    throw new GitAdapterError(
      ErrorCode.CONFLICT,
      `Branch "${commitDraft.ref}" has moved: expected parent commit "${commitDraft.parentSha}" ` +
        `but branch points to "${headCommitHash}"`,
    )
  }
}
