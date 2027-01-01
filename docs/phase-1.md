# Pi Room Phase 1 handoff

Phase 1 is in progress and limited to the native Odin services: Heimdall, Huginn, Muninn and Saga. Third-party plugins
and personal account connectors are out of scope. This guide records development verification, not a production rollout.

## Repository boundaries

- This repository pins Pi Roam 1.12.0, builds the guest image and owns the Heimdall adapter. Do not fork Pi Roam or touch its private database.
- [Asgard](https://github.com/iRavenIO/asgard/tree/main/charts/odin) owns the shared Helm chart and the `guests.piRoam` policy. Enable it in an installation's values; do not put site-specific defaults or credentials in the reusable chart.
- Instance hostnames, model aliases, image digests and secret references belong in site-specific deployment configuration. Phase 1.1 will move the Pi Room configuration to a dedicated iRaven deployment repository and verify the cutover. Retain the existing release identity, secret references and PVC. Do not start that migration before verifying Phase 1. Phase 2 redesign is out of scope.

## Verified locally

- Two active, non-admin users sign in through the Heimdall fixture and resolve to distinct Pi Roam people. The owner uses the supported `Workspace.setRole` API over WebSocket to grant Viewer on a private session to a mirrored group. The member can subscribe to workspace info and has a session read tick; a non-member is denied. Ongoing access after revocation, file access and agent-tool isolation need separate checks.
- Asgard's Helm lint and render checks passed. The broader local Odin proof passed installation, upgrade and rollback, but restore timed out. A separate kind attempt ended during readiness and image loading, before the guest was applied.
- The existing Odin adapter can now report facts-only Saga traces. A real Pi Roam worker, synthetic model and code-mode tool produced one run trace containing two turns, model requests and a tool step, with no prompt, reply or tool data. The project check and all nine focused Saga and sign-in tests passed. The opt-in Helm policy uses a separate `saga.ingest` Secret; lint and render checks passed. This documentation branch does not contain the adapter code, and it has not been deployed.
- Independent service tests passed: Huginn applied group quotas and user rules and refused unknown users; Muninn enforced personal ownership and shared read access. Pi Room still uses Huginn's installation-wide credential, and has no Muninn adapter.
- Third-party candidates were examined in disposable fixtures only. None is approved for this delivery.

After [installing the development dependencies](../README.md#develop), run from this repository:

```sh
npm run check
node --disable-warning=ExperimentalWarning \
  --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-timeout=120000 \
  plugins/odin-sign-in/test/sign-in.test.ts \
  plugins/odin-sign-in/test/roster.test.ts
```

Run the chart checks from the sibling Asgard checkout:

```sh
helm lint charts/odin -f charts/proof/north.yaml
charts/odin/tests/render.sh charts/proof/north.yaml
```

## Continue here

1. Extend the two-user fixture to check private files and agent-tool execution. Check that revocation ends access for an already open client. Heimdall owns identity and group membership; granting a workspace role remains a separate owner action.
2. Keep Huginn model configuration managed by the deployment. Validate user attribution and service identities without passing a broad impersonation credential to the browser or agent. For Muninn, authorize the actual user and test personal and shared data boundaries without replacing Pi Roam session storage. Do not treat a worker's self-asserted user ID as verified identity.
3. Saga exports only run, turn, model-request and tool timing and status after a run ends; unreported runs are not replayed after a worker crash. Native Huginn spans remain separate. Verify the configured image and key scopes before enabling the exporter.
4. Verify the guest rollout and retained state before deploying the complete scoped release. Keep production accounts out of automated fixtures.
5. Update verified results and resume instructions after each slice. Keep failed or incomplete checks visible. Do not store credentials, user data or private deployment configuration in this repository.
