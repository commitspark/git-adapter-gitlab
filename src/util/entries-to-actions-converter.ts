import { EntryDraft } from '@commitspark/git-adapter'
import { stringify } from 'yaml'
import { ENTRY_EXTENSION } from './types.ts'

/**
 * File change in the format of an item of `actions` in GitLab's REST API for creating commits.
 */
export interface CommitAction {
  action: 'create' | 'update' | 'delete'
  file_path: string
  content?: string
  last_commit_id?: string
}

export function convertEntriesToActions(
  entryDrafts: EntryDraft[],
  existingIdMap: Map<string, boolean>,
  parentSha: string,
  pathEntryFolder: string,
): CommitAction[] {
  if (!pathEntryFolder.endsWith('/')) {
    throw new Error('pathEntryFolder must end with a slash')
  }

  return entryDrafts.map((entryDraft) => {
    const filePath = `${pathEntryFolder}${entryDraft.id}${ENTRY_EXTENSION}`
    // GitLab rejects updates and deletions of files changed after `last_commit_id`; it ignores the value on creation,
    // where it rejects existing files instead
    if (entryDraft.deletion) {
      return {
        action: 'delete',
        file_path: filePath,
        last_commit_id: parentSha,
      }
    }
    const content = stringify({
      metadata: entryDraft.metadata,
      data: entryDraft.data,
    })
    if (existingIdMap.has(entryDraft.id)) {
      return {
        action: 'update',
        file_path: filePath,
        content,
        last_commit_id: parentSha,
      }
    }
    return { action: 'create', file_path: filePath, content }
  })
}
