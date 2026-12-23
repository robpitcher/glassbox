<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    ANSWER_CLASHES,
    CHOICE_CLASHES,
    CONFLICT_TEXT,
    CONFLICTS,
    DECISIONS,
    NAME,
    NAME_DOC_SUBDOMAIN,
    NOT_APPLICABLE,
    QUESTIONS,
    QUESTION_BY_ID,
    QUIZ,
    RATIONALE,
    REGIONS,
    REVIEW,
    STAGES,
    STORAGE_KEY,
    UNDECIDED,
    type Clash,
    type DecisionId,
    type Question,
    type QuestionId,
    type StageId,
  } from './data';

  type Answers = Partial<Record<QuestionId, string>>;
  type Step = QuestionId | 'review';
  type IdentityKey = keyof typeof RATIONALE.identity;
  /** Why an option can't be picked: the other value it clashes with, and the reason. */
  type Block = { by: string; reason: string };

  const SHORTCODE_RE = /^[a-z0-9]{3,8}$/;
  const SUBDOMAIN_RE = /^[a-z0-9]{1,40}$/;

  let answers = $state<Answers>({});
  let name = $state('');
  let enterpriseName = $state('');
  let overrides = $state<Partial<Record<DecisionId, string>>>({});
  let notes = $state<Partial<Record<DecisionId, string>>>({});
  let current = $state<Step>('hosting');
  let loaded = $state(false);
  let copyNote = $state<string | undefined>();
  let heading: HTMLElement | undefined = $state();

  const isRegion = (v?: string) => !!v && v in REGIONS;

  /** The account model the answers point to, and which rationale explains it. */
  function suggestIdentity(a: Answers): { value: string; key: IdentityKey } {
    if (a.hosting === 'server') return { value: 'instance', key: 'instance' };
    const c = a.collaboration;
    if (isRegion(a.residency)) {
      return c === 'same' ? { value: UNDECIDED, key: 'undecided' } : { value: 'emu', key: 'emuResidency' };
    }
    if (!c || c === 'unknown' || !a.lifecycle || a.lifecycle === 'unknown') return { value: UNDECIDED, key: 'undecided' };
    if (c === 'same') {
      return a.lifecycle === 'idp' ? { value: UNDECIDED, key: 'undecided' } : { value: 'personal', key: 'personalOutside' };
    }
    return a.lifecycle === 'idp' ? { value: 'emu', key: 'emu' } : { value: 'personal', key: 'personal' };
  }

  function applies(q: Question, a: Answers): boolean {
    const server = a.hosting === 'server';
    switch (q.id) {
      case 'residency':
      case 'collaboration':
      case 'isolation':
        return !server;
      case 'lifecycle':
        return !server && !isRegion(a.residency);
      case 'idp': {
        const id = suggestIdentity(a).value;
        return !server && (id === 'emu' || id === UNDECIDED);
      }
      default:
        return true;
    }
  }

  const active = $derived(QUESTIONS.filter((q) => applies(q, answers)));
  const question = $derived(current === 'review' ? null : QUESTION_BY_ID[current]);
  const index = $derived(question ? active.findIndex((q) => q.id === question.id) : active.length);

  // Suggested choices come from answers; effective choices layer the reader's edits on top.
  const suggested = $derived.by(() => {
    const a = answers;
    const pick = (v: string | undefined, map: Record<string, string>) => (v && map[v]) || UNDECIDED;
    return {
      hosting: pick(a.hosting, { cloud: 'cloud', server: 'server' }),
      residency: a.hosting === 'server' ? NOT_APPLICABLE : pick(a.residency, { none: 'github', eu: 'eu', australia: 'australia', us: 'us', japan: 'japan', brazil: 'brazil', india: 'india' }),
      identity: suggestIdentity(a).value,
      enterprises: a.hosting === 'server' ? NOT_APPLICABLE : pick(a.isolation, { none: 'single', entity: 'separate' }),
      orgs: pick(a.orgs, { shared: 'single', boundary: 'red-green', units: 'per-unit', teams: 'single' }),
    };
  });

  const choice = $derived.by(() => {
    const hosting = overrides.hosting ?? suggested.hosting;
    const residency = overrides.residency ?? suggested.residency;
    const identity = overrides.identity ?? suggested.identity;
    const noIdp = hosting === 'server' || identity === 'personal' || identity === 'instance';
    const idpSuggested = noIdp ? NOT_APPLICABLE : (answers.idp && answers.idp !== 'unknown' ? answers.idp : UNDECIDED);
    return {
      hosting,
      residency,
      identity,
      idpSuggested,
      idp: overrides.idp ?? idpSuggested,
      enterpriseName: enterpriseName.trim(),
      name,
      enterprises: overrides.enterprises ?? suggested.enterprises,
      orgs: overrides.orgs ?? suggested.orgs,
    };
  });

  const subdomain = $derived(isRegion(choice.residency));
  const needsShortName = $derived(subdomain || (choice.hosting !== 'server' && choice.identity !== 'personal' && choice.identity !== 'instance'));
  const nameValid = $derived(!name || (subdomain ? SUBDOMAIN_RE : SHORTCODE_RE).test(name));
  const nameHint = $derived(subdomain ? NAME.subdomainHint : NAME.shortcodeHint);

  function optionLabel(id: DecisionId, value: string): string {
    if (id === 'enterpriseName') return value || 'Not chosen';
    if (id === 'name') {
      if (!needsShortName) return 'Not applicable';
      if (!value) return 'Not chosen';
      return subdomain && nameValid ? NAME.subdomainPreview(value) : value;
    }
    return DECISIONS.find((d) => d.id === id)?.options.find((x) => x.id === value)?.label ?? value;
  }

  function rationaleFor(id: DecisionId, value: string): string {
    const a = answers;
    switch (id) {
      case 'enterpriseName':
        return value ? NAME.enterpriseRationale : NAME.enterpriseEmpty;
      case 'hosting':
        return RATIONALE.hosting[value as keyof typeof RATIONALE.hosting] ?? RATIONALE.hosting.undecided;
      case 'residency':
        if (isRegion(value)) return RATIONALE.residency.region(REGIONS[value]);
        return value === 'github' ? RATIONALE.residency.github : value === NOT_APPLICABLE ? RATIONALE.residency.na : RATIONALE.residency.undecided;
      case 'identity': {
        if (value === 'emu') {
          const base = isRegion(choice.residency) ? RATIONALE.identity.emuResidency : RATIONALE.identity.emu;
          return a.collaboration === 'separate' ? `${base} ${RATIONALE.identity.separate}` : base;
        }
        if (value === 'personal') return a.collaboration === 'same' ? RATIONALE.identity.personalOutside : RATIONALE.identity.personal;
        if (value === 'instance') return RATIONALE.identity.instance;
        return RATIONALE.identity.undecided;
      }
      case 'idp':
        if (value === NOT_APPLICABLE) return choice.hosting === 'server' ? RATIONALE.idp.server : RATIONALE.idp.personal;
        if (value === UNDECIDED) return RATIONALE.idp.undecided;
        return `${RATIONALE.idp[value as 'entra' | 'okta' | 'ping' | 'other']} ${RATIONALE.idp.change}`;
      case 'name':
        if (!needsShortName) return RATIONALE.name.na;
        if (!value) return RATIONALE.name.empty;
        if (!nameValid) return RATIONALE.name.invalid(nameHint);
        return subdomain ? RATIONALE.name.subdomain(value) : RATIONALE.name.shortcode(value);
      case 'enterprises':
        return RATIONALE.enterprises[value as keyof typeof RATIONALE.enterprises] ?? RATIONALE.enterprises.undecided;
      case 'orgs':
        if (value === 'single') return a.orgs === 'teams' ? RATIONALE.orgs.fromTeams : RATIONALE.orgs.single;
        if (value === 'red-green') return RATIONALE.orgs.redGreen;
        if (value === 'per-unit') return RATIONALE.orgs.perUnit;
        return RATIONALE.orgs.undecided;
    }
  }

  const suggestedFor = (id: DecisionId): string | undefined =>
    id === 'idp' ? choice.idpSuggested : id === 'name' || id === 'enterpriseName' ? undefined : suggested[id as keyof typeof suggested];

  const decisionLabel = (id: DecisionId) => DECISIONS.find((d) => d.id === id)?.label ?? id;

  /** Finds the value already picked elsewhere that makes `id` incompatible for `key`. */
  function findBlock<K extends string>(
    clashes: Clash<K>[],
    key: K,
    id: string,
    values: Partial<Record<K, string>>,
    name: (k: K, v: string) => string,
  ): Block | undefined {
    for (const c of clashes) {
      for (const [mine, other] of [[c.a, c.b], [c.b, c.a]]) {
        if (c.prerequisite && mine === c.a) continue;
        if (mine[0] !== key || !mine[1].includes(id)) continue;
        const v = values[other[0]];
        if (v && other[1].includes(v)) return { by: name(other[0], v), reason: c.reason };
      }
    }
  }

  // Answers to skipped questions don't count, so they can't block anything.
  const liveAnswers = $derived(
    Object.fromEntries(Object.entries(answers).filter(([q]) => applies(QUESTION_BY_ID[q as QuestionId], answers))) as Answers,
  );

  const answerBlock = (q: QuestionId, id: string) =>
    findBlock(ANSWER_CLASHES, q, id, liveAnswers, (k) => QUESTION_BY_ID[k].label);

  function choiceBlock(d: DecisionId, id: string): Block | undefined {
    const clash = findBlock(CHOICE_CLASHES, d, id, choice, (k, v) => `${decisionLabel(k)}: ${optionLabel(k, v)}`);
    if (clash) return clash;

    function withAnswer(q: QuestionId, reason: string): Block {
      const { label, answers } = QUESTION_BY_ID[q];
      const value = liveAnswers[q];
      return { by: `${label}: ${answers.find((answer) => answer.id === value)?.label ?? value}`, reason };
    }

    if (liveAnswers.collaboration === 'same') {
      if (d === 'residency' && isRegion(id)) return withAnswer('collaboration', CONFLICTS.residencyCollab);
      if (d === 'identity' && id === 'emu') return withAnswer('collaboration', CONFLICTS.emuCollab);
    }
    if (d === 'identity' && id === 'personal' && liveAnswers.lifecycle === 'idp') {
      return withAnswer('lifecycle', CONFLICTS.personalLifecycle);
    }
  }

  /** Drops saved answers and edits that became incompatible, such as after an earlier answer changed. */
  function prune() {
    for (const q of QUESTIONS) {
      const v = answers[q.id];
      if (v && answerBlock(q.id, v)) {
        const { [q.id]: _, ...rest } = answers;
        answers = rest;
      }
    }
    for (const id of Object.keys(overrides) as DecisionId[]) {
      const v = overrides[id];
      if (v && choiceBlock(id, v)) {
        const { [id]: _, ...rest } = overrides;
        overrides = rest;
      }
    }
  }

  const rows = $derived(
    DECISIONS.map((d) => {
      const value = choice[d.id];
      const sug = suggestedFor(d.id);
      const changed = sug !== undefined && overrides[d.id] !== undefined && overrides[d.id] !== sug;
      // Guard against a combination that already clashes, such as one restored from saved state.
      const conflict = d.options.length ? choiceBlock(d.id, value) : undefined;
      const open = d.id === 'name' ? needsShortName && (!value || !nameValid)
        : d.id === 'enterpriseName' ? !value : !!conflict || value === UNDECIDED;
      return {
        decision: d,
        value,
        conflict,
        rationale: rationaleFor(d.id, value),
        override: changed ? RATIONALE.override(optionLabel(d.id, sug!)) : undefined,
        open,
        doc: d.id === 'name' && subdomain ? NAME_DOC_SUBDOMAIN : d.doc,
      };
    }),
  );

  const openCount = $derived(rows.filter((r) => r.open).length);
  const currentStage = $derived(question ? question.stage : 'review');
  const stageReachable = (s: StageId) => s === 'review' || active.some((q) => q.stage === s);
  const stageDone = (s: StageId) => s !== 'review' && active.filter((q) => q.stage === s).every((q) => (q.id === 'name' ? !!enterpriseName.trim() && (!needsShortName || (!!name && nameValid)) : !!answers[q.id]));

  async function go(step: Step, focus = true) {
    current = step;
    copyNote = undefined;
    if (!focus) return;
    await tick();
    heading?.focus();
  }

  function goStage(s: StageId) {
    if (s === 'review') return go('review');
    const q = active.find((x) => x.stage === s);
    if (q) go(q.id);
  }

  const answered = $derived(question ? (question.id === 'name' ? !needsShortName || nameValid : !!answers[question.id]) : true);

  function next() {
    if (!question || !answered) return;
    const list = QUESTIONS.filter((q) => applies(q, answers));
    const i = list.findIndex((q) => q.id === question.id);
    go(list[i + 1]?.id ?? 'review');
  }

  function back() {
    if (current === 'review') return go(active[active.length - 1].id);
    if (index > 0) go(active[index - 1].id);
  }

  function choose(id: string) {
    if (!question) return;
    answers = { ...answers, [question.id]: id };
    prune();
  }

  function setOverride(id: DecisionId, value: string) {
    const { [id]: _, ...rest } = overrides;
    overrides = value === suggestedFor(id) ? rest : { ...rest, [id]: value };
  }

  function reset() {
    answers = {};
    name = '';
    enterpriseName = '';
    overrides = {};
    notes = {};
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    go('hosting');
  }

  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim();

  function markdown(): string {
    const head = REVIEW.markdownHeader;
    const lines = [REVIEW.markdownTitle, '', `| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`];
    for (const r of rows) {
      const clash = r.conflict && `${CONFLICT_TEXT.blocked(r.conflict.by)} ${r.conflict.reason}`;
      const why = [clash, r.rationale, r.override].filter(Boolean).join(' ');
      lines.push(
        `| ${[r.decision.label, optionLabel(r.decision.id, r.value), r.decision.impact, why, notes[r.decision.id] ?? ''].map(cell).join(' | ')} |`,
      );
    }
    return lines.join('\n') + '\n';
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown());
      copyNote = REVIEW.copied;
    } catch {
      copyNote = REVIEW.copyFailed;
    }
  }

  onMount(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        answers = s.answers ?? {};
        name = typeof s.name === 'string' ? s.name : '';
        enterpriseName = typeof s.enterpriseName === 'string' ? s.enterpriseName : '';
        overrides = s.overrides ?? {};
        notes = s.notes ?? {};
        prune();
        const step = s.current as Step;
        current = step === 'review' || QUESTIONS.some((q) => q.id === step && applies(q, answers)) ? step : 'hosting';
      }
    } catch {}
    loaded = true;
  });

  $effect(() => {
    const data = JSON.stringify({ answers, name, enterpriseName, overrides, notes, current });
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, data);
    } catch {}
  });
</script>

<section class="quiz" aria-label={QUIZ.label}>
  <nav class="steps" aria-label={QUIZ.trailLabel}>
    <ol>
      {#each STAGES as s (s.id)}
        <li>
          <button
            type="button"
            class:is-current={currentStage === s.id}
            class:is-done={stageDone(s.id)}
            aria-current={currentStage === s.id ? 'step' : undefined}
            disabled={!stageReachable(s.id)}
            onclick={() => goStage(s.id)}
          >
            {s.label}
          </button>
        </li>
      {/each}
    </ol>
  </nav>

  {#if question}
    <form class="step" onsubmit={(e) => (e.preventDefault(), next())}>
      <p class="count">{QUIZ.step(index + 1, active.length)}</p>
      <fieldset>
        <legend>
          <h2 tabindex="-1" bind:this={heading}>{question.prompt}</h2>
        </legend>
        <p class="desc">{question.description}</p>

        {#if question.id === 'name'}
          <label class="field">
            <span class="field-label">{NAME.enterpriseLabel}</span>
            <input type="text" bind:value={enterpriseName} placeholder={NAME.enterprisePlaceholder} autocomplete="off" />
          </label>
          {#if needsShortName}
            <label class="field">
              <span class="field-label">{subdomain ? NAME.subdomainLabel : NAME.shortcodeLabel}</span>
              <input
                type="text"
                bind:value={name}
                placeholder={NAME.placeholder}
                autocomplete="off"
                spellcheck="false"
                maxlength="40"
                aria-invalid={!nameValid}
                aria-describedby="ad-name-hint"
              />
              <span id="ad-name-hint" class="hint" class:bad={!nameValid}>
                {nameHint}
                {#if nameValid}{NAME.availability} {(subdomain ? NAME.subdomainPreview : NAME.shortcodePreview)(name || NAME.placeholder)}{/if}
              </span>
            </label>
          {/if}
        {:else}
          <div class="options">
            {#each question.answers as a (a.id)}
              {@const block = answerBlock(question.id, a.id)}
              <label class="option" class:is-blocked={block}>
                <input
                  type="radio"
                  name="ad-{question.id}"
                  value={a.id}
                  checked={answers[question.id] === a.id}
                  disabled={!!block}
                  aria-describedby={block ? `ad-block-${question.id}-${a.id}` : undefined}
                  onchange={() => choose(a.id)}
                />
                <span>
                  <b>{a.label}</b>
                  {#if block}
                    <small class="blocked" id="ad-block-{question.id}-{a.id}">{CONFLICT_TEXT.selection(block.by)}</small>
                  {:else}
                    <small>{a.detail}</small>
                  {/if}
                </span>
              </label>
            {/each}
          </div>
        {/if}
      </fieldset>

      {#if question.id !== 'name' || needsShortName}
        <p class="why">
          <strong>{QUIZ.whyLabel}:</strong>
          {question.context.title}.
          {question.id === 'name' && subdomain ? NAME.subdomainImpact : question.context.text}
          <a href={question.id === 'name' && subdomain ? NAME_DOC_SUBDOMAIN : question.doc.href} target="_blank" rel="noopener">{question.id === 'name' && subdomain ? NAME.subdomainDoc : question.doc.label}</a>
        </p>
      {/if}

      <div class="nav">
        {#if index > 0}<button type="button" class="btn" onclick={back}>{QUIZ.back}</button>{/if}
        <button type="submit" class="btn primary" disabled={!answered}>
          {index === active.length - 1 ? QUIZ.finish : QUIZ.next}
        </button>
      </div>
    </form>
  {:else}
    <div class="review">
      <h2 tabindex="-1" bind:this={heading}>{REVIEW.title}</h2>
      <p class="desc">{REVIEW.description}</p>
      <p class="status">{REVIEW.status(rows.length - openCount, rows.length, openCount)}</p>

      <table>
        <thead>
          <tr>
            <th scope="col">{REVIEW.columns.decision}</th>
            <th scope="col">{REVIEW.columns.choice}</th>
            <th scope="col">{REVIEW.columns.rationale}</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as r (r.decision.id)}
            {@const d = r.decision}
            <tr class:is-open={r.open}>
              <th scope="row">
                <b>{d.label}</b>
                <span class="impact" class:fixed={d.fixed}>{d.impact}</span>
              </th>
              <td class="choice">
                {#if d.id === 'enterpriseName'}
                  <input
                    id="ad-choice-enterpriseName"
                    type="text"
                    bind:value={enterpriseName}
                    placeholder={NAME.enterprisePlaceholder}
                    aria-label={NAME.enterpriseLabel}
                  />
                {:else if d.id === 'name'}
                  {#if !needsShortName}
                    <span class="na">Not applicable</span>
                  {:else}
                    <input
                      id="ad-choice-name"
                      type="text"
                      bind:value={name}
                      placeholder={NAME.placeholder}
                      aria-label={subdomain ? NAME.subdomainLabel : NAME.shortcodeLabel}
                      aria-invalid={!nameValid}
                      aria-describedby={!nameValid ? 'ad-review-name-hint' : undefined}
                      spellcheck="false"
                    />
                    {#if !nameValid}<small id="ad-review-name-hint">{nameHint}</small>
                    {:else if subdomain && name}<small>{NAME.subdomainPreview(name)}</small>{/if}
                  {/if}
                {:else}
                  <select
                    id="ad-choice-{d.id}"
                    aria-label="{d.label} choice"
                    aria-invalid={!!r.conflict}
                    aria-describedby={r.conflict ? `ad-clash-${d.id}` : undefined}
                    value={r.value}
                    onchange={(e) => setOverride(d.id, e.currentTarget.value)}
                  >
                    {#each d.options as o (o.id)}
                      {@const block = choiceBlock(d.id, o.id)}
                      <!-- The current value stays enabled even if it clashes, so the reader can see it and change away. -->
                      <option value={o.id} disabled={!!block && o.id !== r.value}>{block ? CONFLICT_TEXT.option(o.label, block.by) : o.label}</option>
                    {/each}
                  </select>
                  {#if r.conflict}
                    <small class="blocked" id="ad-clash-{d.id}"><strong>{CONFLICT_TEXT.blocked(r.conflict.by)}</strong> {r.conflict.reason}</small>
                  {:else if r.value === suggestedFor(d.id)}<small class="tag">{REVIEW.suggested}</small>{/if}
                {/if}
              </td>
              <td class="rationale">
                {#if r.rationale}<p>{r.rationale}</p>{/if}
                {#if r.override}<p class="muted">{r.override}</p>{/if}
                <a href={r.doc} target="_blank" rel="noopener">{REVIEW.docLink}</a>
                <label class="notes">
                  <span class="field-label">{REVIEW.notesLabel}</span>
                  <textarea
                    rows="2"
                    placeholder={REVIEW.notesPlaceholder}
                    value={notes[d.id] ?? ''}
                    oninput={(e) => (notes = { ...notes, [d.id]: e.currentTarget.value })}
                  ></textarea>
                </label>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>

      <div class="nav">
        <button type="button" class="btn" onclick={back}>{QUIZ.back}</button>
        <div class="actions">
          <button type="button" class="btn" onclick={reset}>{REVIEW.reset}</button>
          <button type="button" class="btn primary" onclick={copy}>{REVIEW.copy}</button>
        </div>
      </div>
      <p class="copy-note" aria-live="polite">{copyNote ?? ''}</p>
    </div>
  {/if}

  <p class="saved">{QUIZ.saved}</p>
</section>

<style>
  .quiz {
    container-type: inline-size;
    max-width: 52rem;
    margin-top: 2rem;
  }

  /* Step list: plain text, current step underlined. */
  .steps ol {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    margin: 0;
    padding: 0 0 0.75rem;
    border-bottom: 1px solid var(--border);
    list-style: none;
  }

  .steps button {
    padding: 0.2rem 0;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--muted);
    font: inherit;
    font-size: 0.88rem;
    font-weight: 600;
    cursor: pointer;
  }

  .steps button.is-done {
    color: var(--text);
  }

  .steps button.is-current {
    border-bottom-color: var(--accent);
    color: var(--text);
  }

  .steps button:disabled {
    color: var(--muted);
    text-decoration: line-through;
    cursor: default;
  }

  .step,
  .review {
    margin-top: 1.5rem;
  }

  .count {
    color: var(--muted);
    font-size: 0.85rem;
  }

  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    padding: 0;
  }

  h2 {
    margin: 0.25rem 0 0;
    font-size: clamp(1.15rem, 2.6vw, 1.4rem);
    line-height: 1.25;
    letter-spacing: -0.01em;
  }

  h2:focus {
    outline: none;
  }

  .desc {
    margin-top: 0.4rem;
    color: var(--muted);
    line-height: 1.55;
  }

  .options {
    display: grid;
    margin-top: 1rem;
  }

  .option {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.75rem;
    padding: 0.7rem 0;
    border-top: 1px solid var(--border);
    cursor: pointer;
  }

  .option:last-child {
    border-bottom: 1px solid var(--border);
  }

  .option input {
    width: 1rem;
    height: 1rem;
    margin: 0.2rem 0 0;
    accent-color: var(--accent);
  }

  .option b {
    display: block;
    font-weight: 600;
    line-height: 1.35;
  }

  .option small {
    display: block;
    margin-top: 0.15rem;
    color: var(--muted);
    font-size: 0.88rem;
    line-height: 1.45;
  }

  .field {
    display: grid;
    gap: 0.4rem;
    max-width: 24rem;
    margin-top: 1rem;
  }

  .field-label {
    color: var(--muted);
    font-size: 0.85rem;
    font-weight: 600;
  }

  input[type='text'],
  select,
  textarea {
    width: 100%;
    padding: 0.5rem 0.65rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-solid);
    color: var(--text);
    font: inherit;
  }

  input[type='text'] {
    font-family: var(--font-mono);
  }

  input[aria-invalid='true'] {
    border-color: var(--bad);
  }

  .hint {
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 0.85rem;
  }

  .hint.bad {
    color: var(--bad);
    font-family: var(--font-sans);
  }

  .why {
    margin-top: 1.25rem;
    color: var(--muted);
    font-size: 0.9rem;
    line-height: 1.55;
  }

  .why strong {
    color: var(--text);
  }

  a {
    color: var(--accent);
    font-weight: 600;
  }

  /* Incompatible options stay visible but can't be picked; the note names what blocks them. */
  .option.is-blocked {
    cursor: not-allowed;
  }

  .option.is-blocked b {
    color: var(--muted);
    text-decoration: line-through;
  }

  .option small.blocked {
    color: var(--text);
  }

  .nav,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .nav {
    justify-content: space-between;
    margin-top: 1.5rem;
  }

  .step .nav .primary {
    margin-left: auto;
  }

  .btn {
    padding: 0.5rem 1rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-solid);
    color: var(--text);
    font: inherit;
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color var(--dur) var(--ease);
  }

  .btn:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .btn:disabled {
    color: var(--muted);
    cursor: default;
  }

  .btn.primary:not(:disabled) {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }

  .steps button:focus-visible,
  .btn:focus-visible,
  .option input:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--accent-2);
    outline-offset: 2px;
  }

  /* Review */
  .status {
    margin-top: 0.75rem;
    font-size: 0.92rem;
    line-height: 1.5;
  }

  table {
    width: 100%;
    margin-top: 1.25rem;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 0.85rem 0.75rem 0.85rem 0;
    border-top: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
  }

  thead th {
    border-top: 0;
    color: var(--muted);
    font-size: 0.78rem;
    font-weight: 700;
  }

  th[scope='row'] {
    width: 22%;
  }

  th[scope='row'] b {
    display: block;
    font-size: 0.95rem;
  }

  tr.is-open th[scope='row'] b::before {
    content: '';
    display: inline-block;
    width: 0.5rem;
    height: 0.5rem;
    margin-right: 0.4rem;
    border-radius: var(--radius-pill);
    background: var(--warn);
    vertical-align: 0.1em;
  }

  .impact {
    display: block;
    margin-top: 0.25rem;
    color: var(--muted);
    font-size: 0.8rem;
  }

  .impact.fixed {
    color: var(--text);
  }

  td.choice {
    width: 28%;
  }

  .choice small,
  .na {
    display: block;
    margin-top: 0.35rem;
    color: var(--muted);
    font-size: 0.8rem;
  }

  .choice small.blocked {
    color: var(--text);
  }

  .rationale {
    display: grid;
    gap: 0.4rem;
    font-size: 0.9rem;
    line-height: 1.5;
  }

  .muted {
    color: var(--muted);
  }

  .notes {
    display: grid;
    gap: 0.3rem;
    margin-top: 0.3rem;
  }

  textarea {
    resize: vertical;
    font-size: 0.88rem;
  }

  .copy-note {
    min-height: 1.4em;
    margin-top: 0.5rem;
    color: var(--muted);
    font-size: 0.88rem;
  }

  .saved {
    margin-top: 1rem;
    color: var(--muted);
    font-size: 0.82rem;
  }

  @container (max-width: 640px) {
    table,
    tbody,
    tr,
    th,
    td {
      display: block;
      width: 100% !important;
    }

    thead {
      display: none;
    }

    th,
    td {
      padding-right: 0;
      border-top: 0;
    }

    tr {
      border-top: 1px solid var(--border);
    }

    td.choice,
    td.rationale {
      padding-top: 0;
    }

    .nav .btn {
      flex: 1 1 auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .btn {
      transition: none;
    }
  }
</style>
