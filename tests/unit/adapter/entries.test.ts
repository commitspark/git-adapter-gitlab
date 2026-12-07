import { ErrorCode } from '@commitspark/git-adapter'
import {
  createCommit,
  getEntriesByIds,
  getEntryHashes,
  getLatestCommitHash,
  getSchema,
} from '../../../src/git-lab-adapter.ts'
import { GitLabRepositoryOptions } from '../../../src/index.ts'

describe('Entries', () => {
  const mockOptions: GitLabRepositoryOptions = {
    projectPath: 'group/project',
    token: 'test-token',
  }

  let mockFetch: jest.SpiedFunction<typeof fetch>

  const jsonResponse = (body: unknown, status = 200) =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }) as Response

  const postedBody = (callIndex: number) =>
    JSON.parse(mockFetch.mock.calls[callIndex][1]?.body as string) as Record<
      string,
      unknown
    >

  const treeResponse = (
    nodes: { path: string; sha: string; mode: string }[],
    endCursor: string | null = null,
  ) =>
    jsonResponse({
      data: {
        project: {
          repository: {
            commit: { sha: 'abc123' },
            tree: {
              blobs: {
                nodes,
                pageInfo: { hasNextPage: endCursor !== null, endCursor },
              },
            },
          },
        },
      },
    })

  const blobsResponse = (
    nodes: { path: string; rawBlob: string }[],
    endCursor: string | null = null,
  ) =>
    jsonResponse({
      data: {
        project: {
          repository: {
            commit: { sha: 'abc123' },
            blobs: {
              nodes,
              pageInfo: { hasNextPage: endCursor !== null, endCursor },
            },
          },
        },
      },
    })

  const postedVariables = (callIndex: number) =>
    postedBody(callIndex).variables as Record<string, unknown>

  beforeEach(() => {
    mockFetch = jest.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    mockFetch.mockRestore()
  })

  describe('getEntryHashes', () => {
    it('should list entry files in subfolders with their path as ID', async () => {
      mockFetch.mockResolvedValue(
        treeResponse([
          { path: 'commitspark/entries/a.yaml', sha: 'sha-a', mode: '100644' },
          {
            path: 'commitspark/entries/blog/2024/b.yaml',
            sha: 'sha-b',
            mode: '100644',
          },
          {
            path: 'commitspark/entries/README.md',
            sha: 'sha-r',
            mode: '100644',
          },
        ]),
      )

      await expect(getEntryHashes(mockOptions, 'abc123')).resolves.toEqual([
        { id: 'a', hash: 'sha-a' },
        { id: 'blog/2024/b', hash: 'sha-b' },
      ])
      expect(postedVariables(0)).toMatchObject({
        ref: 'abc123',
        path: 'commitspark/entries/',
        after: null,
      })
      expect(postedBody(0).query).toContain('recursive: true')
    })

    it('should ignore hidden files and folders and symbolic links', async () => {
      mockFetch.mockResolvedValue(
        treeResponse([
          { path: 'commitspark/entries/.a.yaml', sha: 'sha-a', mode: '100644' },
          { path: 'commitspark/entries/.yaml', sha: 'sha-e', mode: '100644' },
          {
            path: 'commitspark/entries/.hidden/b.yaml',
            sha: 'sha-b',
            mode: '100644',
          },
          {
            path: 'commitspark/entries/folder/.hidden/c.yaml',
            sha: 'sha-c',
            mode: '100644',
          },
          {
            path: 'commitspark/entries/link.yaml',
            sha: 'sha-l',
            mode: '120000',
          },
          {
            path: 'commitspark/entries/folder/d.yaml',
            sha: 'sha-d',
            mode: '100755',
          },
        ]),
      )

      await expect(getEntryHashes(mockOptions, 'abc123')).resolves.toEqual([
        { id: 'folder/d', hash: 'sha-d' },
      ])
    })

    it('should retrieve all pages of the tree', async () => {
      mockFetch
        .mockResolvedValueOnce(
          treeResponse(
            [
              {
                path: 'commitspark/entries/a.yaml',
                sha: 'sha-a',
                mode: '100644',
              },
            ],
            'cursor-1',
          ),
        )
        .mockResolvedValueOnce(
          treeResponse([
            {
              path: 'commitspark/entries/b.yaml',
              sha: 'sha-b',
              mode: '100644',
            },
          ]),
        )

      await expect(getEntryHashes(mockOptions, 'abc123')).resolves.toEqual([
        { id: 'a', hash: 'sha-a' },
        { id: 'b', hash: 'sha-b' },
      ])
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(postedVariables(1)).toMatchObject({ after: 'cursor-1' })
    })
  })

  describe('getEntriesByIds', () => {
    it('should retrieve entries in subfolders', async () => {
      mockFetch.mockResolvedValue(
        blobsResponse([
          {
            path: 'commitspark/entries/blog/a.yaml',
            rawBlob: 'metadata:\n  type: A\ndata:\n  field: value\n',
          },
        ]),
      )

      await expect(
        getEntriesByIds(mockOptions, 'abc123', ['blog/a', 'missing']),
      ).resolves.toEqual([
        { id: 'blog/a', metadata: { type: 'A' }, data: { field: 'value' } },
      ])
      expect(postedVariables(0)).toMatchObject({
        ref: 'abc123',
        paths: [
          'commitspark/entries/blog/a.yaml',
          'commitspark/entries/missing.yaml',
        ],
      })
    })

    it('should request blobs in batches', async () => {
      mockFetch.mockResolvedValue(blobsResponse([]))
      const ids = Array.from({ length: 150 }, (_, index) => `id-${index}`)

      await getEntriesByIds(mockOptions, 'abc123', ids)

      expect(mockFetch).toHaveBeenCalledTimes(3)
      expect(postedVariables(0).paths).toHaveLength(50)
      expect(postedVariables(1).paths).toHaveLength(50)
      expect(postedVariables(2).paths).toHaveLength(50)
    })

    it('should not query GitLab when no entries are requested', async () => {
      await expect(getEntriesByIds(mockOptions, 'abc123', [])).resolves.toEqual(
        [],
      )
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it.each([['../schema/schema'], ['.hidden'], ['folder//a']])(
      'should reject invalid entry ID %s without querying GitLab',
      async (id) => {
        await expect(
          getEntriesByIds(mockOptions, 'abc123', [id]),
        ).rejects.toMatchObject({ code: ErrorCode.BAD_REQUEST })
        expect(mockFetch).not.toHaveBeenCalled()
      },
    )
  })

  describe('getSchema', () => {
    it('should retrieve the schema file', async () => {
      mockFetch.mockResolvedValue(
        blobsResponse([
          {
            path: 'commitspark/schema/schema.graphql',
            rawBlob: 'type A { id: ID! }',
          },
        ]),
      )

      await expect(getSchema(mockOptions, 'abc123')).resolves.toBe(
        'type A { id: ID! }',
      )
    })
  })

  const headResponse = (sha: string | null) =>
    jsonResponse({
      data: {
        project: {
          repository: { commit: sha === null ? null : { sha: sha } },
        },
      },
    })

  const commitResponse = (sha: string) => jsonResponse({ id: sha }, 201)

  const commitRejection = (status: number, message: unknown) =>
    jsonResponse({ message }, status)

  const postedCommit = (callIndex: number) => ({
    url: mockFetch.mock.calls[callIndex][0],
    body: postedBody(callIndex),
  })

  describe('getLatestCommitHash', () => {
    it('should return the commit the ref points to', async () => {
      mockFetch.mockResolvedValue(headResponse('head123'))

      await expect(getLatestCommitHash(mockOptions, 'main')).resolves.toBe(
        'head123',
      )
      expect(postedBody(0).query).toContain('commit(ref: $ref)')
      expect(postedVariables(0)).toMatchObject({ ref: 'main' })
    })

    it('should resolve a name used by both a branch and a tag to the branch', async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({
          data: {
            project: {
              repository: {
                branch: { sha: 'branch-commit' },
                commit: { sha: 'tag-commit' },
              },
            },
          },
        }),
      )

      await expect(getLatestCommitHash(mockOptions, 'same')).resolves.toBe(
        'branch-commit',
      )
      expect(postedVariables(0)).toMatchObject({
        ref: 'same',
        branchRef: 'refs/heads/same',
      })
    })

    it('should throw GitAdapterError with NOT_FOUND when the ref does not exist', async () => {
      mockFetch.mockResolvedValue(headResponse(null))

      await expect(
        getLatestCommitHash(mockOptions, 'missing'),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND })
    })
  })

  describe('createCommit', () => {
    const commitDraft = {
      ref: 'main',
      parentSha: 'parent123',
      message: 'test',
      entries: [
        {
          id: 'existing',
          metadata: { type: 'A' },
          data: {},
          deletion: false,
        },
        { id: 'new', metadata: { type: 'A' }, data: {}, deletion: false },
        { id: 'deleted', metadata: { type: 'A' }, data: {}, deletion: true },
      ],
    }

    const parentTreeResponse = () =>
      treeResponse([
        {
          path: 'commitspark/entries/existing.yaml',
          sha: 'sha-1',
          mode: '100644',
        },
        {
          path: 'commitspark/entries/deleted.yaml',
          sha: 'sha-2',
          mode: '100644',
        },
      ])

    it('should commit with actions based on the parent commit and guard changed files by the parent commit', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(commitResponse('new123'))

      await expect(createCommit(mockOptions, commitDraft)).resolves.toEqual({
        commitHash: 'new123',
      })

      // the head is resolved as branch, also if a tag has the same name
      expect(postedVariables(0)).toMatchObject({ ref: 'refs/heads/main' })
      expect(postedVariables(1)).toMatchObject({ ref: 'parent123' })
      const { url, body } = postedCommit(2)
      expect(url).toBe(
        'https://gitlab.com/api/v4/projects/group%2Fproject/repository/commits',
      )
      expect(body).toEqual({
        branch: 'main',
        commit_message: 'test',
        actions: [
          {
            action: 'update',
            file_path: 'commitspark/entries/existing.yaml',
            content: expect.any(String),
            last_commit_id: 'parent123',
          },
          {
            action: 'create',
            file_path: 'commitspark/entries/new.yaml',
            content: expect.any(String),
          },
          {
            action: 'delete',
            file_path: 'commitspark/entries/deleted.yaml',
            last_commit_id: 'parent123',
          },
        ],
      })
      expect(mockFetch.mock.calls[2][1]).toMatchObject({
        method: 'POST',
        headers: {
          authorization: 'Bearer test-token',
          'content-type': 'application/json',
        },
      })
    })

    it.each([
      ['without body', undefined, 'test'],
      ['with body', 'Change details', 'test\n\nChange details'],
    ])(
      'should commit the message of a commit draft %s, separating the body with a blank line',
      async (_description, body, expectedMessage) => {
        mockFetch
          .mockResolvedValueOnce(headResponse('parent123'))
          .mockResolvedValueOnce(parentTreeResponse())
          .mockResolvedValueOnce(commitResponse('new123'))

        await createCommit(mockOptions, {
          ...commitDraft,
          body,
        })

        expect(postedCommit(2).body).toMatchObject({
          commit_message: expectedMessage,
        })
      },
    )

    it('should update the schema file with the schema of a commit draft, guarded by the parent commit', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(commitResponse('new123'))

      await createCommit(mockOptions, {
        ...commitDraft,
        entries: [],
        schema: 'type Query { a: String }',
      })

      expect(postedCommit(2).body).toMatchObject({
        actions: [
          {
            action: 'update',
            content: 'type Query { a: String }',
            file_path: 'commitspark/schema/schema.graphql',
            last_commit_id: 'parent123',
          },
        ],
      })
    })

    it('should set the author of a commit draft as author of the commit', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(commitResponse('new123'))

      await createCommit(mockOptions, {
        ...commitDraft,
        body: 'Details',
        author: { name: 'Jane Doe', email: 'jane@example.com' },
      })

      expect(postedCommit(2).body).toMatchObject({
        commit_message: 'test\n\nDetails',
        author_name: 'Jane Doe',
        author_email: 'jane@example.com',
      })
    })

    it('should throw GitAdapterError with CONFLICT without committing when the branch has moved', async () => {
      mockFetch.mockResolvedValueOnce(headResponse('concurrent'))

      await expect(
        createCommit(mockOptions, commitDraft),
      ).rejects.toMatchObject({ code: ErrorCode.CONFLICT })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('should throw GitAdapterError with CONFLICT when GitLab rejects the commit and the branch has moved', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(
          commitRejection(
            400,
            'The file has changed since you started editing it: commitspark/entries/existing.yaml',
          ),
        )
        .mockResolvedValueOnce(headResponse('concurrent'))

      await expect(
        createCommit(mockOptions, commitDraft),
      ).rejects.toMatchObject({ code: ErrorCode.CONFLICT })
    })

    it('should throw GitAdapterError with BAD_REQUEST when GitLab rejects the commit and the branch has not moved', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(
          commitRejection(400, 'You must provide a commit message'),
        )
        .mockResolvedValueOnce(headResponse('parent123'))

      await expect(
        createCommit(mockOptions, commitDraft),
      ).rejects.toMatchObject({
        code: ErrorCode.BAD_REQUEST,
        message: expect.stringContaining('You must provide a commit message'),
      })
    })

    it('should throw the error of the rejected commit when checking the branch afterwards fails', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(
          commitRejection(400, 'A file with this name already exists'),
        )
        .mockRejectedValueOnce(new Error('Network error'))

      await expect(
        createCommit(mockOptions, commitDraft),
      ).rejects.toMatchObject({
        code: ErrorCode.BAD_REQUEST,
        message: expect.stringContaining(
          'A file with this name already exists',
        ),
      })
    })

    it('should include errors about invalid parameters returned by GitLab in the error message', async () => {
      mockFetch
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(
          jsonResponse({ error: 'author_email is invalid' }, 400),
        )
        .mockResolvedValueOnce(headResponse('parent123'))

      await expect(
        createCommit(mockOptions, commitDraft),
      ).rejects.toMatchObject({
        code: ErrorCode.BAD_REQUEST,
        message: expect.stringContaining('author_email is invalid'),
      })
    })

    it.each([
      [
        'a request without response',
        () => Promise.reject(new TypeError('fetch failed')),
      ],
      [
        'a server error',
        async () => commitRejection(500, '500 Internal Server Error'),
      ],
      [
        'a forbidden request',
        async () => commitRejection(403, '403 Forbidden'),
      ],
    ])(
      'should throw the error unchanged without checking the branch for %s, as the commit may have been created',
      async (_description, commitOutcome) => {
        mockFetch
          .mockResolvedValueOnce(headResponse('parent123'))
          .mockResolvedValueOnce(parentTreeResponse())
          .mockImplementationOnce(commitOutcome)
          .mockResolvedValueOnce(headResponse('own-new-commit'))

        await expect(
          createCommit(mockOptions, commitDraft),
        ).rejects.not.toMatchObject({ code: ErrorCode.CONFLICT })
        expect(mockFetch).toHaveBeenCalledTimes(3)
      },
    )

    it('should reject invalid entry IDs without calling GitLab', async () => {
      await expect(
        createCommit(mockOptions, {
          ref: 'main',
          parentSha: 'abc123',
          message: 'test',
          entries: [
            {
              id: '../schema/schema',
              metadata: { type: 'A' },
              data: null,
              deletion: false,
            },
          ],
        }),
      ).rejects.toMatchObject({ code: ErrorCode.BAD_REQUEST })
      expect(mockFetch).not.toHaveBeenCalled()
    })
  })

  describe('error reporting', () => {
    const repositoryResponse = (repository: unknown) =>
      jsonResponse({ data: { project: { repository } } })

    it('should report an unknown commit as not found when listing entries', async () => {
      mockFetch.mockResolvedValue(
        repositoryResponse({
          commit: null,
          tree: {
            blobs: {
              nodes: [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        }),
      )

      await expect(getEntryHashes(mockOptions, 'abc123')).rejects.toMatchObject(
        { code: ErrorCode.NOT_FOUND },
      )
    })

    it('should list no entries if the entry folder does not exist', async () => {
      mockFetch.mockResolvedValue(
        repositoryResponse({ commit: { sha: 'abc123' }, tree: null }),
      )

      await expect(getEntryHashes(mockOptions, 'abc123')).resolves.toEqual([])
    })

    it.each([
      ['getEntriesByIds', () => getEntriesByIds(mockOptions, 'abc123', ['a'])],
      ['getSchema', () => getSchema(mockOptions, 'abc123')],
    ])(
      'should report an unknown commit as not found in %s',
      async (_name, call) => {
        mockFetch.mockResolvedValue(
          repositoryResponse({
            commit: null,
            blobs: {
              nodes: [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          }),
        )

        await expect(call()).rejects.toMatchObject({
          code: ErrorCode.NOT_FOUND,
          message:
            'Commit "abc123" not found in GitLab project "group/project"',
        })
      },
    )

    it('should report a missing schema file as invalid repository data', async () => {
      mockFetch.mockResolvedValue(blobsResponse([]))

      await expect(getSchema(mockOptions, 'abc123')).rejects.toMatchObject({
        code: ErrorCode.BAD_REPOSITORY_DATA,
      })
    })

    it.each([
      ['a missing project', { data: { project: null } }],
      [
        'a repository that cannot be read',
        { data: { project: { repository: null } } },
      ],
    ])('should report %s as not found', async (_description, response) => {
      mockFetch.mockResolvedValue(jsonResponse(response))

      await expect(getEntryHashes(mockOptions, 'abc123')).rejects.toMatchObject(
        { code: ErrorCode.NOT_FOUND },
      )
      await expect(
        getLatestCommitHash(mockOptions, 'main'),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND })
    })

    it.each([
      [401, ErrorCode.UNAUTHORIZED],
      [403, ErrorCode.FORBIDDEN],
      [429, ErrorCode.TOO_MANY_REQUESTS],
      [500, ErrorCode.INTERNAL_ERROR],
    ])(
      'should report a request failing with status %s with code %s',
      async (status, code) => {
        mockFetch.mockResolvedValue(jsonResponse(undefined, status))

        await expect(
          getEntriesByIds(mockOptions, 'abc123', ['a']),
        ).rejects.toMatchObject({ code })
      },
    )

    it('should report a failed request with a response that is not JSON', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.reject(new SyntaxError('Unexpected token <')),
      } as Response)

      await expect(
        getEntriesByIds(mockOptions, 'abc123', ['a']),
      ).rejects.toMatchObject({
        code: ErrorCode.INTERNAL_ERROR,
        message: 'GitLab request failed with status 502',
      })
    })

    // the parsing of entry files is covered by the unit tests of parseEntry()
    it('should report an unreadable entry file as invalid repository data', async () => {
      mockFetch.mockResolvedValue(
        blobsResponse([
          { path: 'commitspark/entries/a.yaml', rawBlob: 'a: [\n' },
        ]),
      )

      await expect(
        getEntriesByIds(mockOptions, 'abc123', ['a']),
      ).rejects.toMatchObject({ code: ErrorCode.BAD_REPOSITORY_DATA })
    })
  })
})
