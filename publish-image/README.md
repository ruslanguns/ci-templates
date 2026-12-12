# Publish image

`publish.sh` accepts `REFERENCE`, `TESTED_ID`, and `REVISION` (the composite
action exposes these as `reference`, `id`, and `revision`). It uses only the
Docker CLI and does not log in or handle credentials. The caller must establish
registry access first.

The local reference must resolve to the supplied image ID and carry the
`org.opencontainers.image.revision` label. An existing tag is pulled and
accepted only when its revision and current-platform image ID both match. A
missing tag is pushed once, then pulled and checked the same way. Conflicts,
missing labels and a same-revision/different-ID retry stop publication.
Re-run the smoke test against the exact image before retrying. Configure immutable registry tags to protect against concurrent external writers between lookup and push.

On success, `digest` is the verified registry digest and `reference` contains the immutable repository@digest written
to `$GITHUB_OUTPUT` (or the action output).
