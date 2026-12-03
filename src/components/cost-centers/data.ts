// Single source of truth for the Copilot cost centers → Azure subscriptions visual.
// Behavior follows GitHub Docs for GitHub Enterprise Cloud billed through Azure.

export type ModeId = 'default' | 'single' | 'multi';

export const MODES: Record<ModeId, { label: string }> = {
  default: { label: 'Default' },
  single: { label: 'Single subscription' },
  multi: { label: 'Multi subscription' },
};

export const MODE_ORDER: ModeId[] = ['default', 'single', 'multi'];

export const ENTERPRISE = 'Acme';

export type UserId = 'mona' | 'kai' | 'lee' | 'sam' | 'ray';

export type GroupId = 'frontend' | 'analytics' | 'platform' | 'contractors';

/**
 * The enterprise teams each cost center holds. A team member's Copilot charges go to the cost center the
 * team is assigned to.
 */
export const GROUPS: Record<GroupId, { members: UserId[] }> = {
  frontend: { members: ['mona', 'kai'] },
  analytics: { members: ['lee'] },
  platform: { members: ['sam'] },
  contractors: { members: ['ray'] },
};

export type CostCenterId = 'web' | 'data' | 'platform';

/** A row in the enterprise box: a cost center, the unassigned teams, or everything when there are no cost centers. */
export type RowId = CostCenterId | 'none' | 'all';

export const ROWS: Record<RowId, { name: string; tag: string; groups: GroupId[] }> = {
  web: { name: 'Web', tag: 'Cost center', groups: ['frontend'] },
  data: { name: 'Data', tag: 'Cost center', groups: ['analytics'] },
  platform: { name: 'Platform', tag: 'Cost center', groups: ['platform'] },
  none: { name: 'No cost center', tag: 'Unassigned', groups: ['contractors'] },
  all: { name: 'No cost centers', tag: 'Everyone', groups: ['frontend', 'analytics', 'platform', 'contractors'] },
};

export type SubId = 'enterprise' | 'web' | 'data';

export const SUBS: Record<SubId, { name: string; note: string; color: string }> = {
  enterprise: { name: 'Acme', note: 'Enterprise default', color: 'var(--cc-1)' },
  web: { name: 'Acme Web', note: 'Linked to Web', color: 'var(--cc-2)' },
  data: { name: 'Acme Data', note: 'Linked to Data', color: 'var(--cc-3)' },
};

export interface Row {
  id: RowId;
  /** True when the row has no linked subscription and falls back to the enterprise one. */
  fallback: boolean;
}

/** Rows billed to one subscription, listed top to bottom. */
export interface Group {
  sub: SubId;
  rows: Row[];
}

export const LAYOUT: Record<ModeId, Group[]> = {
  default: [{ sub: 'enterprise', rows: [{ id: 'all', fallback: false }] }],
  single: [
    {
      sub: 'enterprise',
      rows: [
        { id: 'web', fallback: false },
        { id: 'data', fallback: false },
        { id: 'platform', fallback: false },
        { id: 'none', fallback: true },
      ],
    },
  ],
  multi: [
    { sub: 'web', rows: [{ id: 'web', fallback: false }] },
    { sub: 'data', rows: [{ id: 'data', fallback: false }] },
    {
      sub: 'enterprise',
      rows: [
        { id: 'platform', fallback: true },
        { id: 'none', fallback: true },
      ],
    },
  ],
};

export const CONTROLS = {
  mode: 'Azure billing',
  hint: 'Select a team, cost center, or subscription',
  teamTag: 'Enterprise team',
  github: 'GitHub',
  azure: 'Azure',
  enterpriseTag: 'Enterprise',
  subTag: 'Azure subscription',
  noLink: 'no subscription linked',
  billedTo: 'Billed to',
  costCenters: (n: number) => (n ? `${n} cost centers` : 'no cost centers'),
};

export type Selection = { kind: 'team'; id: GroupId } | { kind: 'row'; id: RowId } | { kind: 'sub'; id: SubId };

export interface Explanation {
  lead: string;
  text: string;
  note?: string;
}

const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? 'nobody') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** The group, and the row inside it, that bills a given row or user in this mode. */
export function locate(mode: ModeId, find: (row: Row) => boolean) {
  for (const group of LAYOUT[mode]) {
    const row = group.rows.find(find);
    if (row) return { group, row };
  }
  return null;
}

const subName = (id: SubId) => (id === 'enterprise' ? `${ENTERPRISE}’s enterprise subscription` : SUBS[id].name);

const label = (g: GroupId) => `the ${g} team`;
const members = (g: GroupId) => list(GROUPS[g].members);
const seats = (g: GroupId) => {
  const n = GROUPS[g].members.length;
  return `${members(g)}’s Copilot ${n > 1 ? 'seats are' : 'seat is'}`;
};

const DEFAULT_INFO: Record<ModeId, Explanation> = {
  default: {
    lead: 'No cost centers.',
    text: 'Every Copilot seat in the enterprise is billed to the Azure subscription connected to Acme.',
  },
  single: {
    lead: 'One subscription, split by cost center.',
    text: 'Web, Data, and Platform are all linked to Acme’s subscription. It’s one bill, and the invoice lists each cost center separately.',
  },
  multi: {
    lead: 'Each cost center pays from its own subscription.',
    text: 'Web and Data bill Acme Web and Acme Data. Platform has no subscription linked and contractors is in no cost center, so both fall back to the enterprise subscription.',
    note: 'To pay from more than one Azure subscription, an enterprise needs cost centers.',
  },
};

/** One-sentence explanation of where the selection’s Copilot charges are billed. */
export function explain(mode: ModeId, sel: Selection | null): Explanation {
  if (!sel) return DEFAULT_INFO[mode];

  switch (sel.kind) {
    case 'team': {
      const g = sel.id;
      const { group, row } = locate(mode, (r) => ROWS[r.id].groups.includes(g))!;
      const lead = `${g}, an enterprise team.`;
      const note = 'Team members are charged to the cost center the team is assigned to. Assigning a user directly would take priority.';
      if (row.id === 'all') return { lead, text: `With no cost centers, ${seats(g)} billed to ${subName('enterprise')}.`, note };
      if (row.id === 'none') return { lead, text: `It isn’t assigned to a cost center, so ${seats(g)} billed to ${subName('enterprise')}.`, note };
      const cc = ROWS[row.id].name;
      return {
        lead,
        text: row.fallback
          ? `It’s in the ${cc} cost center, which has no subscription linked, so ${seats(g)} billed to ${subName('enterprise')}.`
          : `It’s in the ${cc} cost center, linked to ${subName(group.sub)}, so ${seats(g)} billed there.`,
        note,
      };
    }
    case 'row': {
      const r = ROWS[sel.id];
      const hit = locate(mode, (x) => x.id === sel.id)!;
      const held = list(r.groups.map(label));
      if (sel.id === 'all') {
        return { lead: 'No cost centers.', text: `Copilot seats in ${held} are all billed to ${subName('enterprise')}.` };
      }
      if (sel.id === 'none') {
        return {
          lead: 'No cost center.',
          text: `Nobody assigned ${held} to a cost center, so its members’ Copilot seats are billed to ${subName('enterprise')}.`,
          note: 'Taking a team out of a cost center sends its future charges back to the enterprise.',
        };
      }
      return {
        lead: `${r.name} cost center.`,
        text: hit.row.fallback
          ? `It holds ${held}, but no Azure subscription is linked, so those charges fall back to ${subName('enterprise')}.`
          : hit.group.sub === 'enterprise'
            ? `It holds ${held} and is linked to ${subName('enterprise')}, like the other cost centers, so its charges get their own invoice line.`
            : `It holds ${held} and is linked to ${subName(hit.group.sub)}, so that’s where its charges go.`,
        note: 'A cost center can also hold organizations, repositories, and individual users.',
      };
    }
    case 'sub': {
      const group = LAYOUT[mode].find((g) => g.sub === sel.id)!;
      const groups = list(group.rows.flatMap((r) => ROWS[r.id].groups.map(label)));
      if (sel.id !== 'enterprise') {
        return {
          lead: `${SUBS[sel.id].name}, an Azure subscription.`,
          text: `Only the ${ROWS[sel.id].name} cost center is linked to it, so it pays for ${groups}.`,
          note: 'Several cost centers could share it too: there’s no limit per subscription.',
        };
      }
      return {
        lead: 'Acme, the enterprise subscription.',
        text:
          mode === 'default'
            ? `It’s connected to the Acme enterprise and pays for every Copilot seat: ${groups}.`
            : mode === 'single'
              ? `Every cost center is linked to it, so it pays for ${groups}, with each cost center on its own line.`
              : 'It pays for anything not billed elsewhere: Platform, which has no subscription linked, and contractors, which is in no cost center.',
      };
    }
  }
}
