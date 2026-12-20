/*
 * 효과음: '두구두구두구' 드럼롤 + 공개 순간 심벌.
 * 음원 파일 없이 브라우저(Web Audio)에서 바로 만든다.
 * 브라우저 정책상 소리는 사용자가 버튼을 누른 순간에만 시작할 수 있다.
 */
(function () {
  'use strict';

  var ctx = null;
  var noise = null;

  function noiseBuffer(ac) {
    if (noise && noise.sampleRate === ac.sampleRate) return noise;
    var len = Math.floor(ac.sampleRate * 1.5);
    var buf = ac.createBuffer(1, len, ac.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noise = buf;
    return buf;
  }

  // 톰 한 번: 음높이가 살짝 떨어지는 사인파 + 짧은 잡음(타격감)
  function tom(ac, out, t, freq, vol) {
    var o = ac.createOscillator();
    var g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq * 1.7, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.07);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + 0.22);

    var n = ac.createBufferSource();
    var hp = ac.createBiquadFilter();
    var ng = ac.createGain();
    n.buffer = noiseBuffer(ac);
    hp.type = 'highpass'; hp.frequency.value = 1800;
    ng.gain.setValueAtTime(vol * 0.3, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    n.connect(hp); hp.connect(ng); ng.connect(out);
    n.start(t); n.stop(t + 0.06);
  }

  // 공개 순간: 심벌(높은 잡음, 길게 사라짐) + 낮은 북 한 번
  function crash(ac, out, t) {
    var n = ac.createBufferSource();
    var hp = ac.createBiquadFilter();
    var g = ac.createGain();
    n.buffer = noiseBuffer(ac);
    hp.type = 'highpass'; hp.frequency.value = 3200;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.45, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    n.connect(hp); hp.connect(g); g.connect(out);
    n.start(t); n.stop(t + 1.35);
    tom(ac, out, t, 65, 0.95);
  }

  /**
   * 드럼롤을 예약한다. 테스트에서 OfflineAudioContext로도 쓸 수 있게 컨텍스트를 받는다.
   * start: 시작 시각(초), dur: 길이(초). 끝나는 순간(start + dur)에 심벌이 울린다.
   */
  function schedule(ac, out, start, dur) {
    var master = ac.createGain();
    master.gain.value = 0.8;
    master.connect(out);
    var t = start, i = 0;
    while (t < start + dur - 0.06) {
      var p = (t - start) / dur;              // 0 → 1
      tom(ac, master, t, i % 2 ? 150 : 100,   // '두-구' 높낮이 번갈아
        0.3 + 0.55 * p);                      // 점점 크게
      t += 0.17 - 0.11 * p;                   // 점점 빠르게(170ms → 60ms 간격)
      i++;
    }
    crash(ac, master, start + dur);
    return i;
  }

  /** 버튼을 누른 순간 호출: ms 동안 드럼롤, 끝에 심벌. 소리를 낼 수 없으면 조용히 넘어간다. */
  function drumRoll(ms) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = ctx || new AC();
      if (ctx.state === 'suspended') ctx.resume();
      schedule(ctx, ctx.destination, ctx.currentTime + 0.03, ms / 1000);
      return true;
    } catch (e) {
      return false;
    }
  }

  window.QuizSound = { drumRoll: drumRoll, schedule: schedule };
})();
