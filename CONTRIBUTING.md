# Contributing

Leonardo Tales Constitution v1.1.1 governs internal project decisions.

Once the contribution channel opens, use an issue for ordinary proposals and a focused pull request for the agreed change. Explain the affected Task, approval or execution boundary and verify the change on Linux using the pinned install, strict typecheck and test commands. Include a focused synthetic regression case when changing behavior. Maintainers review scope, verification, license compatibility and applicable attribution before accepting contributions. [Developer quickstart](README.md) · [Project boundary](PROJECT_BOUNDARY.md) · [License scope and attribution](NOTICE.md)

### ACP L1 pre-merge check

Require the GitHub status check **ACP L1 package matrix** on `main` before merging this integration. It tests the locked released packages and the pinned Gateway candidate. The test verifies the candidate archive's SHA-512 before extraction. The protected R3 case uses a fresh private synthetic Task, direct stdio MCP, and a scripted decision through the operator CLI; it does not validate a real user decision or activate an existing Task.

To run the full matrix locally on Linux with the adapter's pinned Node version, run `npm ci && npm run build` from the ACP root, then run `npm ci` from `examples/openclaw/integration/mcp`. Run `L1_GATEWAY_TARBALL=/absolute/path/to/candidate.tgz npm run test:l1-packages` there. The archive must match the test's pinned SHA-512. The workflow packs the pinned Gateway commit with `npm pack --ignore-scripts` from its tracked build output.

Keep private logs, identities, credentials, internal correspondence and real user data out of contributions. Use the proposed private reporting process for suspected vulnerabilities after it has been enabled and verified. [Security policy](SECURITY.md)

These project rules guide contribution review. Downstream rights follow the applicable licenses.
