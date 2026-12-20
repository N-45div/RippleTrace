// Pure builders for an approved re-verification plan: task fields and the
// Confluence audit record. No network calls here, so it is unit tested.
import { xmlEscape } from '../setup/plan.js';
import { countLabel, graphSummary, labelOf } from '../engine/display.js';
import { graphNotes, teamPreview } from '../engine/context.js';
import { RULESET_PROVENANCE } from '../engine/model.js';
import { reviewerStatus } from './reviewer.js';

export const PLAN_PROPERTY = 'rippletrace.plan';
export const PLAN_LABEL = 'ripple-trace-plan';

// Jira summaries are limited to 255 characters.
const MAX_SUMMARY = 250;

/** Items that get a task: definitely affected, and with something to do. */
export function taskItems(analysis) {
  return analysis.impacted.filter((item) => !item.conditional && item.taskVerb !== null && item.action !== 'CHANGED');
}

/** Sub-task summary, e.g. "Re-verify: TC-1: Bolus of exactly 25 U is delivered". */
export function taskSummary(item) {
  const text = `${item.taskVerb ?? item.actionLabel}: ${item.title || labelOf(item)}`;
  return text.length > MAX_SUMMARY ? `${text.slice(0, MAX_SUMMARY - 1)}…` : text;
}

/** ADF description for one task: what to do, why, and the standard it supports. */
export function taskDescription(item, analysis) {
  const paragraph = (content) => ({ type: 'paragraph', content });
  const text = (value, marks) => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value });
  const title = item.title || labelOf(item);
  const itemText = item.url ? text(title, [{ type: 'link', attrs: { href: item.url } }]) : text(title);
  return {
    type: 'doc',
    version: 1,
    content: [
      paragraph([text(`${item.actionLabel}: `, [{ type: 'strong' }]), itemText]),
      paragraph([text(`Why: ${item.why}.`)]),
      paragraph([text(`Ripple Trace supports evidence for IEC 62304 §7.4 and §8.2 change control. ${item.reference}.`)]),
      paragraph([
        text(`Created by Ripple Trace from the approved impact analysis of ${analysis.root.key} (fingerprint ${analysis.fingerprint.slice(0, 12)}, ${analysis.ruleset}).`),
      ]),
    ],
  };
}

/** Keep the original title format so record retries can find existing pages. */
export function recordTitle(analysis, approvedAt) {
  const date = approvedAt.slice(0, 10);
  return `Change Impact Analysis ${analysis.root.key} ${date} ${analysis.fingerprint.slice(0, 8)}`;
}

/** The stored ISO timestamp stays intact. Use the same explicit time zone
 * for every reader of this shared Confluence page, regardless of Forge's locale.
 */
function approvalTime(approvedAt) {
  const time = Date.parse(approvedAt);
  if (!Number.isFinite(time)) return 'Approval time unknown';
  const date = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return `${date.format(time)} UTC`;
}

// Older plans may lack reviewer identities. Only a known match means
// self-review, even though both unknown and self-review store false.
const REVIEW_TEXT = {
  yes: 'The approver differs from the reporter.',
  no: 'The approver is also the reporter. Independent review is recommended.',
  unknown: 'Reviewer independence is unknown. Independent review is recommended.',
};

/**
 * Build Confluence storage markup for a snapshot of the approved scope.
 * Escape text from Jira and Graph before embedding it. Match sub-tasks by
 * target key because recovered tasks can appear in a different order.
 * @param {object} analysis   From analyzeIssue (supported).
 * @param {object} approval   Saved reviewer details, timestamp, tasks and optional superseded fingerprint.
 * @param {string} siteUrl    Site origin.
 */
export function recordBody(analysis, approval, siteUrl) {
  const esc = xmlEscape;
  const link = (url, label) => (url ? `<a href="${esc(url)}">${esc(label)}</a>` : esc(label));
  const taskByItem = new Map((approval.tasks ?? []).map((t) => [t.itemKey, t.key]));
  const user = (accountId) => `<ac:link><ri:user ri:account-id="${esc(accountId)}" /></ac:link>`;
  const owner = (item) => item.owner?.accountId ? user(item.owner.accountId) : esc(item.owner?.displayName || 'Unassigned');
  const s = analysis.summary;
  const { deploymentNote, teamNote, visibility } = graphNotes(analysis);
  const { groups, more } = teamPreview(analysis.teams);
  const context = graphSummary(analysis.stats?.teamworkGraph) ?? 'Teamwork Graph context unavailable.';
  const independent = reviewerStatus(approval);

  const row = (item) =>
    `<tr><td>${esc(item.actionLabel)}${item.conditional ? ` (only if ${esc(item.via)} changes)` : ''}</td>` +
    `<td>${link(item.url, item.title || labelOf(item))}</td><td>${esc(item.typeLabel)}</td>` +
    `<td>${owner(item)}</td><td>${esc(item.trail?.join(' → ') || 'Direct change')}</td>` +
    `<td>${esc(item.why)}</td><td>${esc(item.reference)}</td>` +
    `<td>${taskByItem.has(item.key) ? link(`${siteUrl}/browse/${taskByItem.get(item.key)}`, taskByItem.get(item.key)) : ''}</td></tr>`;

  // Give all eight columns room so Confluence can avoid breaking words mid-line.
  const table = (items) =>
    items.length
      ? `<table data-layout="full-width"><tbody><tr><th>Action</th><th>Item</th><th>Type</th><th>Owner</th><th>Trace path</th><th>Why</th><th>Reference</th><th>Task</th></tr>${items.map(row).join('')}</tbody></table>`
      : '<p>None.</p>';

  const definite = analysis.impacted.filter((i) => !i.conditional);
  const conditional = analysis.impacted.filter((i) => i.conditional);

  return [
    '<p><em>Generated by Ripple Trace. This record supports evidence for IEC 62304 §7.4 and §8.2 change control. It does not by itself establish compliance.</em></p>',
    '<h2>Change</h2>',
    `<p>${link(analysis.root.url, `${analysis.root.key}: ${analysis.root.title}`)} (${esc(analysis.root.typeLabel)})</p>`,
    '<h3>Changed items</h3>',
    table(analysis.changed),
    '<h2>Approval</h2>',
    `<p>Approved by ${approval.accountId ? user(approval.accountId) : 'unknown'} · ${esc(approvalTime(approval.approvedAt))}.</p>`,
    `<p>Independent reviewer · ${independent}. ${REVIEW_TEXT[independent]} This check is advisory.</p>`,
    `<p>Rule set ${esc(analysis.ruleset)} · Fingerprint <code>${esc(analysis.fingerprint)}</code>.</p>`,
    `<p>${esc(RULESET_PROVENANCE)}</p>`,
    approval.supersedes ? `<p>Supersedes fingerprint <code>${esc(approval.supersedes)}</code>.</p>` : '',
    '<h2>Teamwork Graph</h2>',
    `<p>${esc(context)}</p>`,
    analysis.deployment?.warning ? `<p><strong>${esc(analysis.deployment.warning)}</strong></p>` : '',
    deploymentNote ? `<p>${esc(deploymentNote)}</p>` : '',
    ...(analysis.deployment?.deployments ?? []).map((d) =>
      `<p>${link(d.url, d.name)} · ${esc(d.environment || 'Unknown environment')} · ${esc(d.state)} · ${esc(d.keys.join(', '))}</p>`),
    ...groups.map((team) => `<p>${esc(team.name)} · ${esc(countLabel(team.items, 'affected item'))}</p>`),
    more ? `<p>${esc(more)}</p>` : '',
    teamNote ? `<p>${esc(teamNote)}</p>` : '',
    visibility ? `<p>${esc(visibility)}</p>` : '',
    '<h2>Summary</h2>',
    `<p>${countLabel(s.total, 'downstream item')} · ${s.definite} definitely affected · ${s.conditional} conditional. Safety-relevant · ${s.safetyRelevant ? 'yes' : 'no'}.</p>`,
    '<h2>Definitely affected</h2>',
    table(definite),
    '<h2>Affected only if a reviewed item changes</h2>',
    table(conditional),
  ].join('');
}
