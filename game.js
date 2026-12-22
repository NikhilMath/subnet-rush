/*
 * game.js — screens, input, timer and scoring for Subnet Rush.
 * All subnet math lives in subnet.js (window.Subnet).
 */
(function () {
  'use strict';

  const S = window.Subnet;
  const $ = (id) => document.getElementById(id);

  const CONFIG = {
    seconds: 30,
    lives: 3,
    prefixes: [24, 25, 26]
  };

  const state = {
    screen: 'start',
    score: 0,
    lives: CONFIG.lives,
    streak: 0,
    bestStreak: 0,
    question: null,
    hintsShown: 0,
    locked: false,      // true while a question is being resolved
    deadline: 0,
    duration: 0,
    timerId: null,
    revealAt: 0,
    lesson: 0
  };

  const inputs = {
    network: $('in-network'),
    broadcast: $('in-broadcast'),
    hosts: $('in-hosts')
  };
  const FIELD_LABELS = { network: 'Network address', broadcast: 'Broadcast address', hosts: 'Usable hosts' };

  const reducedMotion = () =>
    !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---------- small DOM helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function fill(list, items) {
    list.textContent = '';
    items.forEach((text) => list.appendChild(el('li', '', text)));
  }

  function show(screen) {
    state.screen = screen;
    document.body.dataset.screen = screen;
    document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.dataset.screen !== screen; });
    $('hud').hidden = !(screen === 'play' || screen === 'reveal');
    window.scrollTo(0, 0);
  }

  function announce(text) {
    $('status').textContent = '';
    // Let the empty value land first so repeated messages are re-read.
    setTimeout(() => { $('status').textContent = text; }, 30);
  }

  function replay(node, className) {
    node.classList.remove(className);
    void node.offsetWidth; // restart the CSS animation
    node.classList.add(className);
  }

  /** "192.168.10.77/26" with the prefix picked out in the accent colour. */
  function renderTarget(node, q) {
    node.textContent = q.ip;
    node.appendChild(el('span', 'prefix', '/' + q.prefix));
  }

  /** 32 bits as dotted octets, network bits and host bits in different colours. */
  function bitsRow(label, bits, prefix) {
    const row = el('div', 'bin-row');
    row.appendChild(el('span', 'bin-label', label));
    const code = el('code', 'bin-bits');
    let run = '';
    let runClass = '';
    const flush = () => { if (run) code.appendChild(el('span', runClass, run)); run = ''; };
    for (let i = 0; i < 32; i++) {
      const cls = prefix === null ? 'plain' : (i < prefix ? 'net' : 'host');
      if (cls !== runClass) { flush(); runClass = cls; }
      run += bits[i];
      if (i % 8 === 7 && i < 31) { flush(); code.appendChild(el('span', 'plain', '.')); }
    }
    flush();
    row.appendChild(code);
    return row;
  }

  function renderBits(container, q, withMask) {
    container.textContent = '';
    container.appendChild(bitsRow('IP ' + q.ip, q.ipBits, q.prefix));
    if (withMask) container.appendChild(bitsRow('Mask ' + q.mask, q.maskBits, q.prefix));
    const legend = el('p', 'bin-legend');
    legend.appendChild(el('span', 'net', q.prefix + ' network bits'));
    legend.appendChild(document.createTextNode(' · '));
    legend.appendChild(el('span', 'host', q.hostBits + ' host bits'));
    container.appendChild(legend);
  }

  // ---------- HUD ----------

  function renderHud() {
    $('hud-score').textContent = state.score.toLocaleString('en-US');
    $('hud-streak').textContent = state.streak;
    const lives = $('hud-lives');
    lives.textContent = '';
    for (let i = 0; i < CONFIG.lives; i++) {
      lives.appendChild(el('span', i < state.lives ? '' : 'lost', i < state.lives ? '♥' : '♡'));
    }
    lives.setAttribute('aria-label', state.lives + (state.lives === 1 ? ' life' : ' lives'));
  }

  // ---------- timer ----------

  function startTimer(seconds) {
    stopTimer();
    state.duration = seconds * 1000;
    state.deadline = performance.now() + state.duration;
    tick();
    state.timerId = setInterval(tick, 100);
  }

  function stopTimer() {
    if (state.timerId !== null) clearInterval(state.timerId);
    state.timerId = null;
  }

  function timeLeft() {
    return Math.max(0, state.deadline - performance.now());
  }

  function tick() {
    const left = timeLeft();
    $('timer-bar').style.transform = 'scaleX(' + (left / state.duration).toFixed(4) + ')';
    $('timer-text').textContent = Math.ceil(left / 1000);
    $('timer').classList.toggle('low', left <= 8000);
    if (left <= 0 && !state.locked) miss('timeout');
  }

  // ---------- a round ----------

  function startGame() {
    state.score = 0;
    state.lives = CONFIG.lives;
    state.streak = 0;
    state.bestStreak = 0;
    show('play');
    nextQuestion();
  }

  function nextQuestion() {
    state.question = S.randomQuestion(CONFIG.prefixes);
    state.hintsShown = 0;
    state.locked = false;
    renderTarget($('target'), state.question);
    Object.values(inputs).forEach((input) => {
      input.value = '';
      input.removeAttribute('aria-invalid');
    });
    $('hints').textContent = '';
    $('btn-hint').disabled = false;
    setMessage('');
    renderHud();
    startTimer(CONFIG.seconds);
    inputs.network.focus();
  }

  function setMessage(text, good) {
    $('form-msg').textContent = text;
    $('form-msg').classList.toggle('good', !!good);
  }

  /** Read the three boxes. `value` is null when the text is not a usable answer. */
  function readAnswers() {
    const ip = (input) => {
      const raw = input.value.trim();
      // Some phone number pads offer a comma instead of a dot.
      return { raw: raw, value: S.parseIp(raw.replace(/,/g, '.')) };
    };
    const hostsRaw = inputs.hosts.value.trim();
    const hostsClean = hostsRaw.replace(/[,\s]/g, '');
    return {
      network: ip(inputs.network),
      broadcast: ip(inputs.broadcast),
      hosts: { raw: hostsRaw, value: /^\d+$/.test(hostsClean) ? Number(hostsClean) : null }
    };
  }

  function expected(q) {
    return { network: q.networkInt, broadcast: q.broadcastInt, hosts: q.usableHosts };
  }

  function onSubmit(event) {
    event.preventDefault();
    if (state.locked || state.screen !== 'play') return;
    const answers = readAnswers();
    const keys = Object.keys(inputs);
    keys.forEach((k) => inputs[k].removeAttribute('aria-invalid'));

    // Enter on a half-finished form just moves you along; it never costs a life.
    const empty = keys.find((k) => answers[k].raw === '');
    if (empty) {
      inputs[empty].focus();
      setMessage('Fill in all three boxes, then press Enter.');
      return;
    }
    const malformed = keys.find((k) => answers[k].value === null);
    if (malformed) {
      inputs[malformed].setAttribute('aria-invalid', 'true');
      inputs[malformed].focus();
      inputs[malformed].select();
      replay($('answer-form'), 'shake');
      setMessage(malformed === 'hosts'
        ? 'Usable hosts should be a whole number, like 62.'
        : FIELD_LABELS[malformed] + ' should look like 192.168.10.64 (four numbers, 0 to 255).');
      return;
    }

    const want = expected(state.question);
    const allRight = keys.every((k) => answers[k].value === want[k]);
    if (allRight) correct(); else miss('wrong', answers);
  }

  function correct() {
    state.locked = true;
    const fraction = timeLeft() / state.duration;
    stopTimer();
    state.streak += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    let points = 100 + Math.round(50 * fraction) + 10 * (state.streak - 1);
    if (state.hintsShown > 0) points = Math.round(points / 2);
    state.score += points;
    renderHud();

    setMessage('Correct! +' + points, true);
    announce('Correct. Plus ' + points + ' points.');
    replay($('target'), 'correct');
    const pop = $('pop');
    pop.textContent = '+' + points;
    replay(pop, 'go');
    setTimeout(() => {
      pop.classList.remove('go');
      if (state.screen === 'play') nextQuestion();
    }, reducedMotion() ? 500 : 750);
  }

  function miss(reason, answers) {
    state.locked = true;
    stopTimer();
    answers = answers || readAnswers();
    state.lives -= 1;
    state.streak = 0;
    renderHud();
    renderReveal(reason, answers);
    show('reveal');
    state.revealAt = performance.now();
    $('btn-continue').textContent = state.lives > 0 ? 'Continue ⏎' : 'See results ⏎';
    $('btn-continue').focus({ preventScroll: true });
    announce((reason === 'timeout' ? 'Time is up. ' : 'Not quite. ') +
      'The network is ' + state.question.network + ', the broadcast is ' + state.question.broadcast +
      ', with ' + state.question.usableHosts + ' usable hosts.');
  }

  function renderReveal(reason, answers) {
    const q = state.question;
    $('reveal-title').textContent = reason === 'timeout' ? 'Time\'s up' : 'Not quite';
    renderTarget($('reveal-target'), q);

    const want = expected(q);
    const shown = { network: q.network, broadcast: q.broadcast, hosts: q.usableHosts.toLocaleString('en-US') };
    const rows = $('reveal-rows');
    rows.textContent = '';
    Object.keys(inputs).forEach((k) => {
      const tr = el('tr');
      tr.appendChild(el('th', '', FIELD_LABELS[k]));
      const ok = answers[k].value === want[k];
      const yours = el('td', ok ? 'right' : 'wrong', (ok ? '✓ ' : '✗ ') + (answers[k].raw || '(blank)'));
      yours.dataset.label = 'You said';
      tr.appendChild(yours);
      const answer = el('td', 'answer', shown[k]);
      answer.dataset.label = 'Answer';
      tr.appendChild(answer);
      tr.firstChild.setAttribute('scope', 'row');
      rows.appendChild(tr);
    });

    $('reveal-mask').textContent = q.mask + '  (/' + q.prefix + ')';
    $('reveal-block').textContent = q.prefix % 8 === 0
      ? q.totalAddresses.toLocaleString('en-US') + ' addresses (the mask ends on an octet boundary)'
      : q.blockSize + ' in the ' + q.octetName + ' octet (256 − ' + q.maskOctet + ')';
    renderBits($('reveal-bits'), q, true);
    $('reveal-explain').textContent = S.explain(q);
    fill($('reveal-steps'), S.steps(q));
  }

  function continueAfterMiss() {
    // Ignore a held-down Enter key carrying over from the submit.
    if (performance.now() - state.revealAt < 350) return;
    if (state.lives > 0) {
      show('play');
      nextQuestion();
    } else {
      gameOver();
    }
  }

  function gameOver() {
    stopTimer();
    $('over-score').textContent = state.score.toLocaleString('en-US');
    $('over-streak').textContent = state.bestStreak;
    show('over');
    $('over-title').focus();
    announce('Game over. Score ' + state.score + '.');
  }

  // ---------- hints ----------

  function showHint() {
    if (state.screen !== 'play' || state.locked) return;
    const all = S.hints(state.question);
    if (state.hintsShown >= all.length) return;
    const item = el('li');
    item.appendChild(el('b', '', 'Hint ' + (state.hintsShown + 1) + ': '));
    item.appendChild(document.createTextNode(all[state.hintsShown]));
    $('hints').appendChild(item);
    state.hintsShown += 1;
    if (state.hintsShown >= all.length) $('btn-hint').disabled = true;
    if (state.hintsShown === 1) setMessage('Hint used: this one is worth half points.', true);
  }

  // ---------- lessons ----------

  const lessons = Array.from(document.querySelectorAll('[data-lesson]'));

  function buildLessons() {
    const example = S.describe('192.168.10.77', 26);
    const plain = $('learn-plain-bits');
    plain.appendChild(bitsRow('IP ' + example.ip, example.ipBits, null));
    renderBits($('learn-split-bits'), example, true);
    $('learn-mask').textContent = example.mask;
    fill($('learn-steps'), S.steps(example));

    const body = $('learn-cheat').querySelector('tbody');
    CONFIG.prefixes.concat([27, 28, 29, 30]).forEach((prefix) => {
      const d = S.describe('192.168.10.77', prefix);
      const tr = el('tr');
      [
        '/' + prefix,
        d.mask,
        prefix % 8 === 0 ? '256 (whole octet)' : String(d.blockSize),
        d.usableHosts.toLocaleString('en-US')
      ].forEach((text) => tr.appendChild(el('td', '', text)));
      body.appendChild(tr);
    });
  }

  function showLesson(index) {
    state.lesson = index;
    lessons.forEach((lesson, i) => { lesson.hidden = i !== index; });
    $('learn-count').textContent = 'Lesson ' + (index + 1) + ' of ' + lessons.length;
    $('btn-learn-back').textContent = index === 0 ? 'Back to menu' : 'Back';
    $('btn-learn-next').textContent = index === lessons.length - 1 ? 'Start game' : 'Next';
    window.scrollTo(0, 0);
    lessons[index].querySelector('h2').focus({ preventScroll: true });
  }

  function openLessons() {
    show('learn');
    showLesson(0);
  }

  // ---------- wiring ----------

  $('btn-start').addEventListener('click', startGame);
  $('btn-again').addEventListener('click', startGame);
  $('btn-learn').addEventListener('click', openLessons);
  $('btn-over-learn').addEventListener('click', openLessons);
  $('btn-learn-next').addEventListener('click', () => {
    if (state.lesson === lessons.length - 1) startGame(); else showLesson(state.lesson + 1);
  });
  $('btn-learn-back').addEventListener('click', () => {
    if (state.lesson === 0) { show('start'); $('btn-start').focus(); } else showLesson(state.lesson - 1);
  });
  $('answer-form').addEventListener('submit', onSubmit);
  $('btn-hint').addEventListener('click', () => {
    showHint();
    // Hand focus back to the box the player was working on.
    const next = Object.values(inputs).find((input) => input.value.trim() === '') || inputs.network;
    next.focus();
  });
  $('btn-continue').addEventListener('click', continueAfterMiss);

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (state.screen === 'play' && (event.key === 'h' || event.key === 'H' || event.key === '?')) {
      event.preventDefault();
      showHint();
    }
  });

  buildLessons();
  renderHud();
  $('btn-start').focus();
})();
