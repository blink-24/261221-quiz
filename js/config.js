/*
 * 교사용 설정 파일 — 이 파일만 고치면 됩니다.
 */
window.QUIZ_CONFIG = {
  // ── 구글 스프레드시트 연동 ──────────────────────────────
  // google-apps-script/Code.gs 를 웹 앱으로 배포한 뒤 받은 URL을 넣으세요.
  // 비워 두면 기록은 학생 기기(브라우저)에만 저장되고 시트로는 보내지 않습니다.
  SHEET_WEBAPP_URL: 'https://script.google.com/macros/s/AKfycbzFgQgguSt8e1p_HSG8jTzhZWvbUvgRSPe7RCHbw6jQzW4xGwO2SZ0UK_G0M554v3b21w/exec',

  // Code.gs 의 TOKEN 과 같은 값을 넣으세요(무작위 문자열 권장).
  // 학생 화면의 코드에 그대로 보이므로 '비밀번호'가 아니라 엉뚱한 요청을 거르는 표식입니다.
  SHEET_TOKEN: 'q1221-0b23f5199cb6',

  // ── 학생 식별 ─────────────────────────────────────────
  // 학번 형식(기본: 숫자 4~6자리. 예: 10101)
  STUDENT_ID_PATTERN: '^\\d{4,6}$',
  STUDENT_ID_PLACEHOLDER: '예: 10101',
  // true로 바꾸면 이름 칸도 받습니다(개인정보 최소 수집을 위해 기본은 학번만).
  ASK_NAME: false,

  // ── 퀴즈 규칙 ─────────────────────────────────────────
  QUESTIONS_PER_ROUND: 5,
  ATTEMPTS_PER_QUESTION: 2,
  // 점수: 1차 시도 정답 / 2차 시도 정답 (5문항 × 20점 = 100점 만점)
  POINTS_FIRST_TRY: 20,
  POINTS_SECOND_TRY: 10,

  // ── 탭2(제재 요약) 열림 조건 ──────────────────────────
  // 한 회차에서 이 개수 이상 맞히면 열림
  UNLOCK_MIN_CORRECT: 4,
  // true: 2차 시도에서 맞힌 문항도 '맞힌 개수'에 넣음 / false: 1차 시도 정답만 셈
  COUNT_SECOND_TRY_AS_CORRECT: true,
  // 위 조건을 못 채워도 이 회차 수만큼 끝까지 풀면 열림
  UNLOCK_AFTER_ROUNDS: 3,

  // 브라우저 저장소 이름(같은 주소에서 다른 퀴즈를 운영할 때만 바꾸세요)
  STORAGE_PREFIX: 'quiz261221'
};
