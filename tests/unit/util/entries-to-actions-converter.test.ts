import { convertEntriesToActions } from '../../../src/util/entries-to-actions-converter.ts'
import { EntryDraft } from '@commitspark/git-adapter'

describe('entries-to-actions-converter', () => {
  it('should handle actions without double slashes', () => {
    const pathEntryFolder = 'commitspark/entries/'
    const entryDrafts: EntryDraft[] = [
      {
        id: 'my-id',
        metadata: { type: 'my-type' },
        data: {},
        deletion: false,
      },
    ]
    const existingIdMap = new Map<string, boolean>()
    const parentSha = 'abc'

    const actions = convertEntriesToActions(
      entryDrafts,
      existingIdMap,
      parentSha,
      pathEntryFolder,
    )

    expect(actions[0].file_path).toBe('commitspark/entries/my-id.yaml')
  })

  it('should create, update and delete entry files, guarding updates and deletions by the parent commit', () => {
    const actions = convertEntriesToActions(
      [
        { id: 'new', metadata: { type: 'A' }, data: { a: 1 }, deletion: false },
        { id: 'existing', metadata: { type: 'A' }, data: {}, deletion: false },
        { id: 'deleted', metadata: { type: 'A' }, data: {}, deletion: true },
      ],
      new Map([
        ['existing', true],
        ['deleted', true],
      ]),
      'parent123',
      'commitspark/entries/',
    )

    expect(actions).toEqual([
      {
        action: 'create',
        file_path: 'commitspark/entries/new.yaml',
        content: 'metadata:\n  type: A\ndata:\n  a: 1\n',
      },
      {
        action: 'update',
        file_path: 'commitspark/entries/existing.yaml',
        content: 'metadata:\n  type: A\ndata: {}\n',
        last_commit_id: 'parent123',
      },
      {
        action: 'delete',
        file_path: 'commitspark/entries/deleted.yaml',
        last_commit_id: 'parent123',
      },
    ])
  })

  it('should throw an error if pathEntryFolder does not end with a slash', () => {
    const pathEntryFolder = 'commitspark/entries'
    const entryDrafts: EntryDraft[] = []
    const existingIdMap = new Map<string, boolean>()
    const parentSha = 'abc'

    expect(() =>
      convertEntriesToActions(
        entryDrafts,
        existingIdMap,
        parentSha,
        pathEntryFolder,
      ),
    ).toThrow()
  })
})
