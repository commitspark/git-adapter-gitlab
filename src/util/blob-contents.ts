import { AxiosInstance } from 'axios'
import { GitLabRepositoryOptions } from '../index.ts'
import { createBlobContentQuery } from './graphql-query-factory.ts'
import {
  assertCommitFound,
  Connection,
  fetchAllNodes,
  getRepository,
  postGraphQL,
  ProjectResponse,
} from './gitlab-api.ts'

// number of blob paths requested at once; the complexity score of a blob query grows by about 2 per path, and GitLab
// rejects queries scoring above 200 (unauthenticated) or 250 (authenticated)
const BLOB_PATHS_BATCH_SIZE = 50

export async function getBlobContents(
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
