/**
 * 퀴즈 기록 → 구글 스프레드시트
 *
 * 설치 방법은 README.md의 「구글 스프레드시트 연동」을 따르세요.
 * 요약: 스프레드시트 > 확장 프로그램 > Apps Script 에 이 코드를 붙여 넣고
 *       setup 실행 → 배포 > 새 배포 > 웹 앱(실행: 나 / 액세스: 모든 사용자)
 *       → 받은 URL을 js/config.js 의 SHEET_WEBAPP_URL 에 넣기
 */

// js/config.js 의 SHEET_TOKEN 과 같은 값(비워 두면 검사하지 않음)
var TOKEN = 'q1221-0b23f5199cb6';

// 배포된 코드가 이 파일인지 확인하는 표시: 웹 앱 URL을 브라우저로 열면 "version"으로 보인다.
var VERSION = '2026-12-20a';

var SHEET_ROUNDS = '회차기록';
var SHEET_ITEMS = '문항기록';

var ROUND_HEADERS = [
  '받은 시각', '제출 ID', '학번', '이름', '회차', '점수(100)', '맞힌 개수',
  '1차 정답', '2차 정답', '요약 탭 열림', '열림 사유', '시작 시각', '종료 시각'
];
var ITEM_HEADERS = [
  '받은 시각', '제출 ID', '학번', '회차', '순번', '문항 ID', '형식', '단락', '쪽',
  '결과', '1차 답', '2차 답', '정답'
];

// 날짜·시각으로 표시할 열 번호(1부터)
var ROUND_DATE_COLS = [1, 12, 13];
var ITEM_DATE_COLS = [1];

/** 처음 한 번 실행: 시트와 머리글을 만든다. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  getSheet_(ss, SHEET_ROUNDS, ROUND_HEADERS, ROUND_DATE_COLS);
  getSheet_(ss, SHEET_ITEMS, ITEM_HEADERS, ITEM_DATE_COLS);
}

/**
 * GET 요청
 * - 주소만 열면 연결 확인용 {"ok":true,...}
 * - ?check=제출ID&token=…&callback=함수명 : 퀴즈 화면이 '실제로 저장됐는지' 확인할 때 쓴다(JSONP).
 * - ?role=학번&token=…&callback=함수명     : 탭3에서 학생이 자기 모둠 역할을 볼 때 쓴다(JSONP).
 */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.check) return jsonp_(p.callback, checkSaved_(p));
  if (p.role) return jsonp_(p.callback, lookupRole_(p));
  return json_({ ok: true, message: 'quiz endpoint alive', version: VERSION });
}

function checkSaved_(p) {
  if (TOKEN && p.token !== TOKEN) return { ok: false, error: 'invalid token' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000); // 저장 중인 요청이 끝난 뒤에 확인한다.
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_ROUNDS);
    var found = sheet && sheet.getRange('B:B').createTextFinder(String(p.check)).matchEntireCell(true).findNext();
    return { ok: true, saved: !!found };
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = JSON.parse(e.postData.contents);
    if (TOKEN && data.token !== TOKEN) {
      console.warn('거부: 토큰 불일치 (config.js의 SHEET_TOKEN과 이 파일의 TOKEN이 같은지 확인)');
      return json_({ ok: false, error: 'invalid token' });
    }
    if (!data.submissionId || !data.studentId) {
      console.warn('거부: 필수 항목 없음');
      return json_({ ok: false, error: 'missing fields' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var rounds = getSheet_(ss, SHEET_ROUNDS, ROUND_HEADERS, ROUND_DATE_COLS);

    // 같은 제출이 두 번 들어오면(재전송) 무시한다.
    var dup = rounds.getRange('B:B').createTextFinder(String(data.submissionId)).matchEntireCell(true).findNext();
    if (dup) { console.log('중복 제출이라 건너뜀: ' + data.submissionId); return json_({ ok: true, duplicate: true }); }

    var now = new Date();
    // 문항기록을 먼저 쓰고, 회차기록 한 줄을 마지막에 쓴다. 회차기록에 제출 ID가 있으면 '저장 완료'로 본다.
    var items = Array.isArray(data.items) ? data.items : [];
    if (items.length) {
      var sheet = getSheet_(ss, SHEET_ITEMS, ITEM_HEADERS, ITEM_DATE_COLS);
      var rows = items.map(function (it) {
        return [
          now, data.submissionId, safe_(data.studentId), num_(data.round), num_(it.no),
          safe_(it.id), safe_(it.type), safe_(it.section), safe_(it.page), safe_(it.result),
          safe_(it.answer1), safe_(it.answer2), safe_(it.correctAnswer)
        ];
      });
      // getRange는 appendRow와 달리 행을 늘려 주지 않으므로, 시트 끝(기본 1000행)을 넘으면 먼저 행을 추가한다.
      var start = sheet.getLastRow() + 1;
      var extra = start + rows.length - 1 - sheet.getMaxRows();
      if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(), extra);
      sheet.getRange(start, 1, rows.length, ITEM_HEADERS.length).setValues(rows);
    }
    rounds.appendRow([
      now, data.submissionId, safe_(data.studentId), safe_(data.studentName), num_(data.round),
      num_(data.score), num_(data.correct), num_(data.firstTry), num_(data.secondTry),
      data.unlocked ? 'O' : 'X', safe_(data.unlockReason), date_(data.startedAt), date_(data.finishedAt)
    ]);

    console.log('저장: 학번 ' + data.studentId + ', ' + data.round + '회차, ' + data.score + '점');
    return json_({ ok: true });
  } catch (err) {
    // 실행 기록(왼쪽 메뉴의 '실행')에서 오류 내용을 볼 수 있게 남긴다.
    console.error('doPost 오류: ' + err + (err && err.stack ? '\n' + err.stack : ''));
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 점검용: 편집기에서 이 함수를 골라 실행하면 학생 제출과 같은 방식으로 시트에 한 줄을 기록하고,
 * 결과를 실행 로그에 보여 준다(학번 00000). 배포·네트워크와 관계없이 코드만 점검할 수 있다.
 */
function testPost() {
  var now = new Date().toISOString();
  var res = doPost({ postData: { contents: JSON.stringify({
    token: TOKEN, submissionId: 'editor-test-' + Date.now(), studentId: '00000', studentName: '편집기 테스트',
    round: 0, score: 0, correct: 0, firstTry: 0, secondTry: 0, unlocked: false, unlockReason: '',
    startedAt: now, finishedAt: now,
    items: [{ no: 1, id: 'test', type: '점검', section: '-', page: '-', result: '-', answer1: '1/2', answer2: '', correctAnswer: '-' }]
  }) } });
  console.log('코드 버전 ' + VERSION + ' / 결과: ' + res.getContent());
}

function getSheet_(ss, name, headers, dateCols) {
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    (dateCols || []).forEach(function (c) {
      sheet.getRange(2, c, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    });
  }
  return sheet;
}

/**
 * 글자는 글자 그대로 저장한다. 앞에 ' 를 붙이면 시트가 숫자·날짜·수식으로 바꾸지 않는다
 * (학번 앞자리 0 보존, 답 '1/2'이 날짜로 바뀌는 것과 '=…' 수식 입력 방지).
 */
function safe_(v) {
  var s = v == null ? '' : String(v).slice(0, 500);
  return s ? "'" + s : '';
}

/** ISO 시각 문자열 → 날짜 값(스프레드시트 시간대로 표시). 읽을 수 없으면 글자로 둔다. */
function date_(v) {
  var d = new Date(v);
  return v && !isNaN(d.getTime()) ? d : safe_(v);
}

function num_(v) {
  var n = Number(v);
  return isFinite(n) ? n : '';
}

function jsonp_(cb, obj) {
  if (!/^[A-Za-z_$][\w$]{0,63}$/.test(cb || '')) return json_(obj);
  return ContentService.createTextOutput(cb + '(' + JSON.stringify(obj) + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


// ═════════════════════════ 모둠 역할 분배 ═════════════════════════
//
// '설정' 탭 형식(1행 머리글)
//   A열: '학생 수' 아래 칸에 학생 수, '역할' 아래로 역할 이름을 한 칸에 하나씩(빈칸에서 멈춤)
//   B열: '학번'  C열: '모둠'(예: 3모둠)  '역할(개인별)' 열: 분배 결과가 자동으로 표시됨
//
// 사용: 스프레드시트 메뉴 [퀴즈 도구 → 역할 무작위 분배] (또는 편집기에서 assignRoles 실행)
// 규칙: 모둠마다 역할을 하나씩 무작위로 맡기고, 남는 학생은 EXTRA_ROLE.
//       모둠 인원보다 역할이 많으면 한 학생이 역할을 둘 이상 맡는다(예: '패들렛 담당 · 발표 담당').

var SHEET_SETTINGS = '설정';
var SHEET_ROLE = '역할 분배기';
var EXTRA_ROLE = '모둠원';
var ROLE_TABLE_HEADER_ROW = 6; // '역할 분배기' 탭의 표 머리글 행(모둠 | 학번 | 역할)

/** 스프레드시트를 열면 '퀴즈 도구' 메뉴가 생긴다. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('퀴즈 도구')
    .addItem('역할 무작위 분배', 'assignRoles')
    .addToUi();
}

function assignRoles() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { /* 편집기에서 실행하면 알림 창 없이 로그만 남긴다 */ }

  var settings = ss.getSheetByName(SHEET_SETTINGS);
  if (!settings) throw new Error("'" + SHEET_SETTINGS + "' 탭을 찾을 수 없습니다.");
  var cfg = readSettings_(settings);
  if (!cfg.roles.length) throw new Error("'설정' 탭 A열의 '역할' 아래에 역할을 한 개 이상 적어 주세요.");
  if (!cfg.students.length) throw new Error("'설정' 탭 B열('학번')에 학번이 없습니다.");

  var existing = ss.getSheetByName(SHEET_ROLE);
  if (ui && existing && existing.getLastRow() > 0) {
    var answer = ui.alert('역할 다시 뽑기', '이미 배정된 역할이 있습니다. 새로 뽑으면 모든 학생의 역할이 바뀝니다. 계속할까요?', ui.ButtonSet.YES_NO);
    if (answer !== ui.Button.YES) return;
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var rows = distributeRoles_(cfg.students, cfg.roles, Math.random);
    writeRoleSheet_(ss, rows, cfg);
    linkSettingsRoles_(settings);
  } finally {
    lock.releaseLock();
  }

  var msg = '학생 ' + cfg.students.length + '명, ' + countGroups_(rows) + '개 모둠에 역할을 배정했습니다.' +
    (cfg.warnings.length ? '\n\n확인할 점:\n- ' + cfg.warnings.join('\n- ') : '');
  console.log(msg);
  if (ui) ui.alert('역할 분배 완료', msg, ui.ButtonSet.OK);
}

/** '설정' 탭을 읽는다. 머리글 글자로 위치를 찾으므로 행을 조금 옮겨도 동작한다. */
function readSettings_(sheet) {
  var lastRow = Math.max(sheet.getLastRow(), 1);
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var v = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var head = v[0].map(function (h) { return String(h).trim(); });
  var idCol = head.indexOf('학번');
  var groupCol = head.indexOf('모둠');
  if (idCol < 0 || groupCol < 0) throw new Error("'설정' 탭 1행에 '학번'과 '모둠' 머리글이 필요합니다.");

  var expected = 0, roles = [];
  for (var r = 0; r < v.length; r++) {
    var a = String(v[r][0]).trim();
    if (a === '학생 수' && r + 1 < v.length) expected = Number(v[r + 1][0]) || 0;
    if (a === '역할') {
      for (var k = r + 1; k < v.length; k++) {
        var role = String(v[k][0]).trim();
        if (!role) break;
        roles.push(role);
      }
    }
  }

  var students = [], seen = {}, warnings = [];
  for (var i = 1; i < v.length; i++) {
    var id = idText_(v[i][idCol]);
    if (!id) continue;
    if (seen[id]) { warnings.push('학번 ' + id + '이(가) 두 번 적혀 있어 한 번만 배정했습니다.'); continue; }
    seen[id] = true;
    var group = String(v[i][groupCol]).trim();
    if (!group) { warnings.push('학번 ' + id + '의 모둠이 비어 있어 \'모둠 미정\'으로 묶었습니다.'); group = '모둠 미정'; }
    students.push({ raw: v[i][idCol], id: id, group: group });
  }
  if (expected && expected !== students.length) {
    warnings.push("'설정'의 학생 수(" + expected + ')와 실제 학번 개수(' + students.length + ')가 다릅니다.');
  }
  return { expected: expected, roles: roles, students: students, warnings: warnings };
}

/** 모둠별로 섞은 뒤 역할을 하나씩 나눠 준다. rand는 0 이상 1 미만의 난수를 돌려주는 함수. */
function distributeRoles_(students, roles, rand) {
  var groups = {}, order = [];
  students.forEach(function (s) {
    if (!groups[s.group]) { groups[s.group] = []; order.push(s.group); }
    groups[s.group].push(s);
  });
  order.sort(compareGroups_);

  var out = [];
  order.forEach(function (g) {
    var members = groups[g].slice();
    for (var i = members.length - 1; i > 0; i--) { // 피셔-예이츠 섞기
      var j = Math.floor(rand() * (i + 1));
      var t = members[i]; members[i] = members[j]; members[j] = t;
    }
    var given = members.map(function () { return []; });
    roles.forEach(function (role, i) { given[i % members.length].push(role); });
    var rows = members.map(function (m, i) {
      return {
        raw: m.raw, id: m.id, group: g,
        role: given[i].length ? given[i].join(' · ') : EXTRA_ROLE,
        rank: given[i].length ? roles.indexOf(given[i][0]) : roles.length
      };
    });
    rows.sort(function (a, b) { return a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    out = out.concat(rows);
  });
  return out;
}

function writeRoleSheet_(ss, rows, cfg) {
  var sheet = ss.getSheetByName(SHEET_ROLE) || ss.insertSheet(SHEET_ROLE);
  sheet.clear();
  var h = ROLE_TABLE_HEADER_ROW;
  var groups = countGroups_(rows);
  var check = '학생 ' + rows.length + '명 · ' + groups + '개 모둠' +
    (cfg.expected ? (cfg.expected === rows.length ? " · '설정'의 학생 수와 일치" : ' · ⚠ 학생 수 불일치') : '') +
    (cfg.warnings.length ? ' · ⚠ ' + cfg.warnings.join(' / ') : '');

  sheet.getRange(1, 1).setValue('역할 분배기').setFontWeight('bold').setFontSize(14);
  sheet.getRange(2, 1, 2, 2).setValues([['분배 시각', new Date()], ['확인', check]]);
  sheet.getRange(2, 2).setNumberFormat('yyyy-mm-dd hh:mm');
  sheet.getRange(2, 1, 2, 1).setFontWeight('bold');
  sheet.getRange(4, 1).setValue("다시 뽑기: 메뉴 [퀴즈 도구 → 역할 무작위 분배]  ·  한 명만 바꾸려면 아래 표의 '역할' 칸을 고치세요(웹 앱 탭3과 '설정' 탭에 바로 반영).")
    .setFontColor('#666666');

  // 왼쪽 표: 모둠 | 학번 | 역할  (웹 앱 탭3이 읽는 표)
  sheet.getRange(h, 1, 1, 3).setValues([['모둠', '학번', '역할']]).setFontWeight('bold').setBackground('#e3efe9');
  sheet.getRange(h + 1, 1, rows.length, 3).setValues(rows.map(function (r) { return [r.group, r.raw, r.role]; }));

  // 오른쪽 표: 모둠별 한눈에 보기(왼쪽 표를 고치면 함께 바뀌는 수식)
  var names = cfg.roles.concat([EXTRA_ROLE]);
  var groupList = [];
  rows.forEach(function (r) { if (groupList.indexOf(r.group) < 0) groupList.push(r.group); });
  sheet.getRange(h, 5, 1, names.length + 1).setValues([['모둠'].concat(names)]).setFontWeight('bold').setBackground('#e3efe9');
  var grid = groupList.map(function (g, gi) {
    var row = h + 1 + gi;
    return [g].concat(names.map(function (n, ni) {
      var col = colLetter_(6 + ni);
      var end = h + rows.length;
      return '=IFERROR(TEXTJOIN(", ",TRUE,FILTER($B$' + (h + 1) + ':$B$' + end + ',$A$' + (h + 1) + ':$A$' + end + '=$E' + row +
        ',ISNUMBER(SEARCH(' + col + '$' + h + ',$C$' + (h + 1) + ':$C$' + end + ')))),"")';
    }));
  });
  sheet.getRange(h + 1, 5, grid.length, grid[0].length).setValues(grid);

  sheet.setFrozenRows(h);
  sheet.autoResizeColumns(1, 5 + names.length);
  return sheet;
}

/** '설정' 탭의 '역할(개인별)' 열이 '역할 분배기' 표를 따라 보이도록 수식을 넣는다. */
function linkSettingsRoles_(settings) {
  var head = settings.getRange(1, 1, 1, Math.max(settings.getLastColumn(), 1)).getValues()[0]
    .map(function (x) { return String(x).trim(); });
  var roleCol = head.indexOf('역할(개인별)') + 1;
  var idCol = head.indexOf('학번') + 1;
  if (!roleCol || !idCol) return;
  var maxRows = settings.getMaxRows();
  if (maxRows > 1) settings.getRange(2, roleCol, maxRows - 1, 1).clearContent();
  var ids = colLetter_(idCol) + '2:' + colLetter_(idCol);
  var h = ROLE_TABLE_HEADER_ROW;
  settings.getRange(2, roleCol).setFormula(
    '=ARRAYFORMULA(IF(' + ids + '="","",IFERROR(VLOOKUP(' + ids + ",'" + SHEET_ROLE + "'!$B$" + (h + 1) + ':$C,2,FALSE),"미배정")))');
}

/** 탭3: 학번으로 역할 찾기 */
function lookupRole_(p) {
  if (TOKEN && p.token !== TOKEN) return { ok: false, error: 'invalid token' };
  var id = String(p.role).trim().slice(0, 20);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_ROLE);
  if (!sheet || sheet.getLastRow() <= ROLE_TABLE_HEADER_ROW) return { ok: true, ready: false };
  var h = ROLE_TABLE_HEADER_ROW;
  var n = sheet.getLastRow() - h;
  var table = sheet.getRange(h + 1, 1, n, 3).getValues();
  var when = sheet.getRange(2, 2).getValue();
  var assignedAt = when instanceof Date ? Utilities.formatDate(when, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm') : '';
  for (var i = 0; i < table.length; i++) {
    if (idText_(table[i][1]) === id) {
      return { ok: true, ready: true, found: true, id: id, group: String(table[i][0]).trim(),
        role: String(table[i][2]).trim() || EXTRA_ROLE, assignedAt: assignedAt };
    }
  }
  return { ok: true, ready: true, found: false, id: id };
}

function idText_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return String(Math.round(v));
  return String(v).trim();
}

function compareGroups_(a, b) {
  var na = parseInt(String(a).replace(/[^0-9]/g, ''), 10), nb = parseInt(String(b).replace(/[^0-9]/g, ''), 10);
  if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
  if (isNaN(na) !== isNaN(nb)) return isNaN(na) ? 1 : -1;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

function countGroups_(rows) {
  var seen = {};
  rows.forEach(function (r) { seen[r.group] = true; });
  return Object.keys(seen).length;
}

function colLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
