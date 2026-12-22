/*
 * game.js — screens, input, levels and scoring for Subnet Rush.
 * All subnet math lives in subnet.js (window.Subnet).
 */
(function () {
  'use strict';

  const S = window.Subnet;
  const $ = (id) => document.getElementById(id);
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const fmt = (n) => n.toLocaleString('en-US');

  // ---------- rules ----------

  const LIVES = 3;
  const CORRECT_PER_LEVEL = 5;
  const CHOICE_ODDS = 0.35;          // share of level 5 questions that are multiple choice
  const MAX_STREAK_BONUS_STEPS = 10;
  const ALL_FIELDS = ['network', 'broadcast', 'hosts'];
  const FIELD_LABELS = { network: 'Network address', broadcast: 'Broadcast address', hosts: 'Usable hosts' };

  const LEVELS = [
    { prefixes: [24], label: '/24' },
    { prefixes: [25, 26], label: '/25–/26',
      coach: 'New: /25 and /26 reach into the last number, so it gets cut into blocks. Block size = 256 − the last mask number. Press H any time for a hint.' },
    { prefixes: [27, 28], label: '/27–/28',
      coach: 'Same method, smaller blocks: /27 steps by 32 and /28 steps by 16.' },
    { prefixes: [29, 30], label: '/29–/30',
      coach: 'Tiny subnets now: /29 steps by 8 and /30 steps by 4. A /30 has just 2 usable hosts.' },
    { prefixes: range(16, 30), label: 'mixed /16–/30', choices: true,
      coach: 'Final level: anything from /16 to /30. Below /24 the blocks are in the 3rd number. Some questions are multiple choice.' }
  ];

  // Level 1 is a guided warm-up: one idea per question before asking for all three.
  const WARM_UP = [
    { ask: ['network'],
      coach: 'Warm-up 1 of 3. /24 means the first 3 numbers are the network part and the last number is the host part. The network address is the first address in the block: keep the first 3 numbers and set the last one to 0.' },
    { ask: ['broadcast'],
      coach: 'Warm-up 2 of 3. The broadcast address is the last address in the block: keep the first 3 numbers and set the last one to its biggest value, 255.' },
    { ask: ['hosts'],
      coach: 'Warm-up 3 of 3. One number (8 bits) is left for hosts. That is 2^8 = 256 addresses, but the network and broadcast addresses can\'t be given to a device. How many are left?' }
  ];
  const AFTER_WARM_UP = 'Now all three together. Same ideas, one question.';

  // ---------- storage that keeps working when localStorage is blocked ----------

  const store = (() => {
    const memory = {};
    let persistent = false;
    try {
      window.localStorage.setItem('subnetRush.probe', '1');
      window.localStorage.removeItem('subnetRush.probe');
      persistent = true;
    } catch (e) { /* private mode, blocked cookies, file sandbox... */ }
    return {
      isPersistent: () => persistent,
      get(key, fallback) {
        try {
          const raw = persistent ? window.localStorage.getItem(key) : memory[key];
          return raw === null || raw === undefined ? fallback : JSON.parse(raw);
        } catch (e) { return fallback; }
      },
      set(key, value) {
        const raw = JSON.stringify(value);
        memory[key] = raw;
        if (!persistent) return;
        try { window.localStorage.setItem(key, raw); } catch (e) { persistent = false; }
      }
    };
  })();

  const KEY_SCORES = 'subnetRush.scores.v1';
  const KEY_SOUND = 'subnetRush.sound.v1';
  const KEY_LEARNED = 'subnetRush.learned.v1';

  function loadScores() {
    const list = store.get(KEY_SCORES, []);
    return Array.isArray(list) ? list.filter((s) => s && typeof s.score === 'number') : [];
  }

  // ---------- state ----------

  const state = {
    screen: 'start',
    mode: 'arcade',            // 'arcade' | 'practice'
    practicePrefixes: [24],
    practiceLabel: '/24',
    score: 0,
    lives: LIVES,
    level: 1,
    levelCorrect: 0,
    correct: 0,
    streak: 0,
    bestStreak: 0,
    missed: {},                // prefix -> times missed
    question: null,
    kind: 'type',              // 'type' | 'choice'
    ask: ALL_FIELDS,
    choices: null,
    hintsShown: 0,
    locked: false,             // true while a question is being resolved
    shownAt: 0,
    lesson: 0,
    sound: store.get(KEY_SOUND, false) === true,
    shareText: ''
  };

  const inputs = { network: $('in-network'), broadcast: $('in-broadcast'), hosts: $('in-hosts') };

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

  // ---------- sound (off unless the player turns it on) ----------

  let audio = null;

  function beep(notes) {
    if (!state.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audio = audio || new Ctx();
      if (audio.state === 'suspended') audio.resume();
      let at = audio.currentTime;
      notes.forEach(([frequency, seconds, type]) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = type || 'square';
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.05, at);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.start(at);
        osc.stop(at + seconds);
        at += seconds;
      });
    } catch (e) { /* sound is a nice-to-have */ }
  }

  const SOUNDS = {
    correct: [[660, 0.08], [880, 0.12]],
    wrong: [[196, 0.14, 'sawtooth'], [147, 0.22, 'sawtooth']],
    levelUp: [[523, 0.08], [659, 0.08], [784, 0.08], [1047, 0.18]],
    over: [[392, 0.15], [330, 0.15], [262, 0.3]]
  };

  function renderSound() {
    $('btn-sound').textContent = 'Sound: ' + (state.sound ? 'on' : 'off');
    $('btn-sound').setAttribute('aria-pressed', String(state.sound));
  }

  // ---------- HUD ----------

  function renderHud() {
    const practice = state.mode === 'practice';
    $('hud-level-box').hidden = practice;
    $('hud-lives-box').hidden = practice;
    $('hud-score-label').textContent = practice ? 'Correct' : 'Score';
    $('hud-score').textContent = fmt(practice ? state.correct : state.score);
    $('hud-level').textContent = state.level;
    $('hud-streak').textContent = state.streak;
    const lives = $('hud-lives');
    lives.textContent = '';
    for (let i = 0; i < LIVES; i++) {
      lives.appendChild(el('span', i < state.lives ? '' : 'lost', i < state.lives ? '♥' : '♡'));
    }
    lives.setAttribute('aria-label', state.lives + (state.lives === 1 ? ' life' : ' lives'));
  }

  function renderRoundInfo() {
    let text;
    if (state.mode === 'practice') {
      text = 'Practice · ' + state.practiceLabel + ' · no lives, no timer';
    } else {
      const level = LEVELS[state.level - 1];
      text = 'Level ' + state.level + ' · ' + level.label + ' · ' +
        (state.level === LEVELS.length ? 'final level' : state.levelCorrect + ' of ' + CORRECT_PER_LEVEL + ' to level up');
    }
    $('round-info').textContent = text;
  }

  // ---------- starting ----------

  function resetRun(mode) {
    state.mode = mode;
    state.score = 0;
    state.lives = LIVES;
    state.level = 1;
    state.levelCorrect = 0;
    state.correct = 0;
    state.streak = 0;
    state.bestStreak = 0;
    state.missed = {};
    $('btn-quit').textContent = mode === 'practice' ? 'Change prefix or stop practising' : 'End game';
    show('play');
    nextQuestion();
  }

  function startGame() { resetRun('arcade'); }

  function startPractice() {
    const select = $('practice-prefix');
    const option = select.options[select.selectedIndex];
    state.practicePrefixes = option.value.split(',').map(Number);
    state.practiceLabel = option.dataset.short;
    resetRun('practice');
  }

  // ---------- a question ----------

  function nextQuestion() {
    const practice = state.mode === 'practice';
    const level = LEVELS[state.level - 1];
    const q = S.randomQuestion(practice ? state.practicePrefixes : level.prefixes);
    const warmUp = !practice && state.level === 1 ? WARM_UP[state.levelCorrect] : null;

    state.question = q;
    state.kind = !practice && level.choices && Math.random() < CHOICE_ODDS ? 'choice' : 'type';
    state.ask = warmUp ? warmUp.ask : ALL_FIELDS;
    state.choices = state.kind === 'choice' ? S.subnetChoices(q) : null;
    state.hintsShown = 0;
    state.locked = false;
    state.shownAt = performance.now();

    let coach = '';
    if (!practice) {
      if (warmUp) coach = warmUp.coach;
      else if (state.level === 1 && state.levelCorrect === WARM_UP.length) coach = AFTER_WARM_UP;
      else if (state.levelCorrect === 0 && level.coach) coach = level.coach;
    }
    $('coach').textContent = coach;
    $('coach').hidden = !coach;

    $('prompt').textContent = state.kind === 'choice'
      ? 'Which subnet is this host in?'
      : (state.ask.length === 1 ? 'Find the ' + FIELD_LABELS[state.ask[0]].toLowerCase() + ' for' : 'Find the subnet for');
    renderTarget($('target'), q);
    $('target-help').textContent = '/' + q.prefix + ' = the first ' + q.prefix + ' of the 32 bits are the network part, the last ' +
      q.hostBits + ' are for hosts';

    ALL_FIELDS.forEach((key) => {
      inputs[key].value = '';
      inputs[key].removeAttribute('aria-invalid');
      inputs[key].closest('.field').hidden = state.kind === 'choice' || !state.ask.includes(key);
    });
    $('btn-submit').hidden = state.kind === 'choice';
    renderChoices();

    $('hints').textContent = '';
    $('btn-hint').disabled = false;
    setMessage('');
    renderHud();
    renderRoundInfo();

    if (state.kind === 'choice') $('choices').querySelector('button').focus();
    else inputs[state.ask[0]].focus();
  }

  function renderChoices() {
    const box = $('choices');
    box.textContent = '';
    box.hidden = state.kind !== 'choice';
    if (state.kind !== 'choice') return;
    state.choices.forEach((choice, i) => {
      const button = el('button', 'btn choice');
      button.type = 'button';
      button.appendChild(el('kbd', '', String(i + 1)));
      button.appendChild(document.createTextNode(' ' + choice.label));
      button.addEventListener('click', () => choose(i));
      box.appendChild(button);
    });
  }

  function setMessage(text, good) {
    $('form-msg').textContent = text;
    $('form-msg').classList.toggle('good', !!good);
  }

  /** Read the answer boxes. `value` is null when the text is not a usable answer. */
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

  /** One row per thing asked: what the player said, whether it was right, and the answer. */
  function typedRows(answers) {
    const q = state.question;
    const want = { network: q.networkInt, broadcast: q.broadcastInt, hosts: q.usableHosts };
    const shown = { network: q.network, broadcast: q.broadcast, hosts: fmt(q.usableHosts) };
    return state.ask.map((key) => ({
      label: FIELD_LABELS[key],
      raw: answers[key].raw,
      ok: answers[key].value === want[key],
      answer: shown[key]
    }));
  }

  function onSubmit(event) {
    event.preventDefault();
    if (state.locked || state.screen !== 'play' || state.kind !== 'type') return;
    const answers = readAnswers();
    state.ask.forEach((k) => inputs[k].removeAttribute('aria-invalid'));

    // Enter on a half-finished form just moves you along; it never costs a life.
    const empty = state.ask.find((k) => answers[k].raw === '');
    if (empty) {
      inputs[empty].focus();
      setMessage(state.ask.length === 1 ? 'Type your answer, then press Enter.' : 'Fill in all three boxes, then press Enter.');
      return;
    }
    const malformed = state.ask.find((k) => answers[k].value === null);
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
    resolve(typedRows(answers));
  }

  function choose(index) {
    if (state.locked || state.screen !== 'play' || state.kind !== 'choice') return;
    if (performance.now() - state.shownAt < 300) return; // ignore a key still held from the last question
    const picked = state.choices[index];
    const right = state.choices.find((c) => c.correct);
    resolve([{ label: 'Subnet', raw: picked.label, ok: picked.correct, answer: right.label }]);
  }

  function resolve(rows) {
    if (rows.every((row) => row.ok)) correct(); else miss(rows);
  }

  function correct() {
    state.locked = true;
    state.streak += 1;
    state.correct += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);

    let message = 'Correct!';
    let popText = '✓';
    let leveledUp = false;

    if (state.mode === 'arcade') {
      // Points grow with the level and the streak; a hint halves them.
      const base = (state.ask.length === 1 ? 50 : 100) * state.level;
      const streakBonus = 20 * Math.min(state.streak - 1, MAX_STREAK_BONUS_STEPS);
      let points = base + streakBonus;
      if (state.hintsShown > 0) points = Math.round(points / 2);
      state.score += points;
      message = 'Correct! +' + points +
        (streakBonus ? ' (streak bonus +' + streakBonus + ')' : '') +
        (state.hintsShown > 0 ? ' · halved for the hint' : '');
      popText = '+' + points;

      state.levelCorrect += 1;
      if (state.level < LEVELS.length && state.levelCorrect >= CORRECT_PER_LEVEL) {
        state.level += 1;
        state.levelCorrect = 0;
        leveledUp = true;
        message += ' Level up! Now level ' + state.level + ': ' + LEVELS[state.level - 1].label + '.';
        popText = 'LEVEL ' + state.level;
      }
    }

    renderHud();
    setMessage(message, true);
    announce(message);
    beep(leveledUp ? SOUNDS.levelUp : SOUNDS.correct);
    replay($('target'), 'correct');
    const pop = $('pop');
    pop.textContent = popText;
    replay(pop, 'go');
    setTimeout(() => {
      pop.classList.remove('go');
      if (state.screen === 'play') nextQuestion();
    }, leveledUp ? 1300 : (reducedMotion() ? 500 : 750));
  }

  function miss(rows) {
    state.locked = true;
    const q = state.question;
    if (state.mode === 'arcade') state.lives -= 1;
    state.streak = 0;
    state.missed[q.prefix] = (state.missed[q.prefix] || 0) + 1;
    renderHud();
    renderReveal(rows);
    show('reveal');
    state.shownAt = performance.now();
    $('btn-continue').textContent = state.mode === 'practice' ? 'Next question ⏎'
      : (state.lives > 0 ? 'Continue ⏎' : 'See results ⏎');
    $('btn-continue').focus({ preventScroll: true });
    beep(SOUNDS.wrong);
    announce('Not quite. ' + rows.map((row) => row.label + ': ' + row.answer).join('. ') + '.');
  }

  function renderReveal(rows) {
    const q = state.question;
    renderTarget($('reveal-target'), q);

    const body = $('reveal-rows');
    body.textContent = '';
    rows.forEach((row) => {
      const tr = el('tr');
      const head = el('th', '', row.label);
      head.setAttribute('scope', 'row');
      tr.appendChild(head);
      const yours = el('td', row.ok ? 'right' : 'wrong', (row.ok ? '✓ ' : '✗ ') + (row.raw || '(blank)'));
      yours.dataset.label = 'You said';
      tr.appendChild(yours);
      const answer = el('td', 'answer', row.answer);
      answer.dataset.label = 'Answer';
      tr.appendChild(answer);
      body.appendChild(tr);
    });

    $('reveal-mask').textContent = q.mask + '  (/' + q.prefix + ')';
    $('reveal-block').textContent = q.prefix % 8 === 0
      ? fmt(q.totalAddresses) + ' addresses (the mask ends on an octet boundary)'
      : q.blockSize + ' in the ' + q.octetName + ' octet (256 − ' + q.maskOctet + ')';
    renderBits($('reveal-bits'), q, true);
    $('reveal-explain').textContent = S.explain(q);
    fill($('reveal-steps'), S.steps(q));
  }

  function continueAfterMiss() {
    // Ignore a held-down Enter key carrying over from the submit.
    if (state.screen !== 'reveal' || performance.now() - state.shownAt < 350) return;
    if (state.mode === 'practice' || state.lives > 0) {
      show('play');
      nextQuestion();
    } else {
      gameOver();
    }
  }

  function quit() {
    if (state.mode === 'practice') openPractice(); else gameOver();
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
    if (state.hintsShown === 1 && state.mode === 'arcade') setMessage('Hint used: this one is worth half points.', true);
  }

  // ---------- game over ----------

  function mostMissed() {
    return Object.keys(state.missed)
      .map((prefix) => ({ prefix: Number(prefix), count: state.missed[prefix] }))
      .sort((a, b) => b.count - a.count || a.prefix - b.prefix)
      .slice(0, 3);
  }

  function gameOver() {
    state.locked = true;
    const scores = loadScores();
    const previousBest = scores.length ? scores[0].score : 0;
    const entry = { score: state.score, level: state.level, streak: state.bestStreak, date: new Date().toISOString().slice(0, 10) };
    if (state.score > 0) {
      scores.push(entry);
      scores.sort((a, b) => b.score - a.score);
      scores.length = Math.min(scores.length, 5);
      store.set(KEY_SCORES, scores);
    }

    $('over-score').textContent = fmt(state.score);
    $('over-streak').textContent = state.bestStreak;
    $('over-level').textContent = state.level;
    $('over-best').hidden = !(state.score > 0 && state.score > previousBest);

    const missed = mostMissed();
    fill($('over-missed'), missed.length
      ? missed.map((m) => '/' + m.prefix + ' (mask ' + S.describe('0.0.0.0', m.prefix).mask + '): missed ' + m.count + (m.count === 1 ? ' time' : ' times'))
      : ['None. Clean run!']);

    const body = $('over-scores');
    body.textContent = '';
    if (!scores.length) {
      const tr = el('tr');
      const td = el('td', '', 'No scores yet. Get one right to get on the board.');
      td.colSpan = 5;
      tr.appendChild(td);
      body.appendChild(tr);
    }
    scores.forEach((s, i) => {
      const tr = el('tr', s === entry ? 'current' : '');
      [i + 1, fmt(s.score), s.level || '–', s.streak || 0, s.date || ''].forEach((text) => tr.appendChild(el('td', '', String(text))));
      body.appendChild(tr);
    });
    $('over-storage').hidden = store.isPersistent();

    const onTheWeb = /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    state.shareText = 'I scored ' + fmt(state.score) + ' on Subnet Rush: level ' + state.level + ', best streak ' + state.bestStreak + '.' +
      (missed.length ? ' My nemesis: ' + missed.map((m) => '/' + m.prefix).join(', ') + '.' : '') +
      ' Can you beat it?' + (onTheWeb ? ' ' + location.origin + location.pathname : '');
    $('copy-msg').textContent = '';
    $('copy-box').hidden = true;
    $('btn-copy').textContent = 'Copy my score';

    show('over');
    $('over-title').focus();
    beep(SOUNDS.over);
    announce('Game over. Score ' + state.score + '. Best streak ' + state.bestStreak + '.');
  }

  function copyScore() {
    const done = () => {
      $('btn-copy').textContent = 'Copied!';
      $('copy-msg').textContent = 'Copied to your clipboard: "' + state.shareText + '"';
    };
    const manual = () => {
      // Last resort: show the text selected so it can be copied by hand.
      const box = $('copy-box');
      box.hidden = false;
      box.value = state.shareText;
      box.focus();
      box.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      if (ok) done(); else $('copy-msg').textContent = 'Couldn\'t reach the clipboard. The text is selected below: copy it by hand.';
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(state.shareText).then(done, manual);
        return;
      }
    } catch (e) { /* fall through */ }
    manual();
  }

  // ---------- menu, practice setup, lessons ----------

  function openMenu() {
    const scores = loadScores();
    $('start-best').hidden = !scores.length;
    if (scores.length) $('start-best').textContent = 'High score: ' + fmt(scores[0].score);
    // First-timers are pointed at the lessons; after that, the game is the main button.
    const learned = store.get(KEY_LEARNED, false) === true;
    $('btn-learn').classList.toggle('primary', !learned);
    $('btn-start').classList.toggle('primary', learned);
    $('btn-learn').textContent = learned ? 'Review the lessons' : 'Start here: learn the basics (5 min)';
    show('start');
    (learned ? $('btn-start') : $('btn-learn')).focus();
  }

  function buildPracticeOptions() {
    const select = $('practice-prefix');
    const add = (value, label, short) => {
      const option = el('option', '', label);
      option.value = value;
      option.dataset.short = short;
      select.appendChild(option);
    };
    range(16, 30).forEach((prefix) => {
      const d = S.describe('0.0.0.0', prefix);
      add(String(prefix), '/' + prefix + '  ·  mask ' + d.mask + '  ·  ' + fmt(d.usableHosts) + ' hosts', '/' + prefix);
    });
    add(range(24, 30).join(','), 'Mixed /24 to /30', 'mixed /24–/30');
    add(range(16, 30).join(','), 'Mixed /16 to /30', 'mixed /16–/30');
    select.value = '24';
  }

  function openPractice() {
    show('practice');
    $('practice-prefix').focus();
  }

  const lessons = Array.from(document.querySelectorAll('[data-lesson]'));

  function buildLessons() {
    const example = S.describe('192.168.10.77', 26);
    $('learn-plain-bits').appendChild(bitsRow('IP ' + example.ip, example.ipBits, null));
    renderBits($('learn-split-bits'), example, true);
    $('learn-mask').textContent = example.mask;
    fill($('learn-steps'), S.steps(example));

    const body = $('learn-cheat').querySelector('tbody');
    range(16, 30).forEach((prefix) => {
      const d = S.describe('0.0.0.0', prefix);
      const tr = el('tr');
      [
        '/' + prefix,
        d.mask,
        prefix % 8 === 0 ? 'whole octet' : d.blockSize + ' (' + d.octetName + ' octet)',
        fmt(d.usableHosts)
      ].forEach((text) => tr.appendChild(el('td', '', text)));
      body.appendChild(tr);
    });
  }

  function showLesson(index) {
    state.lesson = index;
    lessons.forEach((lesson, i) => { lesson.hidden = i !== index; });
    $('learn-count').textContent = 'Lesson ' + (index + 1) + ' of ' + lessons.length;
    $('btn-learn-back').textContent = index === 0 ? 'Back to menu' : 'Back';
    $('btn-learn-next').textContent = index === lessons.length - 1 ? 'Start the game' : 'Next';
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
  $('btn-practice').addEventListener('click', openPractice);
  $('btn-over-practice').addEventListener('click', openPractice);
  $('btn-practice-go').addEventListener('click', startPractice);
  $('btn-practice-back').addEventListener('click', openMenu);
  $('btn-learn-next').addEventListener('click', () => {
    if (state.lesson === lessons.length - 1) {
      store.set(KEY_LEARNED, true);
      startGame();
    } else {
      showLesson(state.lesson + 1);
    }
  });
  $('btn-learn-back').addEventListener('click', () => {
    if (state.lesson === 0) openMenu(); else showLesson(state.lesson - 1);
  });
  $('answer-form').addEventListener('submit', onSubmit);
  $('btn-hint').addEventListener('click', () => {
    showHint();
    // Hand focus back to where the player was working.
    if (state.kind === 'choice') { $('choices').querySelector('button').focus(); return; }
    const next = state.ask.map((k) => inputs[k]).find((input) => input.value.trim() === '') || inputs[state.ask[0]];
    next.focus();
  });
  $('btn-continue').addEventListener('click', continueAfterMiss);
  $('btn-quit').addEventListener('click', quit);
  $('btn-copy').addEventListener('click', copyScore);
  $('btn-sound').addEventListener('click', () => {
    state.sound = !state.sound;
    store.set(KEY_SOUND, state.sound);
    renderSound();
    beep(SOUNDS.correct);
  });

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || state.screen !== 'play') return;
    if (event.key === 'h' || event.key === 'H' || event.key === '?') {
      event.preventDefault();
      showHint();
      return;
    }
    if (state.kind !== 'choice') return;
    const buttons = Array.from($('choices').querySelectorAll('button'));
    if (/^[1-4]$/.test(event.key) && buttons[Number(event.key) - 1]) {
      event.preventDefault();
      choose(Number(event.key) - 1);
      return;
    }
    const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    const at = buttons.indexOf(document.activeElement);
    if (move && at !== -1) {
      event.preventDefault();
      buttons[(at + move + buttons.length) % buttons.length].focus();
    }
  });

  buildLessons();
  buildPracticeOptions();
  renderSound();
  renderHud();
  openMenu();
})();
