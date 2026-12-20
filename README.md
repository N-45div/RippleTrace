# Ripple Trace

[![CI on main](https://github.com/N-45div/RippleTrace/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/N-45div/RippleTrace/actions/workflows/verify.yml?query=branch%3Amain)

Ripple Trace shows which tests, safety controls, hazards, requirements, design pages and pull requests a proposed change affects. A reviewer can follow each link back to the change, approve a re-verification plan in Jira, and open the resulting Change Impact Analysis in Confluence.

Ripple Trace supports evidence for IEC 62304 §7.4 and §8.2 change control. The example uses fictional Aurora Pump data. A reviewer remains responsible for checking the scope, evidence and release decision.

**[Install Ripple Trace](https://developer.atlassian.com/console/install/8f0b7322-5929-470f-9162-f78d183b6360?signature=AYABeIfN%2FGY5CXrNlwTAGKf7Ps0AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2poWkYxXDfs3J2%2BguB7TDQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDBG2PEJAh5O7U62pFAIBEIA7Gzt%2FTZ3%2FqYhV3CJOyq4XB%2B%2Ff3SYQtjIw8eo0DarFETXa5fLn8b2%2F7j7X5kTLVyeTSymAvjc%2Bd%2F0SPLcAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH9aAaSNXPOyXQJAflkIJ5dAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMNClGL4BTDyJ2Qlp%2FAgEQgDtQIFSwXgw8UWXG%2FCY0I7CPGYF4JNmzSbiQbMxl0NHT0cc3yw1Caz%2Ba1G7dXKuD3iExSphiabU8ACnAiwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAYfhY3%2FuW0WzEmTRC3Sq5NAAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxD473dhpFZFNgY5skCARCAO41b82dGR%2BSXDN4cMA62wYs7CYfsuIoeecCkKdpOJM%2BVqyzzGSGcaNyzOkGazBaf2WveWHzZzJM5uzJ%2FAgAAAAAMAAAQAAAAAAAAAAAAAAAAAPXJibuFJMv4YJTlLqkulHP%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKswqX0ocH%2FPKhfVsN1peiECGODZ9Ir9BaxhnI73OBFDaxscPIbBrs4t5CVD5Dfv5Iyz3PeSTFvp8in%2B7fJuFaGQdc%3D&product=confluence&product=jira)** on an Atlassian Cloud site that has both Jira and Confluence · [Support](https://ripple-trace.vercel.app/support) · [Privacy](https://ripple-trace.vercel.app/privacy) · [Terms](https://ripple-trace.vercel.app/terms)

## 60-second judge setup

Open the install link above as a site administrator and install Ripple Trace for Jira and Confluence on the same site. Use a Jira administrator account, a company-managed Jira space with sub-tasks and work item linking enabled, and permission to create a Confluence space and pages. Use a demo site since setup can change site-wide work types and link types.

1. In Jira open **Apps → Ripple Trace**. Select a **Jira space**. The picker lists company-managed spaces from the first 50 visible projects and prefers `AUR` when present.
2. Open **Demo setup** and select **Set up demo data in AUR** (the button uses your selected key). Keep the tab open through the four steps. Setup assigns newly created Jira work items to you when Jira permits it. Otherwise it keeps Jira’s default assignment and continues. Re-running setup fills in missing data without reassigning existing items. The time to finish depends on Jira indexing and site response times.
3. When **Demo data is ready** appears, open **Change Requests**. Find **CR-1** (“Raise maximum single bolus from 25 U to 30 U”) and follow its Jira link. The actual Jira key depends on your space. Open **Ripple Trace** on the work item. If the panel is not there yet, select the **Apps** button at the top of the work item, then **Ripple Trace**. Jira keeps it on that item afterwards.
4. In **Impact**, follow the chain from the changed requirement through the risk control to its hazard or test. Check **Owners & Teams**. Back in **Impact**, select **Approve re-verification plan**, check the suggested Confluence destination, then select **Approve**. A one-person site can proceed after reading the independent-review advisory.
5. Follow a **Plan Task** link, move that sub-task to a Done-category status and select **Re-run** on the parent. Check the progress bar and **Change Impact Analysis record**. On the app page, **Refresh** updates **Change Requests**, **Traceability gaps** shows the two deliberate gaps, and **What-if** runs a read-only analysis of another item.

The fixture defines 36 Jira work items, 38 typed Jira links, four design pages and three illustrative PRs. The demo PR URLs point to `git.example.com` placeholders. Demo names in descriptions are fictional. Real owners come from assignees, readable Confluence page owners and connected PR authors. Real deployment and membership results depend on integrations, data and user permissions. A missing Graph result leaves that context unknown.

### Configure the optional closure gate

A Jira administrator must attach the validator. Demo setup leaves workflow configuration to the administrator.

1. Open **Settings → Work items → Workflows**. Find the workflow used by **Change Request**, then choose **More actions → Edit**. Check which spaces share it.
2. Select a transition into **Done**. In **Rules**, choose **Add → Validate details**, select **Ripple Trace re-verification gate**, and add the rule. In the older editor use **Validators → Add validator**.
3. Repeat for every closing transition you want to protect. Save and publish the workflow changes. See [Jira workflow rules](https://support.atlassian.com/jira-cloud-administration/docs/edit-an-issue-workflow/) and the [Forge workflow validator guide](https://developer.atlassian.com/platform/forge/check-jira-issues-assigned-using-workflow-validator/).
4. Try closing a change with an outstanding plan task. After all plan tasks are done and all definitely affected Jira-side items are covered, try again. Other workflow rules can still prevent the transition.

The validator applies only to Change Requests. It requires an approved plan, coverage of every currently definite task target visible through the Jira graph (including remote links), and a Done-category status for **every** retained plan task. An unreadable or deleted task remains outstanding. A validator read error blocks the transition. The validator cannot query Teamwork Graph, so it excludes Graph-only PRs from the coverage comparison. Existing tasks for those PRs still count. A fingerprint difference alone, reviewer independence, suspect labels and deployment warnings are advisory.

## Architecture

```mermaid
flowchart TD
    Panel["Jira issue panel · UI Kit"] --> Resolvers["Forge resolvers · asUser"]
    Home["Jira global page · UI Kit"] --> Resolvers
    Agent["Ripple Auditor"] --> Actions["Four read-only actions · asUser"]
    MCP["Rovo MCP"] --> Actions
    Resolvers --> Analysis["Analysis and graph provider"]
    Actions --> Analysis
    Resolvers --> Overview["Project search and bulk task status"]
    Actions --> Overview
    Analysis --> Jira["Jira REST · work items, links and properties"]
    Analysis -->|"User requests only"| TWG["Teamwork Graph · PRs, page owners, teams, deployments"]
    Analysis --> Engine["Pure rules · four-hop walk and SHA-256"]
    Overview --> Jira
    Panel -->|"Human approval"| Approval["Approval resolver · asUser"]
    Approval --> Analysis
    Approval --> Jira
    Approval --> Record["Confluence REST · Change Impact Analysis"]
    Validator["Jira workflow validator · asApp"] -->|"Jira-only analysis"| Analysis
    Validator --> Gate["Shared closure decision"]
    Resolvers --> Gate
    Actions --> Gate
    Jira -->|"Plan and task statuses"| Gate
```

Forge runs the backend on Node.js 24. Both views use native UI Kit components from `@forge/react`. The graph provider reads Jira issues in layers and joins typed links with remote links and visible Graph PRs. The engine only operates on nodes and edges. Rovo can explain its answers and cannot change scope or approve a plan.

## Deterministic scope

The [rules](src/engine/rules.js) use typed, directional links. Read the middle column from the current item towards its neighbour. A Requirement or Risk Control analysed directly starts as changed. A Change Request starts by following **Changes**.

| Current item | Direction and neighbour | Required action | Continue from neighbour |
| --- | --- | --- | --- |
| Change Request | changes → Requirement | Changed | Yes |
| Change Request | changes → Risk Control | Changed | Yes |
| Requirement | is refined by → child Requirement | Re-review | Yes, conditionally |
| Requirement | derives from → parent Requirement | Re-review | No |
| Requirement | implements → Risk Control | Safety re-assessment | Yes |
| Risk Control | mitigates → Hazard | Safety re-assessment | No |
| Risk Control | is implemented by → Requirement | Re-review | No |
| Requirement | is verified by → Test Case | Re-verify | No |
| Risk Control | is verified by → Test Case | Re-verify | No |
| Requirement | is documented in → Design Document | Re-review | No |
| Requirement | is implemented in code by → Pull Request | Code review | No |

The breadth-first walk stops after four hops. Descendants reached through a propagating review are conditional on that reviewed item changing. A definite path wins over a conditional path. Remaining ties use action strength (Changed, Safety re-assessment, Re-verify, Code review, Re-review), then shortest path, then lexical path order. The safety warning appears when a risk control changes directly (including a What-if analysis of the control itself) or any item definitely requires safety re-assessment.

The SHA-256 fingerprint includes the ruleset version, root key and sorted decisions (item key, action, conditional flag, dependency and typed link path). Titles, owners, statuses, labels, teams and deployment metadata are excluded. A different set of visible links or PRs can produce a different fingerprint. A drift banner compares the saved task targets with today's definite task targets. Paths or conditional scope can change even when both lists match.

## Checked decision rules

The [Lean 4 model](formal/) describes how the rules above work. These properties are proved for the model.

- [Each item’s result](formal/RippleTrace/Theorems.lean#L138) is at least as strong as the result along any allowed path to it within the hop limit.
- [A definite safety finding](formal/RippleTrace/Theorems.lean#L170) stays definite, with action Safety re-assessment or Changed.
- Within the hop limit, [a changed requirement](formal/RippleTrace/Theorems.lean#L261) always puts each risk control it implements (other than the starting item) and the hazards that control mitigates in definite scope.
- [Reordering links](formal/RippleTrace/Theorems.lean#L211) leaves each item’s action, conditional flag and hop count unchanged.
- [Adding links](formal/RippleTrace/Theorems.lean#L198) never weakens a result or removes an item from definite scope. An affected item can become a changed item.
- [Every walk](formal/RippleTrace/Theorems.lean#L21) stays within the hop limit, even in a cycle.
- [An item appears](formal/RippleTrace/Theorems.lean#L148) exactly when the rules reach it within the limit or it is the starting item and is not a Change Request.
- [The closure gate](formal/RippleTrace/Gate.lean#L46) opens exactly when a plan exists, every required item has a task in it and every plan task has a readable Done status.

Coverage requires tasks for definitely affected items, excluding changed items and Teamwork Graph pull requests. Any tasks already in the plan for those pull requests still count.

Both the app and the model use a [four-hop limit](formal/RippleTrace/Examples.lean#L98) by default. An item reachable only in five or more hops is left out.

On every push, [GitHub Actions](.github/workflows/verify.yml) runs Lean to recompute answers for **686 rule combinations, 276 graphs and 112 gate cases**. Hand edits to the saved answers fail a byte-for-byte comparison. The [conformance test](src/engine/conformance.test.js) requires the real JavaScript engine and gate to match those answers on these cases.

[Audited](formal/check_axioms.py) means CI checks every theorem for skipped proofs and allows only Lean’s three standard axioms (`propext`, `Classical.choice` and `Quot.sound`).

The proofs do not cover the JavaScript itself, the fingerprint, path wording or order, or reading Jira, Confluence or Teamwork Graph. People decide whether Jira links are correct and complete, whether residual risk is acceptable and whether to approve a plan. Compliance is outside the model.

## Approval and evidence

- **Scope and recovery.** The server recomputes the impact before writing. Changed roots and conditional items receive no new tasks. Re-approval retains previous tasks and adds missing targets. Jira creates up to 50 sub-tasks per batch with a `rippletrace.target` property. Partial batches checkpoint successful keys in `rippletrace.pending`. A retry reads child properties directly to recover targets. The latest approved `rippletrace.plan` property stores compact task references, approval metadata, counts and record details. The size check reserves space below Jira's 32 KiB limit. Avoid simultaneous approvals of the same request because these REST writes do not form a distributed transaction.
- **Owners and warnings.** After saving the plan, the app tries to assign new tasks to the item's account, add Jira links where applicable, and add the `suspect` label to definitely affected tests. An unassignable owner leaves Jira's default assignment intact. Failed optional edits appear as warnings. Only the reporter is compared with the approver. Distinct known accounts set `independentReviewer=true`. A matching account sets it to false. Missing identity sets it to false with `reviewerKnown=false`, displayed as unknown. Older plans without these fields also show unknown.
- **Record.** The confirmation dialog identifies the target space. The app uses `<PROJECTKEY>DESIGN` when visible. Otherwise it checks page creation permissions among the first 25 current spaces, preferring a matching project key. Confirm that the suggested audience is appropriate. If the destination changes or the page cannot be written, the Jira plan remains saved and **Retry Confluence record** is available. Approval never creates a space. The record includes paths, owners, the reviewer check, timestamp, fingerprint, preceding fingerprint when present, Graph context and task links. Check Jira for current status.
- **Gaps and suspect tests.** The five gap types are untested leaf requirements, unverified risk controls, unimplemented risk controls, unmitigated hazards and orphan tests. The demo deliberately omits tests for SRS-8 and RC-5. The separate suspect list reads visible plans in the selected space. A test stops counting once all its visible re-verification tasks are done, even if its label remains. A labelled test without a visible plan shows unknown. Review other spaces and remove the label in Jira after verifying all related work. These statuses never reduce link coverage.
- **Overview.** The page groups up to 100 visible Change Requests by plan progress and uses live task statuses. It discloses truncation. Full impact and gate checks run on demand. Gap searches read up to 2,000 items and the What-if picker lists up to 500. Jira search may briefly lag after a write.

## Ripple Auditor and MCP

The [agent prompt](rovo/prompts/ripple-auditor.txt) and the `rovo:mcp` module share four read-only GET actions. Try a real Jira key, or use the demo prefix when it resolves unambiguously.

The agent needs a site that includes Rovo. Atlassian’s cloud developer sites do not, so use a [demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) instead. Select **Ask Rovo**, open the agent list at the top of the chat and search for **Ripple Auditor**. If it is listed twice, either entry works.

| Action | Example request |
| --- | --- |
| `analyze-impact` | What does changing CR-1 affect? |
| `explain-item` | Why is TC-9 affected by CR-1? |
| `find-gaps` | Which traceability links are missing in AUR? |
| `check-closure-gate` | Can CR-1 close, and which tasks are outstanding? |

The closure action runs the same Jira-only decision as the validator with the caller's visibility. It is a preview. Jira evaluates the actual transition separately. [Atlassian's Rovo metadata reference](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata) describes the `app.rovo` tag, description and keywords. The server-side Forge lint check expects this metadata for MCP. Older bundled JSON schemas can flag the field locally.

## Security and zero external egress

The [manifest](manifest.yml) declares `permissions.scopes` with no `permissions.external` section, no `remotes`, and no external backend or client fetch allowlist. The backend uses the Forge Jira, Confluence and Teamwork Graph request methods. It makes no direct requests to third-party hosts. The module icons are packaged with the app. URLs in Jira remote links and record links are references. Following a link can open another site in the user's browser.

- Jira work scopes read and edit issues, links and properties. `manage:jira-configuration` supports administrator-led demo setup. Confluence scopes read spaces and pages, create pages, and allow space creation during setup.
- Graph reads need the Jira work item, Confluence page, external PR and deployment, Atlassian user and team scopes. Inputs and returned object types both matter. Missing access can silently omit results. See [Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/) and [deployment states and environments](https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/ExternalDeployment/). A successful production deployment is historical evidence. Check the running version separately.
- UI and Rovo operations use the current user's permissions. Only `validateChangeClosure` reads as the app. Jira issue properties share the issue's access boundary and are editable by authorized users. They are unsuitable for secrets or tamper-proof evidence. Review Confluence space permissions before copying evidence into a record. Approval phase logs contain issue keys, counts and elapsed milliseconds.
- External MCP clients are a separate sharing decision. Atlassian controls exposure per installation. An administrator can enable tools and a consenting user can then share action results with that client. See [Rovo MCP controls](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/).

## Local verification

From the Forge app root, use Node.js 24 and an authenticated Forge CLI. Run `npm ci` first. The normal tests include the conformance cases. Lean runs in GitHub Actions. On Windows PowerShell use the command shims.

```powershell
npm.cmd ci
node --test "src/**/*.test.js"
node --test --experimental-test-coverage "src/**/*.test.js"
pwd
forge.cmd lint
```

`npm.cmd test` runs the same test suite. The tests use memory fixtures and stubbed Forge transports. They do not require a live Jira or Confluence site. The site reviewer should verify installation and consent, actual graph visibility, permissions, approval latency, the published record, re-approval after a link change, and a blocked then successful workflow transition.
