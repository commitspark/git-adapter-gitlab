import { AxiosError, AxiosInstance, AxiosResponse } from 'axios'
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

  let mockAxiosInstance: jest.Mocked<AxiosInstance>

  const treeResponse = (
    nodes: { path: string; sha: string; mode: string }[],
    endCursor: string | null = null,
  ) =>
    ({
      data: {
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
      },
    }) as Partial<AxiosResponse> as AxiosResponse

  const blobsResponse = (
    nodes: { path: string; rawBlob: string }[],
    endCursor: string | null = null,
  ) =>
    ({
      data: {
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
      },
    }) as Partial<AxiosResponse> as AxiosResponse

  const postedVariables = (callIndex: number) =>
    (
      mockAxiosInstance.post.mock.calls[callIndex][1] as {
        variables: Record<string, unknown>
      }
    ).variables

  beforeEach(() => {
    mockAxiosInstance = {
      post: jest.fn(),
    } as unknown as jest.Mocked<AxiosInstance>
  })

  describe('getEntryHashes', () => {
    it('should list entry files in subfolders with their path as ID', async () => {
      mockAxiosInstance.post.mockResolvedValue(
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

      await expect(
        getEntryHashes(mockOptions, mockAxiosInstance, 'abc123'),
      ).resolves.toEqual([
        { id: 'a', hash: 'sha-a' },
        { id: 'blog/2024/b', hash: 'sha-b' },
      ])
      expect(postedVariables(0)).toMatchObject({
        ref: 'abc123',
        path: 'commitspark/entries/',
        after: null,
      })
      expect(
        (mockAxiosInstance.post.mock.calls[0][1] as { query: string }).query,
      ).toContain('recursive: true')
    })

    it('should ignore hidden files and folders and symbolic links', async () => {
      mockAxiosInstance.post.mockResolvedValue(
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

      await expect(
        getEntryHashes(mockOptions, mockAxiosInstance, 'abc123'),
      ).resolves.toEqual([{ id: 'folder/d', hash: 'sha-d' }])
    })

    it('should retrieve all pages of the tree', async () => {
      mockAxiosInstance.post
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

      await expect(
        getEntryHashes(mockOptions, mockAxiosInstance, 'abc123'),
      ).resolves.toEqual([
        { id: 'a', hash: 'sha-a' },
        { id: 'b', hash: 'sha-b' },
      ])
      expect(mockAxiosInstance.post).toHaveBeenCalledTimes(2)
      expect(postedVariables(1)).toMatchObject({ after: 'cursor-1' })
    })
  })

  describe('getEntriesByIds', () => {
    it('should retrieve entries in subfolders', async () => {
      mockAxiosInstance.post.mockResolvedValue(
        blobsResponse([
          {
            path: 'commitspark/entries/blog/a.yaml',
            rawBlob: 'metadata:\n  type: A\ndata:\n  field: value\n',
          },
        ]),
      )

      await expect(
        getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', [
          'blog/a',
          'missing',
        ]),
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
      mockAxiosInstance.post.mockResolvedValue(blobsResponse([]))
      const ids = Array.from({ length: 150 }, (_, index) => `id-${index}`)

      await getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', ids)

      expect(mockAxiosInstance.post).toHaveBeenCalledTimes(3)
      expect(postedVariables(0).paths).toHaveLength(50)
      expect(postedVariables(1).paths).toHaveLength(50)
      expect(postedVariables(2).paths).toHaveLength(50)
    })

    it('should not query GitLab when no entries are requested', async () => {
      await expect(
        getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', []),
      ).resolves.toEqual([])
      expect(mockAxiosInstance.post).not.toHaveBeenCalled()
    })

    it.each([['../schema/schema'], ['.hidden'], ['folder//a']])(
      'should reject invalid entry ID %s without querying GitLab',
      async (id) => {
        await expect(
          getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', [id]),
        ).rejects.toMatchObject({ code: ErrorCode.BAD_REQUEST })
        expect(mockAxiosInstance.post).not.toHaveBeenCalled()
      },
    )
  })

  describe('getSchema', () => {
    it('should retrieve the schema file', async () => {
      mockAxiosInstance.post.mockResolvedValue(
        blobsResponse([
          {
            path: 'commitspark/schema/schema.graphql',
            rawBlob: 'type A { id: ID! }',
          },
        ]),
      )

      await expect(
        getSchema(mockOptions, mockAxiosInstance, 'abc123'),
      ).resolves.toBe('type A { id: ID! }')
    })
  })

  const headResponse = (sha: string | null) =>
    ({
      data: {
        data: {
          project: {
            repository: { commit: sha === null ? null : { sha: sha } },
          },
        },
      },
    }) as Partial<AxiosResponse> as AxiosResponse

  const commitResponse = (sha: string) =>
    ({ data: { id: sha } }) as Partial<AxiosResponse> as AxiosResponse

  const commitRejection = (status: number, message: unknown) => {
    const error = new AxiosError(`Request failed with status code ${status}`)
    error.response = {
      status,
      data: { message },
    } as Partial<AxiosResponse> as AxiosResponse
    return error
  }

  const postedCommit = (callIndex: number) => {
    const [url, body] = mockAxiosInstance.post.mock.calls[callIndex]
    return { url, body: body as Record<string, unknown> }
  }

  describe('getLatestCommitHash', () => {
    it('should return the commit the ref points to', async () => {
      mockAxiosInstance.post.mockResolvedValue(headResponse('head123'))

      await expect(
        getLatestCommitHash(mockOptions, mockAxiosInstance, 'main'),
      ).resolves.toBe('head123')
      const request = mockAxiosInstance.post.mock.calls[0][1] as {
        query: string
      }
      expect(request.query).toContain('commit(ref: $ref)')
      expect(postedVariables(0)).toMatchObject({ ref: 'main' })
    })

    it('should resolve a name used by both a branch and a tag to the branch', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: {
          data: {
            project: {
              repository: {
                branch: { sha: 'branch-commit' },
                commit: { sha: 'tag-commit' },
              },
            },
          },
        },
      } as Partial<AxiosResponse> as AxiosResponse)

      await expect(
        getLatestCommitHash(mockOptions, mockAxiosInstance, 'same'),
      ).resolves.toBe('branch-commit')
      expect(postedVariables(0)).toMatchObject({
        ref: 'same',
        branchRef: 'refs/heads/same',
      })
    })

    it('should throw GitAdapterError with NOT_FOUND when the ref does not exist', async () => {
      mockAxiosInstance.post.mockResolvedValue(headResponse(null))

      await expect(
        getLatestCommitHash(mockOptions, mockAxiosInstance, 'missing'),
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
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(commitResponse('new123'))

      await expect(
        createCommit(mockOptions, mockAxiosInstance, commitDraft),
      ).resolves.toEqual({ commitHash: 'new123' })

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
      expect(mockAxiosInstance.post.mock.calls[2][2]).toEqual({
        headers: { authorization: 'Bearer test-token' },
      })
    })

    it.each([
      ['without body', undefined, 'test'],
      ['with body', 'Change details', 'test\n\nChange details'],
    ])(
      'should commit the message of a commit draft %s, separating the body with a blank line',
      async (_description, body, expectedMessage) => {
        mockAxiosInstance.post
          .mockResolvedValueOnce(headResponse('parent123'))
          .mockResolvedValueOnce(parentTreeResponse())
          .mockResolvedValueOnce(commitResponse('new123'))

        await createCommit(mockOptions, mockAxiosInstance, {
          ...commitDraft,
          body,
        })

        expect(postedCommit(2).body).toMatchObject({
          commit_message: expectedMessage,
        })
      },
    )

    it('should update the schema file with the schema of a commit draft, guarded by the parent commit', async () => {
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(commitResponse('new123'))

      await createCommit(mockOptions, mockAxiosInstance, {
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
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockResolvedValueOnce(commitResponse('new123'))

      await createCommit(mockOptions, mockAxiosInstance, {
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

    it('should throw GitAdapterError with BAD_REQUEST without calling GitLab for an invalid author', async () => {
      await expect(
        createCommit(mockOptions, mockAxiosInstance, {
          ...commitDraft,
          author: { name: 'Jane', email: '' },
        }),
      ).rejects.toMatchObject({ code: ErrorCode.BAD_REQUEST })
      expect(mockAxiosInstance.post).not.toHaveBeenCalled()
    })

    it('should throw GitAdapterError with CONFLICT without committing when the branch has moved', async () => {
      mockAxiosInstance.post.mockResolvedValueOnce(headResponse('concurrent'))

      await expect(
        createCommit(mockOptions, mockAxiosInstance, commitDraft),
      ).rejects.toMatchObject({ code: ErrorCode.CONFLICT })
      expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1)
    })

    it('should throw GitAdapterError with CONFLICT when GitLab rejects the commit and the branch has moved', async () => {
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockRejectedValueOnce(
          commitRejection(
            400,
            'The file has changed since you started editing it: commitspark/entries/existing.yaml',
          ),
        )
        .mockResolvedValueOnce(headResponse('concurrent'))

      await expect(
        createCommit(mockOptions, mockAxiosInstance, commitDraft),
      ).rejects.toMatchObject({ code: ErrorCode.CONFLICT })
    })

    it('should throw GitAdapterError with BAD_REQUEST when GitLab rejects the commit and the branch has not moved', async () => {
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockRejectedValueOnce(
          commitRejection(400, 'You must provide a commit message'),
        )
        .mockResolvedValueOnce(headResponse('parent123'))

      await expect(
        createCommit(mockOptions, mockAxiosInstance, commitDraft),
      ).rejects.toMatchObject({
        code: ErrorCode.BAD_REQUEST,
        message: expect.stringContaining('You must provide a commit message'),
      })
    })

    it('should throw the error of the rejected commit when checking the branch afterwards fails', async () => {
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockRejectedValueOnce(
          commitRejection(400, 'A file with this name already exists'),
        )
        .mockRejectedValueOnce(new Error('Network error'))

      await expect(
        createCommit(mockOptions, mockAxiosInstance, commitDraft),
      ).rejects.toMatchObject({
        code: ErrorCode.BAD_REQUEST,
        message: expect.stringContaining(
          'A file with this name already exists',
        ),
      })
    })

    it('should include errors about invalid parameters returned by GitLab in the error message', async () => {
      const rejection = new AxiosError('Request failed with status code 400')
      rejection.response = {
        status: 400,
        data: { error: 'author_email is invalid' },
      } as Partial<AxiosResponse> as AxiosResponse
      mockAxiosInstance.post
        .mockResolvedValueOnce(headResponse('parent123'))
        .mockResolvedValueOnce(parentTreeResponse())
        .mockRejectedValueOnce(rejection)
        .mockResolvedValueOnce(headResponse('parent123'))

      await expect(
        createCommit(mockOptions, mockAxiosInstance, commitDraft),
      ).rejects.toMatchObject({
        code: ErrorCode.BAD_REQUEST,
        message: expect.stringContaining('author_email is invalid'),
      })
    })

    it.each([
      ['a request without response', new AxiosError('timeout of 0ms exceeded')],
      ['a server error', commitRejection(500, '500 Internal Server Error')],
      ['a forbidden request', commitRejection(403, '403 Forbidden')],
    ])(
      'should throw the error unchanged without checking the branch for %s, as the commit may have been created',
      async (_description, rejection) => {
        mockAxiosInstance.post
          .mockResolvedValueOnce(headResponse('parent123'))
          .mockResolvedValueOnce(parentTreeResponse())
          .mockRejectedValueOnce(rejection)
          .mockResolvedValueOnce(headResponse('own-new-commit'))

        await expect(
          createCommit(mockOptions, mockAxiosInstance, commitDraft),
        ).rejects.not.toMatchObject({ code: ErrorCode.CONFLICT })
        expect(mockAxiosInstance.post).toHaveBeenCalledTimes(3)
      },
    )

    it('should reject invalid entry IDs without calling GitLab', async () => {
      await expect(
        createCommit(mockOptions, mockAxiosInstance, {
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
      expect(mockAxiosInstance.post).not.toHaveBeenCalled()
    })
  })

  describe('error reporting', () => {
    const repositoryResponse = (repository: unknown) =>
      ({
        data: { data: { project: { repository } } },
      }) as Partial<AxiosResponse> as AxiosResponse

    it('should report an unknown commit as not found when listing entries', async () => {
      mockAxiosInstance.post.mockResolvedValue(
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

      await expect(
        getEntryHashes(mockOptions, mockAxiosInstance, 'abc123'),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND })
    })

    it('should list no entries if the entry folder does not exist', async () => {
      mockAxiosInstance.post.mockResolvedValue(
        repositoryResponse({ commit: { sha: 'abc123' }, tree: null }),
      )

      await expect(
        getEntryHashes(mockOptions, mockAxiosInstance, 'abc123'),
      ).resolves.toEqual([])
    })

    it.each([
      [
        'getEntriesByIds',
        () => getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', ['a']),
      ],
      ['getSchema', () => getSchema(mockOptions, mockAxiosInstance, 'abc123')],
    ])(
      'should report an unknown commit as not found in %s',
      async (_name, call) => {
        mockAxiosInstance.post.mockResolvedValue(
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
      mockAxiosInstance.post.mockResolvedValue(blobsResponse([]))

      await expect(
        getSchema(mockOptions, mockAxiosInstance, 'abc123'),
      ).rejects.toMatchObject({ code: ErrorCode.BAD_REPOSITORY_DATA })
    })

    it.each([
      ['a missing project', { data: { data: { project: null } } }],
      [
        'a repository that cannot be read',
        { data: { data: { project: { repository: null } } } },
      ],
    ])('should report %s as not found', async (_description, response) => {
      mockAxiosInstance.post.mockResolvedValue(
        response as Partial<AxiosResponse> as AxiosResponse,
      )

      await expect(
        getEntryHashes(mockOptions, mockAxiosInstance, 'abc123'),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND })
      await expect(
        getLatestCommitHash(mockOptions, mockAxiosInstance, 'main'),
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
        const axiosError = new AxiosError(`Status ${status}`)
        axiosError.response = {
          status,
        } as Partial<AxiosResponse> as AxiosResponse
        mockAxiosInstance.post.mockRejectedValue(axiosError)

        await expect(
          getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', ['a']),
        ).rejects.toMatchObject({ code })
      },
    )

    it.each([
      ['invalid YAML', 'a: [\n', 'is no valid YAML'],
      [
        'YAML without a mapping',
        'just text\n',
        'does not contain a YAML mapping',
      ],
      ['an empty file', '', 'does not contain a YAML mapping'],
    ])(
      'should report an entry file with %s as invalid repository data',
      async (_description, rawBlob, message) => {
        mockAxiosInstance.post.mockResolvedValue(
          blobsResponse([{ path: 'commitspark/entries/a.yaml', rawBlob }]),
        )

        await expect(
          getEntriesByIds(mockOptions, mockAxiosInstance, 'abc123', ['a']),
        ).rejects.toMatchObject({
          code: ErrorCode.BAD_REPOSITORY_DATA,
          message: expect.stringContaining(
            `Entry file of entry "a" ${message}`,
          ),
        })
      },
    )
  })
})
