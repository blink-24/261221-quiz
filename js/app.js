(function () {
  'use strict';

  var CFG = window.QUIZ_CONFIG;
  var BANK = window.QUESTION_BANK;
  var BY_ID = {};
  BANK.forEach(function (q) { BY_ID[q.id] = q; });

  var TYPE_LABEL = { blank: '빈칸 채우기', ox: 'OX', mc: '객관식' };
  var KEY_LAST = CFG.STORAGE_PREFIX + ':last';
  var KEY_QUEUE = CFG.STORAGE_PREFIX + ':queue';

  var state = null; // 현재 학생의 기록

  // ───────────────────────── 유틸
  function $(sel) { return document.querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function range(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }
  function pageNum(q) { var m = /\d+/.exec(q.page); return m ? Number(m[0]) : 0; }
  function nowIso() { return new Date().toISOString(); }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* 저장 공간 부족 등 */ }
  }
  function studentKey(id) { return CFG.STORAGE_PREFIX + ':student:' + id; }
  function persist() { if (state) save(studentKey(state.id), state); }

  // ───────────────────────── 채점
  function norm(s) {
    return String(s).normalize('NFC')
      .replace(/[\s '"‘’“”`.,!?·()\[\]{}<>「」『』〈〉《》~\-–—…:;○]/g, '')
      .toLowerCase();
  }
  var PARTICLES = ['으로', '에서', '이다', '은', '는', '이', '가', '을', '를', '에', '의', '로', '과', '와', '도', '만'];
  function blankCorrect(input, answers) {
    var n = norm(input);
    if (!n) return false;
    var targets = answers.map(norm);
    if (targets.indexOf(n) >= 0) return true;
    for (var i = 0; i < PARTICLES.length; i++) {
      var p = PARTICLES[i];
      if (n.length > p.length && n.slice(-p.length) === p && targets.indexOf(n.slice(0, -p.length)) >= 0) return true;
    }
    return false;
  }

  // ───────────────────────── 문항 뽑기
  function pickRound() {
    var n = CFG.QUESTIONS_PER_ROUND;
    var seen = state.seen || [];
    var avail = BANK.filter(function (q) { return seen.indexOf(q.id) < 0; });
    if (avail.length < n) { // 문항을 다 돌았으면 처음부터 다시
      state.seen = [];
      avail = BANK.slice();
    }
    avail = shuffle(avail);
    var picked = [];
    var groups = {};
    function groupsOf(q) { return q.group ? [].concat(q.group) : []; }
    function ok(q) { return picked.indexOf(q) < 0 && groupsOf(q).every(function (g) { return !groups[g]; }); }
    function take(q) { picked.push(q); groupsOf(q).forEach(function (g) { groups[g] = true; }); }
    // 한 회차에 세 형식이 고루 나오도록 형식별로 하나씩 먼저 뽑는다.
    ['blank', 'ox', 'mc'].forEach(function (t) {
      if (picked.length >= n) return;
      for (var i = 0; i < avail.length; i++) {
        if (avail[i].type === t && ok(avail[i])) { take(avail[i]); return; }
      }
    });
    for (var i = 0; i < avail.length && picked.length < n; i++) if (ok(avail[i])) take(avail[i]);
    for (var k = 0; k < avail.length && picked.length < n; k++) if (picked.indexOf(avail[k]) < 0) take(avail[k]);
    picked.sort(function (a, b) { return pageNum(a) - pageNum(b); });
    return picked;
  }

  function startRound() {
    var qs = pickRound();
    var perm = {};
    qs.forEach(function (q) {
      if (q.type === 'mc') perm[q.id] = shuffle(range(q.options.length));
      if (q.type === 'ox' && q.retry) perm[q.id + ':retry'] = shuffle(range(q.retry.options.length));
    });
    state.current = {
      submissionId: uid(),
      round: state.rounds.length + 1,
      startedAt: nowIso(),
      qids: qs.map(function (q) { return q.id; }),
      perm: perm,
      idx: 0,
      items: qs.map(function (q) { return { id: q.id, tries: [], status: null }; })
    };
    qs.forEach(function (q) { if (state.seen.indexOf(q.id) < 0) state.seen.push(q.id); });
    persist();
    renderQuiz();
  }

  // ───────────────────────── 탭2 열림
  function correctCount(items) {
    return items.filter(function (it) {
      return it.status === 'first' || (CFG.COUNT_SECOND_TRY_AS_CORRECT && it.status === 'second');
    }).length;
  }
  function bestCorrect() {
    return state.rounds.reduce(function (m, r) { return Math.max(m, r.correct); }, 0);
  }
  function checkUnlock(lastCorrect) {
    if (state.unlocked) return false;
    if (lastCorrect >= CFG.UNLOCK_MIN_CORRECT) {
      state.unlocked = true; state.unlockReason = CFG.UNLOCK_MIN_CORRECT + '문항 이상 정답';
    } else if (state.rounds.length >= CFG.UNLOCK_AFTER_ROUNDS) {
      state.unlocked = true; state.unlockReason = CFG.UNLOCK_AFTER_ROUNDS + '회차 완료';
    }
    if (state.unlocked) { state.unlockedAt = nowIso(); return true; }
    return false;
  }

  // ───────────────────────── 화면: 공통
  function setTab(name) {
    if (name === 'summary' && !(state && state.unlocked)) name = 'summary-locked';
    var base = name === 'summary-locked' ? 'summary' : name;
    document.querySelectorAll('.tab').forEach(function (b) {
      var on = b.dataset.tab === base;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#panel-quiz').hidden = base !== 'quiz';
    $('#panel-summary').hidden = base !== 'summary';
    $('#panel-roles').hidden = base !== 'roles';
    if (name === 'summary') renderSummary();
    if (name === 'summary-locked') renderLocked();
    if (name === 'roles') renderRoles();
    window.scrollTo(0, 0);
  }

  function refreshChrome() {
    var tab2 = $('#tab-summary');
    var unlocked = !!(state && state.unlocked);
    tab2.classList.toggle('is-locked', !unlocked);
    $('#tab-summary-icon').textContent = unlocked ? '' : '🔒';
    var bar = $('#statusbar');
    if (!state) { bar.hidden = true; return; }
    bar.hidden = false;
    var who = '학번 ' + state.id + (state.name ? ' · ' + state.name : '');
    var done = state.rounds.length;
    var progress = unlocked
      ? '제재 요약 열림'
      : '요약까지: 한 회차 ' + CFG.UNLOCK_MIN_CORRECT + '문항 정답(최고 ' + bestCorrect() + '개) 또는 ' +
        CFG.UNLOCK_AFTER_ROUNDS + '회차 완료(' + Math.min(done, CFG.UNLOCK_AFTER_ROUNDS) + '/' + CFG.UNLOCK_AFTER_ROUNDS + ')';
    $('#status-who').textContent = who;
    $('#status-progress').textContent = progress;
    renderSync();
  }

  // 시트 저장 상태: idle(보낼 것 없음) | sending | saved(저장 확인) | failed(확인 실패, 자동 재시도)
  var syncState = 'idle';
  function renderSync() {
    var el = $('#sync');
    var box = $('#save-status');
    if (!CFG.SHEET_WEBAPP_URL) { el.textContent = '기록 저장: 이 기기에만'; if (box) box.hidden = true; return; }
    var n = load(KEY_QUEUE, []).length;
    var text, cls;
    if (n && syncState === 'failed') {
      text = '선생님 시트에 아직 저장되지 않았어요(' + n + '건). 인터넷 연결을 확인해 주세요. 자동으로 다시 보냅니다.'; cls = 'is-failed';
    } else if (n) {
      text = '선생님 시트에 저장하는 중…'; cls = 'is-sending';
    } else if (syncState === 'saved') {
      text = '선생님 시트에 저장되었어요.'; cls = 'is-saved';
    } else {
      text = ''; cls = '';
    }
    el.textContent = n ? (syncState === 'failed' ? '시트 저장 실패 · ' + n + '건 대기' : '시트 저장 중…') : (syncState === 'saved' ? '시트 저장 확인됨' : '시트 연결됨');
    if (box) { box.hidden = !text; box.textContent = text; box.className = 'save-status ' + cls; }
  }

  // ───────────────────────── 화면: 시작(학번 입력)
  function renderLogin() {
    var p = $('#panel-quiz');
    p.innerHTML =
      '<section class="card intro">' +
        '<h2>이렇게 풀어요</h2>' +
        '<ol class="rules">' +
          '<li>한 회차에 <b>' + CFG.QUESTIONS_PER_ROUND + '문항</b>이 무작위로 나와요. 빈칸 채우기·OX·객관식이 섞여 있어요.</li>' +
          '<li>문항마다 <b>기회는 두 번</b>. 처음에 틀리면 원문(쪽수)을 근거로 한 힌트가 나와요.</li>' +
          '<li>1차 정답 ' + CFG.POINTS_FIRST_TRY + '점, 2차 정답 ' + CFG.POINTS_SECOND_TRY + '점으로 <b>100점 만점</b> 환산해요.</li>' +
          '<li>다시 풀면 <b>새 문항 ' + CFG.QUESTIONS_PER_ROUND + '개</b>가 나와요.</li>' +
          '<li>한 회차에 <b>' + CFG.UNLOCK_MIN_CORRECT + '문항 이상</b> 맞히거나, <b>' + CFG.UNLOCK_AFTER_ROUNDS +
            '회차</b>를 끝까지 풀면 ‘제재 요약’ 탭이 열려요.</li>' +
        '</ol>' +
        '<form id="login" class="login" autocomplete="off" novalidate>' +
          '<label for="sid">학번</label>' +
          '<input id="sid" inputmode="numeric" placeholder="' + esc(CFG.STUDENT_ID_PLACEHOLDER) + '" required>' +
          (CFG.ASK_NAME ? '<label for="sname">이름</label><input id="sname" placeholder="이름">' : '') +
          '<p class="form-msg" id="login-msg" role="alert"></p>' +
          '<button class="btn primary" type="submit">시작하기</button>' +
        '</form>' +
        (CFG.SHEET_WEBAPP_URL
          ? '<p class="fine">학번과 풀이 결과는 선생님의 구글 스프레드시트로 전송됩니다.</p>'
          : '<p class="fine">풀이 기록은 이 기기의 브라우저에만 저장됩니다.</p>') +
      '</section>';
    var last = load(KEY_LAST, null);
    if (last) $('#sid').value = last;
    $('#login').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('#sid').value.trim();
      var name = CFG.ASK_NAME ? $('#sname').value.trim() : '';
      if (!new RegExp(CFG.STUDENT_ID_PATTERN).test(id)) {
        $('#login-msg').textContent = '학번을 확인해 주세요. (' + CFG.STUDENT_ID_PLACEHOLDER + ')';
        return;
      }
      if (CFG.ASK_NAME && !name) { $('#login-msg').textContent = '이름을 입력해 주세요.'; return; }
      login(id, name);
    });
  }

  function login(id, name) {
    save(KEY_LAST, id);
    state = load(studentKey(id), null) || { id: id, name: '', rounds: [], seen: [], unlocked: false, current: null };
    if (name) state.name = name;
    persist();
    prefetchRole(id); // 탭3에서 바로 볼 수 있게 역할을 미리 받아 둔다
    refreshChrome();
    if (state.current) renderQuiz();
    else renderHome();
  }

  function logout() {
    state = null;
    refreshChrome();
    setTab('quiz');
    renderLogin();
  }

  // ───────────────────────── 화면: 회차 시작 전
  function renderHome() {
    var p = $('#panel-quiz');
    var n = state.rounds.length;
    var history = n
      ? '<ul class="history">' + state.rounds.slice().reverse().map(function (r) {
          return '<li><span>' + r.round + '회차</span><b>' + r.score + '점</b><span>' + r.correct + '/' + CFG.QUESTIONS_PER_ROUND + ' 정답</span></li>';
        }).join('') + '</ul>'
      : '';
    p.innerHTML =
      '<section class="card center">' +
        '<p class="eyebrow">' + (n ? n + '회차까지 풀었어요' : '첫 회차') + '</p>' +
        '<h2>' + (n + 1) + '회차 퀴즈를 시작할까요?</h2>' +
        '<p class="muted">문항 은행 ' + BANK.length + '개 중 아직 풀지 않은 문항에서 ' + CFG.QUESTIONS_PER_ROUND + '개가 나와요.</p>' +
        '<button class="btn primary" id="go">' + (n ? '새 문항으로 풀기' : '시작하기') + '</button>' +
        history +
      '</section>';
    $('#go').addEventListener('click', startRound);
  }

  // ───────────────────────── 화면: 문항
  function promptHtml(text) {
    return esc(text).replace(/___/g, '<span class="blank" aria-label="빈칸"></span>');
  }

  function renderQuiz() {
    var cur = state.current;
    if (cur.idx >= cur.qids.length) return finishRound();
    var q = BY_ID[cur.qids[cur.idx]];
    var item = cur.items[cur.idx];
    var tryNo = item.tries.length; // 0: 1차, 1: 2차
    var finished = item.status !== null;
    var p = $('#panel-quiz');

    var dots = cur.items.map(function (it, i) {
      var cls = it.status ? 'dot is-' + it.status : (i === cur.idx ? 'dot is-now' : 'dot');
      return '<span class="' + cls + '"></span>';
    }).join('');

    var firstWrong = tryNo >= 1 && item.status !== 'first';
    var useRetry = q.type === 'ox' && firstWrong && !!q.retry;
    var body = '';
    if (useRetry) {
      body += '<p class="prompt prompt-orig">' + promptHtml(q.prompt) + ' <span class="ox-mine">내 답: ' + esc(item.tries[0]) + ' ✗</span></p>';
      body += hintHtml(q);
      body += '<p class="retry-label">두 번째 기회</p>';
      body += '<p class="prompt">' + esc(q.retry.prompt) + '</p>';
      body += optionsHtml(q.retry.options, cur.perm[q.id + ':retry'], item, finished, q.retry.answer, true);
    } else {
      body += '<p class="prompt">' + promptHtml(q.prompt) + '</p>';
      if (q.type === 'blank') {
        body +=
          '<form id="blank-form" class="blank-form" autocomplete="off">' +
            '<input id="blank-input" placeholder="빈칸에 들어갈 말" ' + (finished ? 'disabled' : '') + ' aria-label="답 입력">' +
            (finished ? '' : '<button class="btn primary" type="submit">확인</button>') +
          '</form>';
      } else if (q.type === 'ox') {
        body += '<div class="ox">' + ['O', 'X'].map(function (v) {
          var chosen = item.tries.indexOf(v) >= 0;
          var cls = 'ox-btn' + (chosen ? (v === q.answer ? ' is-right' : ' is-wrong') : '');
          if (finished && v === q.answer) cls += ' is-right';
          return '<button class="' + cls + '" data-val="' + v + '" ' + (finished || chosen ? 'disabled' : '') + '>' + v + '</button>';
        }).join('') + '</div>';
      } else {
        body += optionsHtml(q.options, cur.perm[q.id], item, finished, q.answer, false);
      }
    }

    p.innerHTML =
      '<div class="quiz-top"><span>' + cur.round + '회차 · ' + (cur.idx + 1) + ' / ' + cur.qids.length + '</span><span class="dots">' + dots + '</span></div>' +
      '<section class="card question">' +
        '<div class="q-meta"><span class="badge badge-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
          '<span class="q-section">〈' + esc(q.section) + '〉 ' + esc(q.page) + '</span></div>' +
        body +
        '<div id="feedback">' + feedbackHtml(q, item) + '</div>' +
        (finished ? '<button class="btn primary next" id="next">' + (cur.idx + 1 < cur.qids.length ? '다음 문제' : '결과 보기') + '</button>' : '') +
      '</section>';

    // 이벤트
    if (!finished) {
      if (q.type === 'blank') {
        var input = $('#blank-input');
        input.focus();
        $('#blank-form').addEventListener('submit', function (e) {
          e.preventDefault();
          var v = input.value.trim();
          if (!v) { input.focus(); return; }
          submit(q, item, v, blankCorrect(v, q.answers));
        });
      } else if (q.type === 'ox' && !useRetry) {
        document.querySelectorAll('.ox-btn').forEach(function (b) {
          b.addEventListener('click', function () { submit(q, item, b.dataset.val, b.dataset.val === q.answer); });
        });
      } else {
        var ans = useRetry ? q.retry.answer : q.answer;
        document.querySelectorAll('.opt').forEach(function (b) {
          b.addEventListener('click', function () {
            var orig = Number(b.dataset.orig);
            var tag = useRetry ? 'retry:' + orig : 'opt:' + orig;
            submit(q, item, tag, orig === ans);
          });
        });
      }
    } else {
      $('#next').addEventListener('click', function () {
        cur.idx++;
        persist();
        renderQuiz();
      });
      $('#next').focus();
    }
  }

  function optionsHtml(options, perm, item, finished, answer, isRetry) {
    var prefix = isRetry ? 'retry:' : 'opt:';
    return '<ol class="opts">' + perm.map(function (orig, i) {
      var chosen = item.tries.indexOf(prefix + orig) >= 0;
      var cls = 'opt';
      if (chosen) cls += orig === answer ? ' is-right' : ' is-wrong';
      if (finished && orig === answer) cls += ' is-right';
      return '<li><button class="' + cls + '" data-orig="' + orig + '" ' + (finished || chosen ? 'disabled' : '') + '>' +
        '<span class="opt-no">' + '①②③④⑤⑥'.charAt(i) + '</span><span>' + esc(options[orig]) + '</span></button></li>';
    }).join('') + '</ol>';
  }

  function correctAnswerText(q) {
    if (q.type === 'blank') return q.answers[0];
    if (q.type === 'mc') return q.options[q.answer];
    return q.answer + (q.retry ? ' — ' + q.retry.options[q.retry.answer] : '');
  }

  function feedbackHtml(q, item) {
    var tryNo = item.tries.length;
    if (item.status === 'first' || item.status === 'second') {
      return '<div class="fb fb-right"><p class="fb-title">' + (item.status === 'first' ? '정답이에요! +' + CFG.POINTS_FIRST_TRY + '점' : '두 번째에 맞혔어요! +' + CFG.POINTS_SECOND_TRY + '점') + '</p>' +
        (q.type === 'blank' ? '<p>정답: <b>' + esc(q.answers[0]) + '</b></p>' : '') +
        (q.explain ? '<p>' + esc(q.explain) + '</p>' : '') + '</div>';
    }
    if (item.status === 'wrong') {
      return '<div class="fb fb-wrong"><p class="fb-title">아쉬워요. 정답을 확인하세요.</p>' +
        '<p>정답: <b>' + esc(correctAnswerText(q)) + '</b></p>' +
        (q.explain ? '<p>' + esc(q.explain) + '</p>' : '<p class="muted">근거: 원문 ' + esc(q.page) + '</p>') + '</div>';
    }
    if (tryNo === 1 && !(q.type === 'ox' && q.retry)) {
      var mine = q.type === 'blank' ? '<p class="muted">내 답: ' + esc(item.tries[0]) + '</p>' : '';
      return hintHtml(q, mine);
    }
    return '';
  }

  function hintHtml(q, extra) {
    return '<div class="fb fb-hint"><p class="fb-title">한 번 더! 원문 힌트</p>' + (extra || '') + '<p>' + esc(q.hint) + '</p></div>';
  }

  function submit(q, item, answer, correct) {
    item.tries.push(answer);
    var tryNo = item.tries.length;
    if (correct) item.status = tryNo === 1 ? 'first' : 'second';
    else if (tryNo >= CFG.ATTEMPTS_PER_QUESTION) item.status = 'wrong';
    persist();
    renderQuiz();
  }

  // ───────────────────────── 회차 끝
  function finishRound() {
    var cur = state.current;
    var first = cur.items.filter(function (i) { return i.status === 'first'; }).length;
    var second = cur.items.filter(function (i) { return i.status === 'second'; }).length;
    var raw = first * CFG.POINTS_FIRST_TRY + second * CFG.POINTS_SECOND_TRY;
    var max = cur.items.length * CFG.POINTS_FIRST_TRY;
    var score = Math.round(raw / max * 100);
    var correct = correctCount(cur.items);
    var record = {
      round: cur.round, score: score, correct: correct, first: first, second: second,
      startedAt: cur.startedAt, finishedAt: nowIso(), submissionId: cur.submissionId
    };
    state.rounds.push(record);
    var justUnlocked = checkUnlock(correct);
    var items = cur.items;
    state.current = null;
    persist();
    queueSubmission(record, items);
    refreshChrome();
    renderResult(record, items, justUnlocked);
    renderSync();
  }

  function renderResult(r, items, justUnlocked) {
    var p = $('#panel-quiz');
    var rows = items.map(function (it, i) {
      var q = BY_ID[it.id];
      var label = it.status === 'first' ? '1차 정답' : it.status === 'second' ? '2차 정답' : '오답';
      var mine = it.tries.map(function (t) { return answerLabel(q, t); }).join(' → ');
      return '<li class="res res-' + it.status + '">' +
        '<div class="res-head"><span class="res-no">' + (i + 1) + '</span><span class="badge badge-' + q.type + '">' + TYPE_LABEL[q.type] + '</span>' +
          '<span class="res-status">' + label + '</span></div>' +
        '<p class="res-prompt">' + promptHtml(q.prompt) + '</p>' +
        '<p class="res-ans">내 답: ' + esc(mine) + '</p>' +
        (it.status !== 'first' ? '<p class="res-ans">정답: <b>' + esc(correctAnswerText(q)) + '</b> <span class="muted">(원문 ' + esc(q.page) + ')</span></p>' : '') +
      '</li>';
    }).join('');

    var unlockMsg = '';
    if (justUnlocked) {
      unlockMsg = '<div class="unlock-msg"><p><b>‘제재 요약’ 탭이 열렸어요!</b> (' + esc(state.unlockReason) + ')</p>' +
        '<button class="btn primary" id="to-summary">제재 요약 보러 가기</button></div>';
    } else if (!state.unlocked) {
      var left = CFG.UNLOCK_AFTER_ROUNDS - state.rounds.length;
      unlockMsg = '<p class="muted center">한 회차에 ' + CFG.UNLOCK_MIN_CORRECT + '문항 이상 맞히면 ‘제재 요약’이 열려요.' +
        (left > 0 ? ' (또는 ' + left + '회차 더 풀면 열려요)' : '') + '</p>';
    }

    p.innerHTML =
      '<section class="card center result">' +
        '<p class="eyebrow">' + r.round + '회차 결과</p>' +
        '<p class="score"><b>' + r.score + '</b><span>/ 100점</span></p>' +
        '<p class="muted">1차 정답 ' + r.first + '개 · 2차 정답 ' + r.second + '개 · 오답 ' + (items.length - r.first - r.second) + '개</p>' +
        unlockMsg +
        '<p id="save-status" class="save-status" hidden></p>' +
        '<div class="actions"><button class="btn ' + (justUnlocked ? '' : 'primary') + '" id="again">새 문항으로 다시 풀기</button>' +
        (state.unlocked && !justUnlocked ? '<button class="btn" id="to-summary">제재 요약 보기</button>' : '') + '</div>' +
      '</section>' +
      '<section class="card next-card"><p class="eyebrow">다음 단계</p>' +
        '<p>퀴즈를 마쳤다면 모둠 활동에서 맡을 역할을 확인하세요.</p>' +
        '<button class="btn" id="to-roles">③ 모둠 역할 확인하기</button></section>' +
      '<section class="card"><h3>문항별 확인</h3><ol class="results">' + rows + '</ol></section>';
    $('#again').addEventListener('click', startRound);
    $('#to-roles').addEventListener('click', function () { setTab('roles'); });
    var ts = $('#to-summary');
    if (ts) ts.addEventListener('click', function () { setTab('summary'); });
    window.scrollTo(0, 0);
  }

  function answerLabel(q, t) {
    if (t.indexOf('opt:') === 0) return q.options[Number(t.slice(4))];
    if (t.indexOf('retry:') === 0) return q.retry.options[Number(t.slice(6))];
    return t;
  }

  // ───────────────────────── 탭2
  function renderSummary() {
    var panel = $('#panel-summary');
    panel.innerHTML = '';
    panel.appendChild(document.getElementById('summary-template').content.cloneNode(true));
  }

  function renderLocked() {
    var panel = $('#panel-summary');
    var msg;
    if (!state) {
      msg = '<p>먼저 ‘퀴즈’ 탭에서 학번을 입력하고 퀴즈를 풀어 주세요.</p>';
    } else {
      msg = '<ul class="lock-cond">' +
        '<li>한 회차에서 <b>' + CFG.UNLOCK_MIN_CORRECT + '문항 이상</b> 맞히기 <span class="muted">(지금까지 최고 ' + bestCorrect() + '개)</span></li>' +
        '<li>또는 퀴즈를 <b>' + CFG.UNLOCK_AFTER_ROUNDS + '회차</b>까지 끝까지 풀기 <span class="muted">(' + state.rounds.length + '회차 완료)</span></li>' +
      '</ul>';
    }
    panel.innerHTML =
      '<section class="card center locked"><p class="lock-icon" aria-hidden="true">🔒</p><h2>아직 잠겨 있어요</h2>' + msg +
      '<button class="btn primary" id="back-quiz">퀴즈 풀러 가기</button></section>';
    $('#back-quiz').addEventListener('click', function () { setTab('quiz'); });
  }

  // ───────────────────────── 탭3: 모둠 역할
  // 탭1에서 학번을 넣으면 역할을 미리 받아 두고(prefetch), 탭3에서는 '확인'을 누르면
  // 드럼롤 2초 뒤에 공개한다. 선생님이 다시 뽑았을 수 있으니 탭3을 열 때 뒤에서 새로 확인한다.
  var DRUM_MS = 2000;
  var roleCache = {};   // 학번 → { res, at }
  var rolePending = {}; // 학번 → 진행 중인 요청
  var revealed = {};    // 이번 접속에서 이미 공개한 역할(같은 역할이면 다시 두구두구 하지 않음)
  var roleSeq = 0;
  var drumming = false;

  function validId(id) { return new RegExp(CFG.STUDENT_ID_PATTERN).test(id || ''); }
  function roleKey(res) { return [res.id, res.group, res.role, res.assignedAt].join('|'); }

  function fetchRole(id) {
    if (!CFG.SHEET_WEBAPP_URL) return Promise.resolve(null);
    if (rolePending[id]) return rolePending[id];
    var pr = jsonp({ role: id }).then(function (res) {
      delete rolePending[id];
      if (res && res.ok) roleCache[id] = { res: res, at: Date.now() };
      return res;
    });
    rolePending[id] = pr;
    return pr;
  }

  function prefetchRole(id) { if (validId(id)) fetchRole(id); }

  function renderRoles() {
    var panel = $('#panel-roles');
    var sid = (state && state.id) || load(KEY_LAST, '') || '';
    var done = !!(state && state.rounds.length);
    panel.innerHTML =
      '<section class="card roles-intro">' +
        '<p class="eyebrow">모둠 활동</p>' +
        '<h2>내 모둠 역할 확인</h2>' +
        '<p class="muted">' + (done
          ? '퀴즈를 마쳤어요. 이제 이번 모둠 활동에서 맡을 역할을 확인하세요.'
          : '퀴즈를 먼저 마친 뒤 확인하기를 권해요. 지금 미리 볼 수도 있어요.') + '</p>' +
        '<form id="role-form" class="role-form" autocomplete="off" novalidate>' +
          '<label for="role-sid">학번</label>' +
          '<div class="role-row">' +
            '<input id="role-sid" inputmode="numeric" placeholder="' + esc(CFG.STUDENT_ID_PLACEHOLDER) + '" value="' + esc(sid) + '">' +
            '<button class="btn" type="submit">불러오기</button>' +
          '</div>' +
          '<p class="form-msg" id="role-msg" role="alert"></p>' +
        '</form>' +
      '</section>' +
      '<div id="role-result" aria-live="polite"></div>';
    $('#role-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('#role-sid').value.trim();
      if (!validId(id)) {
        $('#role-msg').textContent = '학번을 확인해 주세요. (' + CFG.STUDENT_ID_PLACEHOLDER + ')';
        return;
      }
      $('#role-msg').textContent = '';
      showRole(id);
    });
    if (validId(sid)) showRole(sid);
  }

  function showRole(id) {
    var seq = ++roleSeq;
    var box = $('#role-result');
    if (!CFG.SHEET_WEBAPP_URL) {
      box.innerHTML = roleNote('역할 명단이 아직 연결되지 않았어요', '선생님이 역할 명단을 연결하면 여기에서 볼 수 있어요.', false);
      return;
    }
    var cached = roleCache[id];
    if (cached) {
      renderRoleState(id, cached.res, seq);       // 미리 받아 둔 정보로 바로 보여 주고
      fetchRole(id).then(function (res) {         // 뒤에서 최신인지 확인
        if (seq !== roleSeq || drumming || !res || !res.ok) return;
        if (JSON.stringify(res) !== JSON.stringify(cached.res)) renderRoleState(id, res, seq);
      });
      return;
    }
    box.innerHTML = '<section class="card role-card is-loading"><p class="role-label">학번 ' + esc(id) + '</p><p class="role-wait">역할을 불러오는 중…</p></section>';
    fetchRole(id).then(function (res) { if (seq === roleSeq) renderRoleState(id, res, seq); });
  }

  function renderRoleState(id, res, seq, animate) {
    var box = $('#role-result');
    if (!box) return;
    var retry = function () { delete roleCache[id]; showRole(id); };
    if (!res || !res.ok) {
      box.innerHTML = roleNote('역할을 불러오지 못했어요', '인터넷 연결을 확인하고 다시 시도해 주세요.', true, '다시 시도');
    } else if (!res.ready) {
      box.innerHTML = roleNote('아직 역할이 배정되지 않았어요', '선생님이 역할을 뽑으면 여기에서 볼 수 있어요. 잠시 뒤 다시 확인해 주세요.', true);
    } else if (!res.found) {
      box.innerHTML = roleNote('명단에서 학번 ' + esc(id) + '을(를) 찾지 못했어요', '학번을 다시 확인해 보세요. 그래도 없으면 선생님께 알려 주세요.', false);
    } else if (revealed[roleKey(res)]) {
      var roles = String(res.role).split(' · ');
      var plain = roles.length === 1 && roles[0] === '모둠원';
      box.innerHTML =
        '<section class="card role-card is-revealed' + (animate ? ' pop' : '') + '">' +
          roleHead(res) +
          '<p class="role-caption">나의 역할</p>' +
          roles.map(function (r) { return '<p class="role-name">' + esc(r) + '</p>'; }).join('') +
          (plain ? '<p class="role-note">따로 맡은 담당 없이 모둠원으로 활동에 함께 참여해요.</p>' : '') +
          '<p class="role-meta">' + (res.assignedAt ? esc(res.assignedAt) + ' 배정 · ' : '') + '역할이 바뀌면 다시 확인하세요.</p>' +
          '<button class="btn" id="role-refresh" type="button">다시 확인</button>' +
        '</section>';
    } else {
      box.innerHTML =
        '<section class="card role-card is-ready">' +
          roleHead(res) +
          '<p class="role-caption">나의 역할은…</p>' +
          '<p class="role-mystery" aria-label="아직 공개 전">? ? ?</p>' +
          '<button class="btn primary role-reveal" id="role-reveal" type="button">확인</button>' +
          '<p class="role-meta">누르면 두구두구… ' + (DRUM_MS / 1000) + '초 뒤에 공개돼요. (소리가 나요)</p>' +
        '</section>';
      $('#role-reveal').addEventListener('click', function () { reveal(id, res); });
    }
    var again = $('#role-refresh');
    if (again) again.addEventListener('click', retry);
  }

  function roleHead(res) {
    return '<p class="role-label">학번 ' + esc(res.id) + '</p><p class="role-group">' + esc(res.group) + '</p>';
  }

  function reveal(id, res) {
    var seq = roleSeq;
    drumming = true;
    if (window.QuizSound) window.QuizSound.drumRoll(DRUM_MS);
    $('#role-result').innerHTML =
      '<section class="card role-card is-drumming" aria-busy="true">' +
        roleHead(res) +
        '<p class="role-drum" aria-hidden="true">🥁</p>' +
        '<p class="role-drumtext">두구두구두구…</p>' +
        '<div class="role-progress"><span style="animation-duration:' + DRUM_MS + 'ms"></span></div>' +
      '</section>';
    var fresh = null; // 드럼롤 동안 최신 정보를 한 번 더 받아서, 그걸로 공개한다
    delete roleCache[id];
    fetchRole(id).then(function (r) { if (r && r.ok) fresh = r; });
    setTimeout(function () {
      drumming = false;
      if (seq !== roleSeq) return;
      var final = fresh || res;
      if (final.found) revealed[roleKey(final)] = true;
      renderRoleState(id, final, seq, true);
    }, DRUM_MS);
  }

  function roleNote(title, body, retry, label) {
    return '<section class="card role-card is-empty"><h3>' + title + '</h3><p class="muted">' + body + '</p>' +
      (retry ? '<button class="btn" id="role-refresh" type="button">' + (label || '다시 확인') + '</button>' : '') + '</section>';
  }

  // ───────────────────────── 구글 스프레드시트 전송
  function queueSubmission(record, items) {
    if (!CFG.SHEET_WEBAPP_URL) return;
    var payload = {
      token: CFG.SHEET_TOKEN,
      submissionId: record.submissionId,
      studentId: state.id,
      studentName: state.name || '',
      round: record.round,
      score: record.score,
      correct: record.correct,
      firstTry: record.first,
      secondTry: record.second,
      unlocked: !!state.unlocked,
      unlockReason: state.unlockReason || '',
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      items: items.map(function (it, i) {
        var q = BY_ID[it.id];
        return {
          no: i + 1, id: q.id, type: TYPE_LABEL[q.type], section: q.section, page: q.page,
          result: it.status === 'first' ? '1차 정답' : it.status === 'second' ? '2차 정답' : '오답',
          answer1: it.tries[0] ? answerLabel(q, it.tries[0]) : '',
          answer2: it.tries[1] ? answerLabel(q, it.tries[1]) : '',
          correctAnswer: correctAnswerText(q)
        };
      })
    };
    var queue = load(KEY_QUEUE, []);
    queue.push(payload);
    save(KEY_QUEUE, queue);
    flushQueue();
  }

  var flushing = false;
  var retryTimer = null;
  var retries = 0;
  function flushQueue() {
    if (!CFG.SHEET_WEBAPP_URL || flushing) return;
    var queue = load(KEY_QUEUE, []);
    if (!queue.length) { renderSync(); return; }
    flushing = true;
    if (syncState !== 'failed') syncState = 'sending';
    renderSync();
    var payload = queue[0];
    // Apps Script 웹 앱은 CORS 응답을 주지 않으므로 no-cors + text/plain 으로 보낸다(응답 내용은 읽을 수 없음).
    // 그래서 보낸 뒤 JSONP로 '정말 저장됐는지'를 따로 확인하고, 확인될 때만 대기열에서 뺀다.
    // 같은 제출을 다시 보내도 시트 쪽에서 제출 ID로 중복을 거른다.
    fetch(CFG.SHEET_WEBAPP_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).then(function () {
      return confirmSaved(payload.submissionId);
    }, function () {
      return false;
    }).then(function (saved) {
      flushing = false;
      if (saved) {
        var q = load(KEY_QUEUE, []).filter(function (p) { return p.submissionId !== payload.submissionId; });
        save(KEY_QUEUE, q);
        syncState = 'saved';
        retries = 0;
        renderSync();
        if (q.length) flushQueue();
      } else {
        syncState = 'failed';
        renderSync();
        scheduleRetry();
      }
    });
  }

  function scheduleRetry() {
    if (retryTimer || retries >= 10) return;
    retries++;
    retryTimer = setTimeout(function () { retryTimer = null; flushQueue(); }, Math.min(60000, 5000 * retries));
  }

  // JSONP: <script>로 요청을 보내 Apps Script의 응답을 읽는다(CORS 제한을 피하는 방법).
  // 응답이 없거나 콜백 호출이 아니면(옛 서버, 오류 페이지, 연결 끊김) null.
  function jsonp(params) {
    return new Promise(function (resolve) {
      var cb = 'quizCb_' + Math.random().toString(36).slice(2);
      var el = document.createElement('script');
      var done = false;
      var timer = setTimeout(function () { finish(null); }, 20000);
      function finish(v) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window[cb] = function () {}; // 늦게 도착한 응답이 오류를 내지 않도록
        el.remove();
        resolve(v);
      }
      window[cb] = function (res) { finish(res || null); };
      el.onerror = function () { finish(null); };
      el.onload = function () { finish(null); };
      var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); });
      q.push('token=' + encodeURIComponent(CFG.SHEET_TOKEN || ''), 'callback=' + cb);
      el.src = CFG.SHEET_WEBAPP_URL + '?' + q.join('&');
      document.head.appendChild(el);
    });
  }

  function confirmSaved(id) {
    return jsonp({ check: id }).then(function (res) { return !!(res && res.ok && res.saved); });
  }

  // ───────────────────────── 시작
  function init() {
    document.querySelectorAll('.tab').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.dataset.tab); });
    });
    $('#switch-user').addEventListener('click', function (e) { e.preventDefault(); logout(); });
    $('#reset-me').addEventListener('click', function (e) {
      e.preventDefault();
      if (!state) return;
      if (!confirm('이 기기에 저장된 학번 ' + state.id + '의 풀이 기록과 요약 열림 상태를 지울까요?\n(이미 시트로 보낸 기록은 지워지지 않습니다.)')) return;
      localStorage.removeItem(studentKey(state.id));
      logout();
    });
    window.addEventListener('online', flushQueue);

    // 교실 공용 기기를 고려해 자동 로그인은 하지 않는다(마지막 학번만 미리 채워 둠).
    // 풀던 회차는 같은 학번으로 다시 들어오면 이어서 풀 수 있다.
    refreshChrome();
    renderLogin();
    flushQueue();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
