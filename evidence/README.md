# Local software inventory

Use Node 22 or later with Docker and a trusted Syft binary. The Linux x64 action verifies the pinned Syft archive before running it.

```sh
node evidence/inventory.mjs --image-id "$IMAGE_ID" --git-commit "$(git rev-parse HEAD)" --output evidence-out
```

The scanner reads a local image by immutable ID and checks its revision label. It writes up to 8 MiB of CycloneDX output and a separate unsigned in-toto statement describing how that inventory was obtained. A local Docker configuration digest differs from a registry manifest digest. Neither the label nor the unsigned file proves who built the image. Keep the output private until it has been inspected.
