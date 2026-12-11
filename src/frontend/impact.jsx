// Shared UI Kit pieces for showing an impact analysis. Used by the issue
// panel (this work item) and the Ripple Trace page (what-if on any item), so
// both show a ripple the same way.
import React from 'react';
import { DynamicTable, Heading, Inline, Link, Lozenge, SectionMessage, Stack, Strong, Text, Tooltip, User } from '@forge/react';
import { NODE_TYPES } from '../engine/model.js';

// Lozenge colour per action, strongest first (see engine/model.js ACTIONS).
export const ACTION_STYLE = {
  CHANGED: 'new',
  SAFETY: 'removed',
  REVERIFY: 'moved',
  CODE_REVIEW: 'inprogress',
  REVIEW: 'default',
};
const ACTION_ORDER = ['SAFETY', 'REVERIFY', 'CODE_REVIEW', 'REVIEW'];

const IMPACT_HEAD = {
  cells: [
    { key: 'action', content: 'Action' },
    { key: 'item', content: 'Item' },
    { key: 'type', content: 'Type' },
    { key: 'owner', content: 'Owner' },
    { key: 'why', content: 'Why' },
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
  const label = item.title || item.key;
  return item.url ? (
    <Link href={item.url} openNewTab>
      {label}
    </Link>
  ) : (
    <Text>{label}</Text>
  );
}

/** One row of the impact table. */
function impactRow(item) {
  const label = item.conditional ? `${item.actionLabel} (if ${item.via} changes)` : item.actionLabel;
  return {
    key: item.key,
    cells: [
      {
        key: 'action',
        content: (
          <Tooltip content={item.reference}>
            <Lozenge appearance={item.conditional ? 'default' : ACTION_STYLE[item.action]} isBold={!item.conditional}>
              {label}
            </Lozenge>
          </Tooltip>
        ),
      },
      { key: 'item', content: <ItemLink item={item} /> },
      { key: 'type', content: item.typeLabel },
      { key: 'owner', content: <Owner owner={item.owner} /> },
      { key: 'why', content: item.why },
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

/** Headline, counts and (if needed) the safety banner for an analysis. */
export function ImpactSummary({ result }) {
  const { summary, impacted, changed } = result;
  const changedKeys = changed.map((c) => c.key).join(', ');
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading as="h3">
          {summary.total === 0 ? 'No ripple found' : `Ripples to ${summary.total} item${summary.total === 1 ? '' : 's'}`}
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
            Risk controls or hazards are affected. Re-assess risk before release (supports evidence for IEC 62304
            §7.4).
          </Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

/** The per-item table: action, item, type and the reason it is affected. */
export function ImpactTable({ items }) {
  return items.length > 0 ? <DynamicTable head={IMPACT_HEAD} rows={items.map(impactRow)} /> : null;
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
  const failed = twg.failed ? `, ${twg.failed} failed (${twg.lastError})` : '';
  return `${base} · Teamwork Graph: ${twg.queries} queries, ${found}${failed}`;
}
