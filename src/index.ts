import { GitAdapter } from '@commitspark/git-adapter'
import {
  createCommit as createCommitFn,
  getEntriesByIds as getEntriesByIdsFn,
  getEntryHashes as getEntryHashesFn,
  getLatestCommitHash as getLatestCommitHashFn,
  getSchema as getSchemaFn,
} from './git-lab-adapter.ts'

export interface GitLabRepositoryOptions {
  projectPath: string
  token: string
  pathSchemaFile?: string
  pathEntryFolder?: string
}

export function createAdapter(options: GitLabRepositoryOptions): GitAdapter {
  return {
    async getEntryHashes(commitHash: string) {
      return getEntryHashesFn(options, commitHash)
    },
    async getEntriesByIds(commitHash: string, ids: string[]) {
      return getEntriesByIdsFn(options, commitHash, ids)
    },
    async getSchema(commitHash: string) {
      return getSchemaFn(options, commitHash)
    },
    async getLatestCommitHash(ref: string) {
      return getLatestCommitHashFn(options, ref)
    },
    async createCommit(commitDraft) {
      return createCommitFn(options, commitDraft)
    },
  }
}
