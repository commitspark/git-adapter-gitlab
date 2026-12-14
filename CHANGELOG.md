# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0-beta.5] - 2026-12-14

### Added

- Record field `author` of a commit draft as the author of the commit, so that the person who made a change is recorded
  even if they have no access to the GitLab project

### Changed

- Create commits with GitLab's REST API instead of the GraphQL mutation `commitCreate`, which cannot set the author of a
  commit
- Include the error message returned by GitLab in the message of the thrown `GitAdapterError`, so that callers can see
  why a request failed
- Declare `@commitspark/git-adapter` as peer dependency instead of dependency, so that a project installs a single copy
  shared with the Commitspark GraphQL API and incompatible versions fail at installation

### Fixed

- Fail a commit with `CONFLICT` instead of overwriting changes that another writer made to one of its entry files or to
  the schema file after `parentSha`, as described in step 2 of "Commit Precondition and Limitation" in the README;
  GitLab's GraphQL mutation `commitCreate` ignored `lastCommitId`, while the REST API checks `last_commit_id`

## [2.0.0-beta.4] - 2026-11-26

### Added

- Write field `schema` of a commit draft to the schema file in the same commit as the entries, so that schema and
  entries can be changed together

### Changed

- Resolve a name that is both a branch name and a tag name to the branch instead of to the tag, as required by the
  adapter contract, so that reads and commits through that name use the same branch
- Remove the HTTP response cache, which never served a cached response because GitLab marks its API responses as
  expired, so that results do not depend on GitLab's cache headers

### Fixed

- Report an unknown commit with error code `NOT_FOUND` instead of returning no entries or no schema, so that callers do
  not cache an empty state for a commit that is pushed later
- Report a missing schema file and entry files with invalid YAML or without a YAML mapping with
  `BAD_REPOSITORY_DATA`, a project or repository that cannot be read with `NOT_FOUND`, and failed requests with the
  error code of the HTTP status, e.g. `UNAUTHORIZED`, instead of unhandled errors, as required by the adapter contract
- Compare the parent commit with the head of the branch instead of a tag of the same name, so that such a tag causes
  no `CONFLICT` that a retry cannot resolve

## [2.0.0-beta.3] - 2026-11-11

### Added

- Support commit message bodies, so that commits can explain a change in more detail than the single-line message

### Changed

- Fail a commit with `CONFLICT` if the branch no longer points to `parentSha`, so that concurrent changes are not
  overwritten; as GitLab offers no atomic check, a short window remains (see README)
- Throw `GitAdapterError` with an error code instead of a plain `Error` when a commit fails or a ref has no commit

### Fixed

- Creating an entry that was created concurrently by another writer overwrote that entry instead of failing, and
  updating an entry that was deleted concurrently recreated it
- Return the commit a ref points to as its latest commit, instead of the last commit that changed files

## [2.0.0-beta.2] - 2026-10-14

### Changed

- Support entry IDs containing `/` as entries in subfolders of the entry folder, ignore hidden files and folders
  (name starting with `.`) and symbolic links in the entry folder, and reject invalid entry IDs with `BAD_REQUEST`
  before calling GitLab
- Publish separate type declarations for the ESM and CJS builds and reference them per condition in `exports` of
  `package.json`, so that TypeScript projects that import this package from ESM code with `moduleResolution` set to
  `node16` or `nodenext` receive correct types. Type declarations are no longer located in `dist/types`.
- Upgrade to @commitspark/git-adapter 2.0.0-beta.2

### Fixed

- Fix entries and blob contents beyond the first page of 100 results being ignored by reading all pages
- Fix all read queries being rejected by GitLab because the project path variable was declared as `String!` instead
  of `ID!`
- Fix retrieval of entry contents exceeding GitLab's query complexity limit by requesting at most 50 entries per query
- Fix ESM build failing to load with `ERR_MODULE_NOT_FOUND` due to a missing file extension in a relative import

## [2.0.0-beta.1] - 2026-09-24

### Changed

- Implement @commitspark/git-adapter interface with `getEntryHashes` and `getEntriesByIds` replacing `getEntries`
  so that callers only need to retrieve changed entries

## [0.22.0] - 2026-02-27

### Changed

- Upgrade to @commitspark/git-adapter 1.0.0

## [0.21.0] - 2026-02-26

### Changed

- Upgrade to @commitspark/git-adapter 0.30.0

## [0.20.1]

### Fixed

- Fix incorrect ESM build configuration leading to broken build output

## [0.20.0]

### Changed

- Upgrade to `@commitspark/git-adapter` 0.20.0 and simplify adapter instantiation

## [0.12.2] - 2025-09-16

### Changed

- Upgrade dependencies

## [0.12.1] - 2025-04-16

### Fixed

- Fix incorrect types export

### Changed

- Improve library exports

## [0.12.0] - 2025-04-13

### Changed

- Refactor library packaging to support ESM and CJS
- Clean up dependencies and relax version constraints

## [0.11.0] - 2024-08-30

### Changed

- Upgrade to `@commitspark/git-adapter` 0.13.0
- Update dependencies

## [0.10.0] - 2023-12-12

### Changed

- Add eslint
- Upgrade to `@commitspark/git-adapter` 0.10.0 with new default directories
- Reduce number of files included in NPM package

### Fixed

- Fix lint errors
- Switch to GraphQL query variables to prevent string escaping issues
- Fix build process to include only relevant files

## [0.9.0] - 2023-05-12

### Changed

- Rename organization

### Fixed

- Update `yaml` library to address [security advisory](https://github.com/advisories/GHSA-f9xv-q969-pqx4)

## [0.8.1] - 2023-04-28

### Fixed

- Remove package.lock development code pollution

## [0.8.0] - 2023-04-28

### Changed

- Replace constructor use with object literals to prevent polluting DTOs with prototype function
- Update to Git Adapter interface 0.7.0

## [0.7.2] - 2023-03-15

### Changed

- Remove dependency injection package to support bundling with webpack & co.

## [0.7.1] - 2023-03-12

### Changed

- Update dependencies

### Fixed

- Fixed inadvertent use of HTTP cache for some requests

## [0.7.0] - 2022-12-13

### Added

- Expose schema file path and entries folder path as repository options

### Changed

- Update adapter documentation in README

## [0.6.0] - 2022-11-01

### Changed

- Move NPM package to organization namespace
- Update to organization-based `git-adapter`

## [0.5.0] - 2022-10-25

### Changed

- Update to Git Adapter interface 0.4.0

## [0.4.0] - 2022-10-24

### Changed

- Drop NestJS in favor of awilix due to https://github.com/nestjs/nest/issues/9622

## [0.3.0] - 2022-10-05

### Fixed

- Fix errors exposed by strict types
- Fix NPM package content

## [0.2.0] - 2022-10-05

### Added

- Initial release
