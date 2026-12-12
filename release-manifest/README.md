# Release manifest

Reusable offline Node 22 composite action for confirming a downloaded, flat release set. It parses GNU-compatible `SHA256SUMS` (including `*` binary markers), requires the exact expected set, rejects missing/extra files, path traversal, nested entries, symlinks and checksum mismatches, then hashes each file locally. It performs no registry or network operation.

```yaml
- uses: org/ci-templates/release-manifest@<reviewed-commit>
  with:
    directory: downloads
    expected-files: |
      Example_1.2.3.pkg
      Example_1.2.3_x64_en-US.msi
      release-1.2.3.bin
```

The manifest itself is excluded from the expected release set; every other directory entry must be one of the listed files.
