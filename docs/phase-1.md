# Pi Room Phase 1 handoff

Phase 1 is in progress. This guide describes the local verification baseline, not a production deployment report.

## Repository boundaries

- This repository pins Pi Roam 1.12.0, builds the guest image and owns the Heimdall adapter. Do not fork Pi Roam or touch its private database.
- [Asgard](https://github.com/iRavenIO/asgard/tree/main/charts/odin) owns the shared Helm chart and the `guests.piRoam` policy. Enable it in an installation's values; do not put site-specific defaults or credentials in the reusable chart.
- Instance hostnames, model aliases, image digests and secret references belong in site-specific deployment configuration. Phase 1.1 will move the Pi Room configuration to a dedicated iRaven deployment repository and verify the cutover. Retain the existing release identity, secret references and PVC. Do not start that migration before verifying Phase 1. Phase 2 redesign is out of scope.

## Verified locally

- Two active, non-admin users sign in through the Heimdall fixture and resolve to distinct Pi Roam people. The owner uses the supported `Workspace.setRole` API over WebSocket to grant Viewer on a private session to a mirrored group. The member can subscribe to workspace info and has a session read tick; a non-member is denied. Ongoing access after revocation, file access and agent-tool isolation need separate checks.
- On Node 26.15.1, the latest project check and all eight focused sign-in tests passed in the Phase 1 working tree. A previous run of both sign-in and roster passed 14 tests. This documentation branch does not carry the new private-session regression. Asgard's Helm lint and render checks passed. The broader local Odin proof passed installation, upgrade and rollback, but restore timed out. A separate kind attempt ended during readiness and image loading, before the guest was applied.
- The pinned Kanban candidate passed five role and storage tests on Pi Roam 1.12.0. In an offline device-policy test, it loaded without a manual install and a board survived a server restart. In the locked policy, an ordinary user and worker were denied the plugin control API, and an owner's lookup of an unapproved source was refused. Helm delivery and pod/PVC restart remain unverified.
- Two Connections tests passed with synthetic Google responses, covering owner-only Gmail tooling and denial in shared chats. The membership-change-during-approval test did not pass before the run timed out. No third-party connector is approved for deployment.
- Independent service tests passed: Huginn applied group caps and user rules and refused unknown users; Muninn enforced personal ownership and shared read access; Saga preserved trace parents, status and duration. These do not verify Pi Room adapters. Saga accepts content if sent, so a Pi Room exporter must emit only approved metadata.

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
2. Carry the proven device policy into a local Helm test profile with pinned Kanban as the sole board candidate. Test board permissions and persistence across a pod restart. Test connectors independently with synthetic provider responses before using real accounts. Heimdall Google sign-in does not grant mail or calendar access.
3. Keep Huginn model configuration managed by the deployment. Validate user attribution and service identities without passing gateway credentials to the browser or a worker. For Muninn, test personal and shared knowledge against its supported access controls, without replacing Pi Roam session storage. For Saga, test one execution trace per run with child spans and no prompt, tool payload or document content by default.
4. In a disposable local cluster and a fresh kubeconfig, verify the guest install, rollout, retained state, rollback and restore. Test the first-run manual steps using throwaway identities. Keep production and real accounts out of the proof.
5. Update verified results and resume instructions after each slice. Keep failed or incomplete checks visible. Do not store credentials, user data or private deployment configuration in this repository.
