// Scénario injecté dans la page : window.__params est posé avant ce fichier.
window.__probe = { step: 'start' };
(async () => {
  const params = window.__params;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const until = async (find, ms = 45_000) => {
    const started = performance.now();
    while (performance.now() - started < ms) {
      const found = find();
      if (found) return found;
      await sleep(100);
    }
    return null;
  };
  const step = (name) => { window.__probe = { ...window.__probe, step: name }; };

  async function measureSwitches() {
    document.hasFocus = () => true;
    window.dispatchEvent(new Event('focus'));
    const projectButton = (name) => [...document.querySelectorAll('button')].find((button) => {
      const label = button.getAttribute('aria-label') ?? '';
      return label === name || label.startsWith(`${name},`);
    });
    const rows = () => [...document.querySelectorAll('.sidebar-section.conversations [data-conversation-id]')];
    const pick = async (name) => {
      const button = await until(() => projectButton(name));
      if (!button) throw new Error(`projet introuvable : ${name}`);
      return button;
    };
    step('project');
    await pick(params.project);
    await sleep(2_000);
    (await pick(params.project)).click();
    if (!await until(() => rows().length >= 3)) throw new Error(`moins de trois conversations dans ${params.project}`);
    await sleep(2_500);
    const ids = rows().slice(0, 6).map((row) => row.dataset.conversationId);

    const timed = async (click, ready) => {
      await sleep(400);
      await frame();
      const durations = [];
      let last = performance.now();
      let running = true;
      let firstFrame = null;
      let readyAt = null;
      const started = performance.now();
      const loop = (now) => {
        durations.push(now - last);
        last = now;
        if (firstFrame === null) firstFrame = Math.round(now - started);
        if (readyAt === null && ready()) readyAt = Math.round(now - started);
        if (running) requestAnimationFrame(loop);
      };
      click();
      requestAnimationFrame(loop);
      if (!await until(() => readyAt !== null, 10_000)) throw new Error('le changement ne s’est pas affiché en 10 s');
      await frame();
      let remaining = 0;
      for (const animation of document.getAnimations()) {
        const timing = animation.effect?.getComputedTiming?.();
        if (!timing || !Number.isFinite(timing.endTime)) continue;
        remaining = Math.max(remaining, timing.endTime - (timing.localTime ?? 0));
      }
      const settledAt = Math.round(performance.now() - started + remaining);
      while (performance.now() - started < params.windowMs) await sleep(20);
      running = false;
      return {
        firstFrame,
        readyAt,
        settledAt,
        max: Math.round(Math.max(...durations)),
        long: durations.filter((duration) => duration > 50).length,
      };
    };

    const conversation = [];
    step('conversations');
    for (let index = 0; index < params.switches; index += 1) {
      const id = ids[(index + 1) % ids.length];
      const row = document.querySelector(`.sidebar-section.conversations [data-conversation-id="${CSS.escape(id)}"] .navigation-main`);
      if (!row) throw new Error(`conversation ${id} absente de la liste`);
      const before = document.querySelector('.events-list');
      conversation.push(await timed(() => row.click(), () => {
        const list = document.querySelector('.events-list');
        return list !== null && list !== before && list.childElementCount > 0;
      }));
    }
    const project = [];
    step('projets');
    for (let index = 0; index < params.switches; index += 1) {
      const name = index % 2 === 0 ? params.otherProject : params.project;
      const button = await pick(name);
      const before = new Set(rows().map((row) => row.dataset.conversationId));
      project.push(await timed(() => button.click(), () => {
        const shown = rows();
        return document.querySelector('.conv-sidebar-name')?.textContent === name
          && shown.length > 0 && !before.has(shown[0].dataset.conversationId);
      }));
      await sleep(600);
    }
    return { switches: { conversation, project } };
  }
  try {
    if (params.scenario === 'switch') {
      window.__probe = { step: 'done', ...(await measureSwitches()) };
      return;
    }
    step('project');
    const project = await until(() => [...document.querySelectorAll('button')]
      .find((button) => {
        const label = button.getAttribute('aria-label') ?? '';
        return label === params.project || label.startsWith(`${params.project},`) || button.textContent.trim() === params.project;
      }));
    if (!project) throw new Error(`projet introuvable : ${params.project}`);
    let conversation = null;
    const findConversation = () => [...document.querySelectorAll('.sidebar-section.conversations *')]
      .find((element) => element.childElementCount === 0 && element.textContent.startsWith(params.conversation));
    for (let attempt = 0; attempt < 4 && !conversation; attempt += 1) {
      project.click();
      conversation = await until(findConversation, 4_000);
      // La liste replie les conversations anciennes derrière « N autres » ; le filtre les montre toutes.
      const filter = conversation ? null : document.querySelector('.conversation-filter-input input');
      if (filter) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(filter, params.conversation);
        filter.dispatchEvent(new Event('input', { bubbles: true }));
        conversation = await until(findConversation, 8_000);
      }
    }
    if (!conversation) throw new Error(`conversation introuvable : ${params.conversation}`);
    step('conversation');
    conversation.click();
    await until(() => document.querySelector('.events-view .assistant-message'));
    await sleep(2_000);
    // Le fil remplace son conteneur pendant le chargement : une référence prise
    // plus tôt pointe vers un élément détaché, de hauteur nulle.
    let scroller = document.querySelector('.events-view');

    let rendered = { renderMs: null, nodes: null };
    let region = { top: 0, height: scroller.scrollHeight };
    if (params.scenario === 'changes') {
      step('changes');
      const button = await until(() => [...document.querySelectorAll('.code-workspace-card button')]
        .find((candidate) => candidate.textContent.includes('Voir les changements')));
      if (!button) throw new Error('pas de carte de commits dans cette conversation');
      const started = performance.now();
      button.click();
      const view = await until(() => document.querySelector('.changes-view .changes-summary') && document.querySelector('.changes-view'), 30_000);
      await frame(); await frame();
      rendered = { renderMs: Math.round(performance.now() - started), nodes: view.querySelectorAll('*').length };
      await sleep(params.settleMs);
      region = { top: scroller.scrollTop + view.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 100, height: view.getBoundingClientRect().height };
    }

    const scrollPass = async () => {
      scroller = document.querySelector('.events-view');
      const measured = () => (params.scenario === 'changes' ? document.querySelector('.changes-view').getBoundingClientRect().height : null);
      const heightBefore = measured();
      scroller.scrollTop = params.scenario === 'changes' ? region.top : 0;
      await frame();
      const end = params.scenario === 'changes' ? region.top + region.height : scroller.scrollHeight;
      const durations = [];
      let last = performance.now();
      while (scroller.scrollTop + scroller.clientHeight < end && durations.length < params.frames) {
        const before = scroller.scrollTop;
        scroller.scrollTop += params.stepPx;
        await frame();
        const now = performance.now();
        durations.push(now - last);
        last = now;
        if (scroller.scrollTop === before) break;
      }
      const sorted = [...durations].sort((a, b) => a - b);
      const percentile = (p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0);
      const heightAfter = measured();
      return {
        frames: durations.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
        max: Math.round(sorted.at(-1) ?? 0),
        fps: durations.length ? Math.round(1000 * durations.length / durations.reduce((sum, value) => sum + value, 0)) : 0,
        heightShift: heightBefore === null ? 0 : Math.round(heightAfter - heightBefore),
      };
    };

    if (params.scenario === 'live') {
      // La fenêtre de mesure n'a jamais le focus : sans ce leurre, l'orbe et
      // les boucles CSS restent figées comme dans une app en arrière-plan.
      document.hasFocus = () => true;
      window.dispatchEvent(new Event('focus'));
      step('live');
      const line = await until(() => document.querySelector('.turn-work.is-live canvas'), 90_000);
      if (!line) throw new Error('aucun tour en cours dans cette conversation');
      await sleep(params.settleMs);
      const live = { ...(await scrollPass()), canvases: document.querySelectorAll('.turn-work.is-live canvas').length };
      if (live.canvases === 0) throw new Error('le tour s’est terminé pendant la mesure : relance un tour plus long');
      step('fin du tour');
      const ended = await until(() => !document.querySelector('.turn-work.is-live'), 240_000);
      if (!ended) throw new Error('le tour ne s’est pas terminé');
      await sleep(params.settleMs);
      window.__probe = { step: 'done', ...(await scrollPass()), live };
      return;
    }

    step('scroll');
    window.__probe = { step: 'done', ...rendered, ...(await scrollPass()) };
  } catch (error) {
    window.__probe = { step: 'error', message: String(error && error.message ? error.message : error) };
  }
})();
