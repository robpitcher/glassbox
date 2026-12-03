<script lang="ts">
  import InfoBar from '../ui/InfoBar.svelte';
  import SectionHead from '../ui/SectionHead.svelte';
  import SegmentedToggle from '../ui/SegmentedToggle.svelte';
  import {
    CONTROLS,
    ENTERPRISE,
    GROUPS,
    LAYOUT,
    MODES,
    MODE_ORDER,
    ROWS,
    SUBS,
    explain,
    type Group,
    type ModeId,
    type RowId,
    type GroupId,
    type Selection,
    type SubId,
  } from './data';

  interface Props {
    initialMode?: ModeId;
  }

  let { initialMode = 'multi' }: Props = $props();

  let modeId = $state<ModeId>(initialMode);
  let selection = $state<Selection | null>(null);

  const groups = $derived(LAYOUT[modeId]);
  const rowCount = $derived(groups.reduce((n, g) => n + g.rows.length, 0));
  const ccCount = $derived(groups.flatMap((g) => g.rows).filter((r) => r.id !== 'none' && r.id !== 'all').length);
  const info = $derived(explain(modeId, selection));

  // Each group's first grid row. Row 1 holds the column labels, row 2 the enterprise header.
  const starts = $derived.by(() => {
    let next = 3;
    return groups.map((g) => {
      const start = next;
      next += g.rows.length;
      return start;
    });
  });

  const key = (s: Selection) => `${s.kind}:${s.id}`;
  const selectedKey = $derived(selection ? key(selection) : null);

  // Everything on the selection's billing path stays lit; the rest dims.
  const lit = $derived.by(() => {
    const keys = new Set<string>();
    const s = selection;
    if (!s) return keys;
    keys.add(key(s));
    const addGroup = (g: Group, rowIds?: RowId[]) => {
      keys.add(`sub:${g.sub}`);
      for (const r of g.rows) {
        if (rowIds && !rowIds.includes(r.id)) continue;
        keys.add(`row:${r.id}`);
        ROWS[r.id].groups.forEach((t) => keys.add(`team:${t}`));
      }
    };
    for (const g of groups) {
      if (s.kind === 'sub' && g.sub === s.id) addGroup(g);
      for (const r of g.rows) {
        if (s.kind === 'row' && r.id === s.id) addGroup(g, [r.id]);
        if (s.kind === 'team' && ROWS[r.id].groups.includes(s.id)) {
          keys.add(`row:${r.id}`);
          keys.add(`sub:${g.sub}`);
        }
      }
    }
    return keys;
  });

  const tone = (s: Selection) => {
    if (!selection) return '';
    const k = key(s);
    if (k === selectedKey) return 'is-selected';
    return lit.has(k) ? 'is-lit' : 'is-dim';
  };

  const legTone = (g: Group, row: RowId) => (!selection ? '' : lit.has(`row:${row}`) && lit.has(`sub:${g.sub}`) ? 'is-lit' : 'is-dim');
  const trunkTone = (g: Group) => (!selection ? '' : lit.has(`sub:${g.sub}`) ? 'is-lit' : 'is-dim');

  function select(s: Selection) {
    selection = selectedKey === key(s) ? null : s;
  }

  function setMode(next: ModeId) {
    modeId = next;
    selection = null;
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') selection = null;
  }

  const modeOptions = MODE_ORDER.map((id) => ({ id, label: MODES[id].label }));
  const pct = (i: number, n: number) => `${((i + 0.5) / n) * 100}%`;
</script>

<!--
  THESIS: Copilot charges follow the user; a cost center decides which Azure subscription pays, and anything unlinked falls back to the enterprise's.
  STORY: Flip between no cost centers, cost centers sharing one subscription, and cost centers split across subscriptions; select an enterprise team, cost center, or subscription to trace the bill.
  FORM: One enterprise box of cost center rows on the GitHub side, dashed connectors fanning out to subscription boxes on the Azure side. Below 650px the connectors give way to a "Billed to" pill on each row.
-->
{#snippet team(id: GroupId)}
  {@const members = GROUPS[id].members}
  <button
    type="button"
    class="team {tone({ kind: 'team', id })}"
    aria-pressed={selectedKey === `team:${id}`}
    aria-label={`${id}, enterprise team, members ${members.join(' and ')}`}
    onclick={() => select({ kind: 'team', id })}
  >
    <span class="avatars" aria-hidden="true">
      {#each members as m (m)}<span class="initial">{m[0].toUpperCase()}</span>{/each}
    </span>
    <span>{id}</span>
  </button>
{/snippet}

<section class="visual" aria-labelledby="cost-centers-title" {onkeydown}>
  <SectionHead n={1} id="cost-centers-title" title="Who pays for each seat">
    Enterprise teams sit in cost centers. A cost center decides which Azure subscription pays for its members’ Copilot seats.
  </SectionHead>

  <div class="visual-controls">
    <span class="visual-label" id="cost-centers-mode-label">{CONTROLS.mode}</span>
    <SegmentedToggle options={modeOptions} value={modeId} onchange={setMode} labelledby="cost-centers-mode-label" wrap />
    <span class="visual-hint">{CONTROLS.hint}</span>
  </div>

  <div class="stage" class:has-selection={selection !== null} style:--rows={rowCount}>
    <span class="visual-label col-github">{CONTROLS.github}</span>
    <span class="visual-label col-azure">{CONTROLS.azure}</span>

    <div class="enterprise">
      <div class="enterprise-head">
        <span class="tag tag-enterprise">{CONTROLS.enterpriseTag}</span>
        <strong>{ENTERPRISE}</strong>
        <span class="enterprise-count">{CONTROLS.costCenters(ccCount)}</span>
      </div>

      {#each groups as g, gi (g.sub)}
        {#each g.rows as r, ri (r.id)}
          {@const row = ROWS[r.id]}
          {@const cc = r.id !== 'none' && r.id !== 'all'}
          <div
            class="row {tone({ kind: 'row', id: r.id })}"
            class:unassigned={!cc}
            style:--r={starts[gi] + ri - 1}
            style:--sub={SUBS[g.sub].color}
          >
            <button
              type="button"
              class="row-name"
              aria-pressed={selectedKey === `row:${r.id}`}
              aria-label={`${row.name}${cc ? ' cost center' : ''}, billed to ${SUBS[g.sub].name}`}
              onclick={() => select({ kind: 'row', id: r.id })}
            >
              <span class="tag tag-row">{row.tag}</span>
              <strong>{row.name}</strong>
              {#if cc && r.fallback}<small>{CONTROLS.noLink}</small>{/if}
            </button>
            <div class="teams" role="group" aria-label={`Enterprise teams in ${row.name}`}>
              {#each row.groups as t (t)}{@render team(t)}{/each}
            </div>
            <span class="billed-to"><span>{CONTROLS.billedTo}</span> {SUBS[g.sub].name}</span>
          </div>
        {/each}
      {/each}
    </div>

    {#each groups as g, gi (g.sub)}
      {@const n = g.rows.length}
      <div class="connector" style:--r={starts[gi]} style:--span={n} style:--sub={SUBS[g.sub].color} aria-hidden="true">
        <svg class="lines">
          {#each g.rows as r, ri (r.id)}
            <line class={legTone(g, r.id)} x1="0" x2={n > 1 ? '50%' : '100%'} y1={pct(ri, n)} y2={pct(ri, n)} />
          {/each}
          {#if n > 1}
            <line class={trunkTone(g)} x1="50%" x2="50%" y1={pct(0, n)} y2={pct(n - 1, n)} />
            <line class={trunkTone(g)} x1="50%" x2="100%" y1="50%" y2="50%" />
          {/if}
        </svg>
        <svg class="head {trunkTone(g)}" viewBox="0 0 10 10"><path d="M1 1.5 9 5 1 8.5Z" /></svg>
      </div>

      <button
        type="button"
        class="sub {tone({ kind: 'sub', id: g.sub })}"
        style:--r={starts[gi]}
        style:--span={n}
        style:--sub={SUBS[g.sub].color}
        aria-pressed={selectedKey === `sub:${g.sub}`}
        onclick={() => select({ kind: 'sub', id: g.sub as SubId })}
      >
        <span class="tag tag-sub">{CONTROLS.subTag}</span>
        <strong>{SUBS[g.sub].name}</strong>
        <small>{SUBS[g.sub].note}</small>
      </button>
    {/each}
  </div>

  <InfoBar lead={info.lead} text={info.text} note={info.note} />
</section>

<style>
  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }

  button:focus-visible {
    outline: 2px solid var(--accent-2);
    outline-offset: 2px;
  }

  /*
    One grid shared by both sides: column 1 is the enterprise box, column 2 the connectors, column 3 the
    subscriptions. The enterprise box is a row subgrid, so each cost center shares a track with its
    connector leg and its subscription. Tracks are equal height, so the legs can sit at fixed percentages.
  */
  .stage {
    --pad: 0.75rem;
    display: grid;
    grid-template-columns: minmax(0, 19rem) minmax(3.5rem, 10rem) minmax(0, 15rem);
    grid-template-rows: auto auto repeat(var(--rows), minmax(4.75rem, 1fr)) var(--pad);
    justify-content: center;
    margin-top: 1.25rem;
  }

  .visual-label {
    padding-bottom: 0.55rem;
  }

  .col-github {
    grid-area: 1 / 1;
  }

  .col-azure {
    grid-area: 1 / 3;
  }

  .is-lit,
  .is-selected,
  .is-dim {
    transition:
      color var(--dur) var(--ease),
      background var(--dur) var(--ease),
      border-color var(--dur) var(--ease),
      box-shadow var(--dur) var(--ease);
  }

  /* Tags */
  .tag {
    justify-self: start;
    padding: 0.25rem 0.5rem;
    border-radius: 0.4rem;
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.12em;
    line-height: 1;
    text-transform: uppercase;
  }

  .tag-enterprise {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--accent);
  }

  .tag-row {
    background: color-mix(in srgb, var(--cc-4) 18%, transparent);
    color: var(--cc-4);
  }

  .tag-sub {
    background: color-mix(in srgb, var(--sub) 18%, transparent);
    color: var(--sub);
  }

  /* Enterprise */
  .enterprise {
    display: grid;
    grid-template-rows: subgrid;
    grid-area: 2 / 1 / -1 / 2;
    padding: 0 var(--pad);
    border: 1.5px solid color-mix(in srgb, var(--accent) 45%, var(--border));
    border-radius: calc(var(--radius) + 2px);
    background: color-mix(in srgb, var(--accent) 5%, transparent);
  }

  .enterprise-head {
    grid-row: 1;
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.85rem 0 0.45rem;
  }

  .enterprise-head strong {
    font-size: 1.3rem;
    letter-spacing: -0.02em;
  }

  .enterprise-count {
    margin-left: auto;
    color: var(--muted);
    font-size: 0.8rem;
  }

  /* Cost center rows */
  .row {
    display: grid;
    align-content: center;
    gap: 0.5rem;
    grid-row: var(--r);
    margin: 0.25rem 0;
    padding: 0.6rem 0.75rem;
    border: 1.5px solid color-mix(in srgb, var(--cc-4) 55%, transparent);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--cc-4) 8%, var(--surface-solid));
  }

  .row.unassigned {
    border-style: dashed;
    border-color: var(--border-strong);
    background: transparent;
  }

  .row.unassigned .tag-row {
    background: color-mix(in srgb, var(--muted) 14%, transparent);
    color: var(--muted);
  }

  .row.is-selected {
    border-color: var(--accent-2);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-2) 22%, transparent);
  }

  .row.is-lit {
    border-color: color-mix(in srgb, var(--accent-2) 60%, var(--border));
  }

  .row.is-dim {
    border-color: var(--border);
    background: transparent;
  }

  .row.is-dim .row-name {
    color: var(--muted);
  }

  .row.is-dim .tag-row {
    background: color-mix(in srgb, var(--muted) 14%, transparent);
    color: var(--muted);
  }

  .row-name {
    display: grid;
    gap: 0.25rem;
    justify-items: start;
    padding: 0.15rem 0.3rem;
    margin: -0.15rem -0.3rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    text-align: left;
  }

  .row-name:hover {
    border-color: var(--border-strong);
  }

  .row-name strong {
    font-size: 1rem;
  }

  .row-name small {
    color: var(--warn);
    font-size: 0.72rem;
    font-weight: 700;
  }

  .teams {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .team {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.2rem 0.75rem 0.2rem 0.25rem;
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-pill);
    background: var(--surface-solid);
    font-size: 0.85rem;
    font-weight: 750;
  }

  .team:hover {
    border-color: var(--accent);
  }

  .avatars {
    display: inline-flex;
  }

  .initial {
    display: grid;
    place-items: center;
    width: 1.45rem;
    height: 1.45rem;
    border: 1.5px solid var(--surface-solid);
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--accent) 22%, var(--surface-solid));
    color: var(--accent);
    font-size: 0.66rem;
    font-weight: 800;
  }

  .initial + .initial {
    margin-left: -0.35rem;
  }

  .team.is-selected {
    border-color: var(--accent-2);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent-2) 22%, transparent);
  }

  .team.is-dim {
    border-color: var(--border);
    color: var(--muted);
  }

  .team.is-dim .initial {
    background: transparent;
    color: var(--muted);
  }

  /* Only shown when the connectors collapse. */
  .billed-to {
    display: none;
    justify-self: start;
    padding: 0.2rem 0.6rem;
    border: 1px dashed color-mix(in srgb, var(--sub) 70%, transparent);
    border-radius: var(--radius-pill);
    color: var(--sub);
    font-size: 0.75rem;
    font-weight: 750;
  }

  .billed-to span {
    color: var(--muted);
  }

  /* Connectors: legs start at each cost center's edge, cross the enterprise border, and meet at a trunk. */
  .connector {
    position: relative;
    z-index: 1;
    grid-row: var(--r) / span var(--span);
    grid-column: 2;
    margin-left: calc(-1 * var(--pad) - 1.5px);
  }

  .lines {
    position: absolute;
    inset: 0 0.55rem 0 0;
    width: calc(100% - 0.55rem);
    height: 100%;
    overflow: visible;
  }

  .lines line {
    stroke: var(--sub);
    stroke-width: 1.6;
    stroke-dasharray: 5 4;
    stroke-linecap: round;
  }

  .head {
    position: absolute;
    top: 50%;
    right: 0;
    width: 0.6rem;
    height: 0.6rem;
    transform: translateY(-50%);
    fill: var(--sub);
  }

  .lines line.is-dim {
    stroke: var(--border-strong);
  }

  .head.is-dim {
    fill: var(--border-strong);
  }

  /* Subscriptions */
  .sub {
    display: grid;
    gap: 0.4rem;
    align-self: center;
    justify-items: start;
    grid-row: var(--r) / span var(--span);
    grid-column: 3;
    padding: 0.85rem;
    border: 1.5px solid color-mix(in srgb, var(--sub) 60%, var(--border));
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--sub) 8%, var(--surface-solid));
    text-align: left;
  }

  .sub:hover {
    border-color: var(--sub);
  }

  .sub strong {
    font-size: 1.05rem;
  }

  .sub small {
    color: var(--muted);
    font-size: 0.78rem;
  }

  .sub.is-selected {
    border-color: var(--sub);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--sub) 24%, transparent);
  }

  .sub.is-dim {
    border-color: var(--border);
    background: transparent;
    color: var(--muted);
  }

  .sub.is-dim .tag-sub {
    background: color-mix(in srgb, var(--muted) 14%, transparent);
    color: var(--muted);
  }

  @container (max-width: 650px) {
    .stage {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: none;
      gap: 0.6rem;
    }

    .col-github,
    .col-azure {
      grid-area: auto;
      padding-bottom: 0;
    }

    .col-azure {
      margin-top: 0.6rem;
    }

    .enterprise {
      grid-area: auto;
      grid-template-rows: none;
      padding-bottom: var(--pad);
    }

    .row,
    .sub,
    .enterprise-head {
      grid-row: auto;
      grid-column: auto;
    }

    .row {
      margin: 0.25rem 0;
    }

    .connector {
      display: none;
    }

    .billed-to {
      display: inline-block;
    }

    .col-azure {
      order: 1;
    }

    .sub {
      order: 2;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .is-lit,
    .is-selected,
    .is-dim {
      transition: none;
    }
  }
</style>
