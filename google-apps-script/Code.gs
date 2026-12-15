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
var VERSION = '2026-12-16b';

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
 */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.check) return jsonp_(p.callback, checkSaved_(p));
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
