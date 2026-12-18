// Shared UI Kit pieces for showing an impact analysis. Used by the issue
// panel (this work item) and the Ripple Trace page (what-if on any item), so
// both show a ripple the same way.
import React from 'react';
import { DynamicTable, Heading, Inline, Link, Lozenge, ProgressBar, SectionMessage, Stack, Strong, Text, Tooltip, User } from '@forge/react';
import { NODE_TYPES } from '../engine/model.js';
import { labelOf } from '../engine/display.js';
import { graphNotes, teamPreview } from '../engine/context.js';

// Lozenge colour per action, strongest first (see engine/model.js ACTIONS).
export const ACTION_STYLE = {
  CHANGED: 'new',
  SAFETY: 'removed',
  REVERIFY: 'moved',
  CODE_REVIEW: 'inprogress',
  REVIEW: 'default',
};
const ACTION_ORDER = ['SAFETY', 'REVERIFY', 'CODE_REVIEW', 'REVIEW'];

// DynamicTable head widths are percentages. With isFixedSize, a long title
// or owner name cannot take space away from the explanation in a Jira panel.
const IMPACT_HEAD = {
  cells: [
    { key: 'item', content: 'Item and owner', width: 30 },
    { key: 'why', content: 'Reason and trace path', width: 52, shouldTruncate: false },
    { key: 'task', content: 'Plan Task', width: 18 },
  ],
};

/**
 * Who should act: the Jira assignee, the page owner or the pull request
 * author. Owners found through Teamwork Graph are marked as such.
 */
function Owner({ owner }) {
  if (!owner) return <Text>Unassigned</Text>;
  const who = owner.accountId ? <User accountId={owner.accountId} /> : <Text>{owner.displayName}</Text>;
  return owner.source === 'teamwork-graph' ? (
    <Tooltip content="Found through Teamwork Graph">
      <Inline space="space.050" alignBlock="center">
        {who}
        <Lozenge appearance="new">graph</Lozenge>
      </Inline>
    </Tooltip>
  ) : (
    who
  );
}

/** A link to an item if it has a URL, otherwise its title. */
export function ItemLink({ item }) {
  const label = item.title || labelOf(item);
  return item.url ? (
    <Link href={item.url} openNewTab>
      {label}
    </Link>
  ) : (
    <Text>{label}</Text>
  );
}

/** Show each node once. The tooltip on a link explains how the preceding
 * item leads to it, while the full reason remains visible without hovering.
 */
function TracePath({ root, item }) {
  return (
    <Stack space="space.050">
      <Inline>
        <Tooltip content={item.reference}>
          <Lozenge appearance={item.conditional ? 'default' : ACTION_STYLE[item.action]} isBold={!item.conditional}>
            {item.actionLabel}
          </Lozenge>
        </Tooltip>
      </Inline>
      <Text>{item.why}</Text>
      <Inline space="space.050" shouldWrap>
        <Link href={root.url} openNewTab>{root.key}</Link>
        {item.trail.map((step, index) => (
          <Inline key={index} space="space.050">
            <Text>→</Text>
            <Tooltip content={step}>
              {item.trailUrls[index]
                ? <Link href={item.trailUrls[index]} openNewTab>{item.trailLabels[index]}</Link>
                : <Text>{item.trailLabels[index]}</Text>}
            </Tooltip>
          </Inline>
        ))}
      </Inline>
    </Stack>
  );
}

/** Link to the Jira sub-task and show the status from the same read used
 * for the progress bar and closure preview, including unavailable tasks.
 */
function TaskLink({ task, result }) {
  const status = result.taskStatuses[task.key];
  const href = new URL(`/browse/${task.key}`, result.root.url).href;
  return (
    <Stack space="space.050">
      <Link href={href} openNewTab>{task.key}</Link>
      <Lozenge appearance={status.done ? 'success' : 'default'}>{status.status}</Lozenge>
    </Stack>
  );
}

/** Keep ownership beside the item and the action beside its explanation.
 * Conditional items carry their dependency in the reason and normally have
 * no new task, but may still have one retained from an earlier approval.
 */
function impactRow(item, task, result) {
  return {
    key: item.key,
    cells: [
      {
        key: 'item',
        content: (
          <Stack space="space.050">
            <ItemLink item={item} />
            <Inline space="space.100" shouldWrap alignBlock="center">
              <Text>{item.typeLabel}</Text>
              <Owner owner={item.owner} />
            </Inline>
          </Stack>
        ),
      },
      { key: 'why', content: <TracePath root={result.root} item={item} /> },
      { key: 'task', content: task ? <TaskLink task={task} result={result} /> : item.conditional ? 'Conditional' : 'No task' },
    ],
  };
}

/** Counts per action, e.g. "2 Safety re-assessment", as lozenges. */
function ActionCounts({ summary, items }) {
  const labelOf = Object.fromEntries(items.map((i) => [i.action, i.actionLabel]));
  return (
    <Inline space="space.100" shouldWrap>
      {ACTION_ORDER.filter((a) => summary.byAction[a].definite + summary.byAction[a].conditional > 0).map((a) => {
        const { definite, conditional } = summary.byAction[a];
        return (
          <Lozenge key={a} appearance={ACTION_STYLE[a]}>
            {`${definite}${conditional ? ` + ${conditional} if` : ''} ${labelOf[a] ?? a}`}
          </Lozenge>
        );
      })}
    </Inline>
  );
}

/** Only production activity needs a banner above the impact table. */
function DeploymentNotice({ deployment }) {
  if (!deployment?.warning) return null;
  return (
    <SectionMessage appearance="warning" title="Production deployment activity">
      <Text>{deployment.warning}</Text>
    </SectionMessage>
  );
}

/** Count downstream items separately from the changed roots. The safety
 * warning can apply to a changed control even when the item table is empty.
 */
export function ImpactSummary({ result }) {
  const { summary, impacted, changed } = result;
  const changedKeys = changed.map((c) => c.key).join(', ');
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading as="h3">
          {summary.total === 0 ? 'No additional affected items found' : `Ripples to ${summary.total} item${summary.total === 1 ? '' : 's'}`}
        </Heading>
        <Text>
          {/* For a change request, name it as well as what it changes: on CR-1 the
              sentence used to start with "Changing AUR-6", which read oddly. */}
          {result.root.type === NODE_TYPES.CHANGE_REQUEST && changedKeys ? `${result.root.key} changes ` : 'Changing '}
          <Strong>{changedKeys || result.root.key}</Strong>: {summary.definite} definitely affected
          {summary.conditional ? `, ${summary.conditional} more if a reviewed item turns out to change` : ''}.
        </Text>
        <ActionCounts summary={summary} items={impacted} />
      </Stack>
      {summary.safetyRelevant && (
        <SectionMessage appearance="warning" title="Safety-relevant change">
          <Text>
            Review the safety impact of this change before release. Ripple Trace supports evidence for IEC 62304 §7.4 and §8.2 change control.
          </Text>
        </SectionMessage>
      )}
      <DeploymentNotice deployment={result.deployment} />
    </Stack>
  );
}

/** Keep tasks from earlier approvals visible even when their item disappeared. */
export function PlanProgress({ result }) {
  const { plan, planMatches, progress, drift } = result;
  if (!plan) return null;
  const retained = (plan.tasks ?? []).filter((task) => drift.removed.includes(task.itemKey));
  return (
    <Stack space="space.100">
      {!planMatches && (
        <SectionMessage appearance="warning" title="Impact changed since approval">
          <Text>{`Fingerprint ${plan.fingerprint.slice(0, 12)} changed to ${result.fingerprint.slice(0, 12)}. Review the impact before re-approving in the issue panel. Existing tasks are kept.`}</Text>
          {drift.added.length > 0 && <Text><Strong>Newly in scope</Strong> · {drift.addedLabels.join(', ')}</Text>}
          {drift.removed.length > 0 && <Text><Strong>Outside current task scope</Strong> · {drift.removedLabels.join(', ')}</Text>}
          {!drift.added.length && !drift.removed.length && (
            <Text>The task list is unchanged. Review the trace paths, actions and conditional items.</Text>
          )}
        </SectionMessage>
      )}
      {result.statusUnavailable ? (
        <SectionMessage appearance="warning" title="Task statuses unavailable">
          <Text>The approved plan is saved. Refresh the analysis to check progress.</Text>
        </SectionMessage>
      ) : (
        <Stack space="space.050">
          <Text><Strong>Plan progress</Strong> · {progress.done} of {progress.total} tasks done</Text>
          <ProgressBar value={progress.ratio} appearance={progress.ratio === 1 ? 'success' : 'default'} ariaLabel="Plan tasks done" />
        </Stack>
      )}
      {retained.length > 0 && (
        <Inline space="space.150" shouldWrap>
          <Text>Retained tasks outside current scope</Text>
          {retained.map((task) => <TaskLink key={task.key} task={task} result={result} />)}
        </Inline>
      )}
    </Stack>
  );
}

/** Match plan tasks by target key. The analysis order can change between
 * approval and display, so positions in the two arrays are unrelated.
 */
export function ImpactTable({ result }) {
  const tasks = new Map((result.plan?.tasks ?? []).map((task) => [task.itemKey, task]));
  const rows = result.impacted.map((item) => impactRow(item, tasks.get(item.key), result));
  return rows.length ? <DynamicTable isFixedSize head={IMPACT_HEAD} rows={rows} /> : null;
}

/** The panel puts this context on its second tab. What-if already shows
 * the production warning on the same screen, so it can skip that repeat.
 */
export function OwnersAndTeams({ result, showNotice = true }) {
  const { owners, total } = result.summary;
  const { teams, deployment } = result;
  const { groups, more } = teamPreview(teams);
  const { deploymentNote, teamNote, visibility } = graphNotes(result);
  const unassigned = total - owners.reduce((sum, owner) => sum + owner.items, 0);
  return (
    <Stack space="space.150">
      <Heading as="h3">Owners of affected items</Heading>
      <Text>{`${total} items including conditional reviews · ${unassigned} without a known owner`}</Text>
      {owners.map((owner) => (
        <Inline key={owner.accountId ?? owner.displayName} space="space.100" alignBlock="center">
          <Owner owner={owner} />
          <Text>{`${owner.items} affected item${owner.items === 1 ? '' : 's'}`}</Text>
        </Inline>
      ))}
      {teams && <Heading as="h3">Atlassian Teams</Heading>}
      {groups.length > 0 && (
        <Stack space="space.100">
          <Text>Teamwork Graph memberships can overlap. One item may appear under several teams.</Text>
          {groups.map((team) => (
            <Inline key={team.id} space="space.100" alignBlock="center" shouldWrap>
              <Text><Strong>{team.name}</Strong> · {team.items} affected</Text>
              {team.owners.map((accountId) => <User key={accountId} accountId={accountId} />)}
            </Inline>
          ))}
          {more && <Text>{more}</Text>}
        </Stack>
      )}
      {teamNote && <Text>{teamNote}</Text>}
      {deployment && <Heading as="h3">Linked deployments</Heading>}
      {showNotice && <DeploymentNotice deployment={deployment} />}
      {deploymentNote && <Text>{deploymentNote}</Text>}
      {deployment?.deployments.map((d, index) => (
        <Inline key={index} space="space.100" alignBlock="center" shouldWrap>
          <ItemLink item={{ title: d.name, url: d.url }} />
          <Lozenge appearance={d.environment === 'PRODUCTION' ? 'moved' : 'default'}>{d.environment || 'Unknown environment'}</Lozenge>
          <Text>{[d.environmentName, d.state, d.keys.join(', ')].filter(Boolean).join(' · ')}</Text>
        </Inline>
      ))}
      {visibility && <Text size="small">{visibility}</Text>}
    </Stack>
  );
}

/** Shown when the chosen item cannot start an analysis (e.g. a bug or a test). */
export function NotAnalysable({ root }) {
  return (
    <SectionMessage appearance="information" title="Nothing to trace from here">
      <Text>
        Ripple Trace analyses changes to Change Requests, Requirements and Risk Controls.
        {root.typeLabel ? ` This is a ${root.typeLabel}.` : ' This work item type is not part of the traceability model.'}
      </Text>
    </SectionMessage>
  );
}

/** One-line provenance: fingerprint, rule set and how much was read. */
export function provenance(result) {
  const base = `Fingerprint ${result.fingerprint.slice(0, 12)} · ${result.ruleset} · ${result.stats.workItemsRead} work items read in ${result.stats.ms} ms`;
  const twg = result.stats.teamworkGraph;
  if (!twg || twg.queries === 0) return base;
  const found = `${twg.pullRequests} pull request${twg.pullRequests === 1 ? '' : 's'}, ${twg.pageOwners} page owner${twg.pageOwners === 1 ? '' : 's'}`;
  const failed = twg.failed ? `, ${twg.failed} incomplete or failed` : '';
  return `${base} · Teamwork Graph · ${twg.queries} queries, ${found}${failed}`;
}
