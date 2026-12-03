import { ErrorCode } from '@commitspark/git-adapter'
import { parseEntry } from '../../../src/util/entry-factory.ts'

describe('parseEntry', () => {
  it('should return metadata and data of an entry file', () => {
    expect(
      parseEntry('a', 'metadata:\n  type: A\ndata:\n  field: value\n'),
    ).toEqual({ id: 'a', metadata: { type: 'A' }, data: { field: 'value' } })
  })

  it.each([
    ['invalid YAML', 'a: [\n', 'is no valid YAML'],
    [
      'YAML without a mapping',
      'just text\n',
      'does not contain a YAML mapping',
    ],
    ['a YAML list', '- a\n', 'does not contain a YAML mapping'],
    ['an empty file', '', 'does not contain a YAML mapping'],
  ])(
    'should throw BAD_REPOSITORY_DATA for an entry file with %s',
    (_description, fileContent, message) => {
      expect(() => parseEntry('a', fileContent)).toThrow(
        expect.objectContaining({
          code: ErrorCode.BAD_REPOSITORY_DATA,
          message: expect.stringContaining(
            `Entry file of entry "a" ${message}`,
          ),
        }),
      )
    },
  )
})
