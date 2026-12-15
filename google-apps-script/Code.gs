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

/** 처음 한 번 실행: 시트와 머리글을 만든다. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  getSheet_(ss, SHEET_ROUNDS, ROUND_HEADERS);
  getSheet_(ss, SHEET_ITEMS, ITEM_HEADERS);
}

/** 연결 확인용: 웹 앱 URL을 브라우저로 열면 {"ok":true} 가 보인다. */
function doGet() {
  return json_({ ok: true, message: 'quiz endpoint alive' });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = JSON.parse(e.postData.contents);
    if (TOKEN && data.token !== TOKEN) return json_({ ok: false, error: 'invalid token' });
    if (!data.submissionId || !data.studentId) return json_({ ok: false, error: 'missing fields' });

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var rounds = getSheet_(ss, SHEET_ROUNDS, ROUND_HEADERS);

    // 같은 제출이 두 번 들어오면(재전송) 무시한다.
    var dup = rounds.getRange('B:B').createTextFinder(String(data.submissionId)).matchEntireCell(true).findNext();
    if (dup) return json_({ ok: true, duplicate: true });

    var now = new Date();
    rounds.appendRow([
      now, data.submissionId, safe_(data.studentId), safe_(data.studentName), num_(data.round),
      num_(data.score), num_(data.correct), num_(data.firstTry), num_(data.secondTry),
      data.unlocked ? 'O' : 'X', safe_(data.unlockReason), safe_(data.startedAt), safe_(data.finishedAt)
    ]);

    var items = Array.isArray(data.items) ? data.items : [];
    if (items.length) {
      var sheet = getSheet_(ss, SHEET_ITEMS, ITEM_HEADERS);
      var rows = items.map(function (it) {
        return [
          now, data.submissionId, safe_(data.studentId), num_(data.round), num_(it.no),
          safe_(it.id), safe_(it.type), safe_(it.section), safe_(it.page), safe_(it.result),
          safe_(it.answer1), safe_(it.answer2), safe_(it.correctAnswer)
        ];
      });
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, ITEM_HEADERS.length).setValues(rows);
    }
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function getSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return sheet;
}

/** 학생 입력이 수식(=, +, -, @로 시작)으로 해석되지 않도록 막는다. */
function safe_(v) {
  var s = v == null ? '' : String(v).slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function num_(v) {
  var n = Number(v);
  return isFinite(n) ? n : '';
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
