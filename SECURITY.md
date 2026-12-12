# Security

Report suspected vulnerabilities privately to [Ruslan Gonzalez](https://x.com/ruslangonzalez). Send a short description and affected version first. Do not send credentials, signing files or raw logs. Avoid posting sensitive details in public issues.

## Using these actions

- Pin actions to reviewed full commit SHAs and inspect upgrades before merging.
- Treat PR code, profiles, recipes and build scripts as untrusted. Use read-only tokens, isolated runners and no secrets for PRs.
- Keep publication on a protected branch in a protected environment. Check the exact source revision and account allowance before signing.
- Review workflow logs and artifact contents before sharing them. Revoke exposed credentials immediately with the issuing provider.
