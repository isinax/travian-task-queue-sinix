# Changelog

## [2.9.0] - 2026-12-27

### Fixed
- Corrected village-slot detection on `/building` pages by reading `inslot` instead of the building `id`.
- Corrected direct navigation to a building in its target village.

### Changed
- Building-upgrade tasks now request exactly one upgrade and no longer depend on `levelFrom` / `levelTo` tracking.
- Task creation no longer requires a readable current building level.
- A task is removed only after the game's building-upgrade request is accepted.

### Safety
- Rejected or uncertain upgrade requests are marked for manual confirmation.
- Automatic retry is disabled for uncertain requests to avoid accidentally submitting a duplicate upgrade.
- Legacy tasks in an ambiguous in-flight state are migrated to manual confirmation.

### Validation
- JavaScript syntax check passed with `node --check`.
- Live-server behavior has not yet been independently verified across Travian servers.

## [2.8.8] and earlier

See the repository's commit history for earlier changes.
