# Changelog

## Unreleased

- A job cancelled before a runner took it no longer stops the next release.

- Check [localized store listings](docs/stores.md#localized-listings), sync Firefox and prepare Safari metadata and app icons.

- Resolve Firefox listing IDs for upload validation and identify the store step that failed.

- Export and verify a signed [Safari installer](docs/stores.md) before publishing.

- Submit [Chrome extensions](docs/stores.md) with a dedicated short-lived token on an approved GitHub dispatch.

- Check [Safari drafts](docs/stores.md) locally with a distribution key from pass.

- Check [Chrome Web Store status](docs/stores.md) with a short-lived read-only token.

- [Sign and deliver browser extensions](docs/stores.md) to Chrome, Firefox and Safari from a verified GitHub release.

- Find [quick answers](docs/help.md) or open a short GitHub form for help, bugs and feature requests.

## 1.0.0

First versioned release of ci-templates. Existing consumers can stay on their reviewed SHAs until their next planned update.

- Generate a pinned pull request, Nix or manual rehearsal workflow. Preview by default, write explicitly.
- Select local checks by path, reuse validated candidates and inspect runner and artifact limits.
- Compose desktop signing, Tauri releases, image publishing and browser package checks from 15 actions and local tools.
- Follow the [workflow diagrams](README.md#choose-a-workflow) and [upgrade guide](docs/versioning.md). Schema 1 and the legacy profile location remain supported.
