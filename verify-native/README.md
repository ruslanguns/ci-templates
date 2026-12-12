# Verify native

Reusable composite action for release runners. `path` is workspace-relative and must be an exact file or a wildcard in the final component; exactly one regular file must match. Windows verifies an MSI with `signtool verify /pa /all /tw`. macOS expands a pkg, verifies every contained `.app` with `codesign --verify --deep --strict`, and asks Gatekeeper (`spctl`) to assess it, which checks the notarization ticket. Set `require-outer-signing: 'true'` to additionally run `pkgutil --check-signature` on the pkg itself.

```yaml
- uses: org/ci-templates/verify-native@<reviewed-commit>
  with:
    path: dist/windows/*.msi
```

The action only verifies; it never signs or changes the installer. It requires the platform tools on a native Windows or macOS runner.
