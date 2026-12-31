# Pi Room Phase 1 handoff

Phase 1 is in progress. This guide describes the local verification baseline, not a production deployment report.

## Repository boundaries

- This repository pins Pi Roam 1.12.0, builds the guest image and owns the Heimdall adapter. Do not fork Pi Roam or touch its private database.
- [Asgard](https://github.com/iRavenIO/asgard/tree/main/charts/odin) owns the shared Helm chart and the `guests.piRoam` policy. Enable it in an installation's values; do not put site-specific defaults or credentials in the reusable chart.
- Instance hostnames, model aliases, image digests and secret references belong in site-specific deployment configuration. Phase 1.1 will move the Pi Room configuration to a dedicated iRaven deployment repository and verify the cutover. Retain the existing release identity, secret references and PVC. Do not start that migration before verifying Phase 1. Phase 2 redesign is out of scope.

## Verified locally

- Two active, non-admin users can sign in through the Heimdall fixture. Their sign-ins resolve to distinct Pi Roam people. Pi Roam's server-side `SessionAccess` lets the designated user read a private session and denies the other. The roster tests also cover mirrored groups, suspension and removal. These do not prove file, live-client, agent-tool or connector isolation.
- On Node 26.15.1, the project check and the focused sign-in and roster test files passed with 14 tests in the Phase 1 working tree. This documentation branch does not carry the new private-session regression. Asgard's Helm lint and render checks passed. The broader local Odin proof passed installation, upgrade and rollback, but restore timed out. A separate kind attempt ended during readiness and image loading, before the guest was applied. Do not count deployment or restore as verified.
- The Kanban candidate's five server tests passed against Pi Roam 1.12.0, including role enforcement and persistence over facet reload. Managed plugin loading and retention across a pod restart remain unverified. No third-party connector is approved for deployment.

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

1. Extend the two-user fixture to check live subscriptions, private files and agent-tool execution. Check that suspension revokes access through an already open client. Heimdall owns identity and group membership; group-to-role grants remain a separate owner action unless a supported provisioning API is verified.
2. Load one pinned task or board plugin through the device policy with ordinary user and worker install permissions disabled. Test roles and restart persistence. The six candidates were reviewed at source level; reject overlapping toolsets, and test connectors with synthetic provider responses before connecting real accounts. Heimdall Google sign-in does not grant mail or calendar access.
3. Keep Huginn model configuration managed by the deployment. Validate user attribution and service identities without passing gateway credentials to the browser or a worker. For Muninn, test personal and shared knowledge against its supported access controls, without replacing Pi Roam session storage. For Saga, test one execution trace per run with child spans and no prompt, tool payload or document content by default.
4. In a disposable local cluster and a fresh kubeconfig, verify the guest install, rollout, retained state, rollback and restore. Test the first-run manual steps using throwaway identities. Keep production and real accounts out of the proof.
5. Update verified results and resume instructions after each slice. Keep failed or incomplete checks visible. Do not store credentials, user data or private deployment configuration in this repository.
