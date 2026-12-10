# One version number per release, tagged in store-infra

A release is a `store-infra` tag whose release file names the API and web images, so it covers backend, web and server files. Every installation gets every release in order, because migrations are only kept compatible with the release before, and the Installer looks after all of them, so one number says what a store runs. The app repos no longer version themselves.

Rejected: separate versions per app (matched up by hand for each store), the same tag pushed to all three repos (empty releases for the unchanged app, and server files tied on only by convention), and clients choosing when to update (old versions to support).

This supersedes the versioning part of [ADR 0001](0001-dev-branch-and-tag-versioning.md); its `dev` and `main` branch flow stands. Until the release process is built, ADR 0001 still describes how releases are cut.
