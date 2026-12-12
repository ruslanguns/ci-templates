[← Workflows](../README.md#choose-a-workflow) / [Action reference](actions.md)

# Images and browser packages

Choose the path that matches the artifact you can verify. The image publish steps below **write to a registry**. Use only in an approved release job. Replace the example owner, tag and registry with your own repository, reviewed commit SHA and registry.

```mermaid
flowchart TD
  A["Approved source"] --> B["Single platform"]
  B --> C["Build and smoke-test by ID"]
  C --> D["Record inventory"]
  D --> E["Push and verify digest"]
  A --> F["Multiple platforms"]
  F --> G["Check target platforms and tags"]
  G --> H["Buildx builds and pushes"]
  H --> I["Verify each published platform"]
```

## Single-image smoke and publish

Check out the tested commit and authenticate to the registry in the consumer workflow. This example assumes a Linux x64 runner and an image that supports `--version`.

`build-image` requires a full 40-character `GITHUB_SHA` that matches `git rev-parse HEAD`. It builds `IMAGE:vVERSION`, labels it with the source, revision and version, and emits `id` and `reference`. The `id` is the immutable local image ID to pass to tests and publication. With `reuse: true`, an existing tag may be pulled and checked instead of rebuilt. The action still verifies its revision label.

```yaml
- uses: example/ci-templates/build-image@v1.0.0
  id: image
  with:
    image: registry.example.invalid/example/app
    version: 1.2.3
    dockerfile: Dockerfile
    context: .

- name: Smoke test the exact image
  run: docker run --rm "${{ steps.image.outputs.id }}" --version

- uses: example/ci-templates/evidence@v1.0.0
  with:
    image-id: ${{ steps.image.outputs.id }}
    output: inventory

- uses: example/ci-templates/publish-image@v1.0.0
  id: published
  with:
    reference: ${{ steps.image.outputs.reference }}
    id: ${{ steps.image.outputs.id }}
    revision: ${{ github.sha }}
```

The publisher first verifies the local tag still has the tested ID and revision. It pushes only when the tag is absent, pulls the tag once, reads its registry digest, and verifies that digest points to the same image. Its useful result is an immutable reference such as:

```text
Verified registry.example.invalid/example/app@sha256:<64-hex-digest>
```

The [inventory](../evidence/README.md) contains a local CycloneDX report and unsigned provenance. Keep the digest in the release evidence and consume the `reference` output for later immutable steps. Do not retry a mismatch without inspecting the image and repeating the smoke test.

### Multi-platform images

The single-image path uses the runner's local Docker engine and one image ID. `multiarch-image` instead logs into a registry, derives tags and labels, and builds/pushes a manifest for its `platforms` input (default `linux/amd64,linux/arm64`). It has no local smoke-test ID handoff. Select it only when the consumer has explicitly approved registry credentials, platform coverage and tag rules.

```yaml
- uses: example/ci-templates/multiarch-image@v1.0.0
  with:
    registry: registry.example.invalid
    images: registry.example.invalid/example/app
    tags: type=raw,value=v1.2.3
    platforms: linux/amd64,linux/arm64
    username: ${{ secrets.REGISTRY_USER }}
    password: ${{ secrets.REGISTRY_TOKEN }}
```

## WebExtension ZIP handoff

```mermaid
flowchart LR
  A["Chrome ZIP"] --> C["Validate files, versions and limits"]
  B["Firefox ZIP"] --> C
  C --> D["SHA-256 list"]
  D --> E["Sign and submit originals"]
```

Run `webextension` on Linux before signing. It does not extract or execute package contents. For each ZIP it checks the exact manifest version, manifest format (v2 or v3), referenced resources, safe/non-duplicate entries, ZIP checksums, expanded and combined size limits, and optional browser-specific settings. It writes a sorted SHA-256 list to a temporary output file. Keep the original ZIPs.

```yaml
- uses: example/ci-templates/webextension@v1.0.0
  id: extension
  with:
    version: 1.2.3
    max-mib: 8
    packages: >-
      {"chrome":{"file":"dist/chrome.zip"},
       "firefox":{"file":"dist/firefox.zip","settings":"gecko"}}
- name: Inspect the checksum list before signing
  run: cat "${{ steps.extension.outputs.checksums }}"
```

From the consumer with the library checked out next to it, run the same check locally.

```sh
python3 ../ci-templates/webextension/verify.py --version 1.2.3 --max-mib 8 \
  --packages '{"chrome":{"file":"dist/chrome.zip"},"firefox":{"file":"dist/firefox.zip","settings":"gecko"}}'
```

Example output (the hashes are content-dependent):

```text
<64-hex-sha256>  chrome.zip
<64-hex-sha256>  firefox.zip
```

Sign that checksum file, preserve the ZIPs and checksum receipt, and pass them to the consumer's store/signing handoff. For [automated submission and status checks](stores.md), keep signing identities and credentials in the consumer.
