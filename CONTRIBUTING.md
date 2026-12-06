# Contributing

Leonardo Tales Constitution v1.1.1 governs internal project decisions.

Once the contribution channel opens, use an issue for ordinary proposals and a focused pull request for the agreed change. Explain the affected Task, approval or execution boundary and verify the change on Linux using the pinned install, strict typecheck and test commands. Include a focused synthetic regression case when changing behavior. Maintainers review scope, verification, license compatibility and applicable attribution before accepting contributions. [Developer quickstart](README.md) · [Project boundary](PROJECT_BOUNDARY.md) · [License scope and attribution](NOTICE.md)

### ACP L1 pre-merge check

Require the GitHub status check **ACP L1 package matrix** on `main` before merging this integration. It tests the locked released packages and the exact npm release of Gateway `0.3.0-rc.1`. The test verifies the downloaded archive's pinned SHA-512 before extraction. This test input does not change the published ACP dependency or the example's lockfile. The protected R3 case uses a fresh private synthetic Task, direct stdio MCP, and a scripted decision through the operator CLI; it does not validate a real user decision or activate an existing Task.

To run the full matrix locally on Linux with the adapter's pinned Node version, run `npm ci && npm run build` from the ACP root, then run `npm ci` from `examples/openclaw/integration/mcp`. Run `L1_GATEWAY_TARBALL=/absolute/path/to/action-gateway-0.3.0-rc.1.tgz npm run test:l1-packages` there. The archive must match the test's pinned SHA-512. The workflow downloads the [exact release tarball from npm](https://registry.npmjs.org/@leonardo-tales/action-gateway/-/action-gateway-0.3.0-rc.1.tgz), not a movable distribution tag such as `next`.

Keep private logs, identities, credentials, internal correspondence and real user data out of contributions. Use the proposed private reporting process for suspected vulnerabilities after it has been enabled and verified. [Security policy](SECURITY.md)

These project rules guide contribution review. Downstream rights follow the applicable licenses.
