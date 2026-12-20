// Training Assistant (a tab in Block reports): suggests a session, a week or a whole block from the session
// library (data/training-library.json, built by data/build-library.js from published elite training), shaped
// by your recent training, wellness data, races and goals, and predicts what the planned work should achieve.
// Settings and goals are saved with your account; a suggested plan stays on screen until the settings change.
(function (TP) {
  var h = TP.h, AS = TP.assistant = {};
  var SPORTS = ['Run', 'Bike', 'Swim', 'Hyrox', 'Strength'];
  var LABEL = { Run: 'Running', Bike: 'Cycling', Swim: 'Swimming', Hyrox: 'Hyrox', Strength: 'Strength' };
  var COL = { Run: '#ff3b30', Bike: '#00a86b', Swim: '#1f7aff', Triathlon: '#ffb400', Hyrox: '#9b30ff', Strength: '#585858' };
  var TYPE_COL = { Recovery: '#999999', Endurance: '#00a86b', Long: '#2b4dff', Tempo: '#d99a00', Threshold: '#d99a00', VO2max: '#ff3b30', Speed: '#ff3b30', 'Race-specific': '#9b30ff', Brick: '#9b30ff', Strength: '#585858', Test: '#111111' };
  var PHASE_COL = { base: '#00a86b', build: '#d99a00', specific: '#9b30ff', taper: '#2b4dff' };
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var HARD = { Tempo: 1, Threshold: 1, VO2max: 1, Speed: 1, 'Race-specific': 1, Brick: 1, Test: 1 };
  var PEAK = 1.2;   // the biggest week is about 20% above your recent average, reached gradually
  // How hard the plan pushes. peak: biggest week against your recent average; hard: change to hard sessions a week;
  // build: how far weekly session counts move up their ranges.
  var INTENSITY = [
    { id: 'easy', name: 'Gentle', peak: 1.05, hard: -1, build: 0.4, about: 'Volume stays close to what you do now, with fewer hard sessions. Lowest injury and illness risk.' },
    { id: 'moderate', name: 'Balanced', peak: 1.2, hard: 0, build: 1, about: 'Builds about 20% above your recent weeks with a normal share of hard sessions.' },
    { id: 'hard', name: 'Ambitious', peak: 1.3, hard: 1, build: 1, about: 'Builds about 30% above your recent weeks and adds a hard session in bigger weeks.' },
    { id: 'max', name: 'All in', peak: 1.4, hard: 2, build: 1, about: 'The most volume and intensity the planner allows. Only if you sleep well, recover quickly and have time.' }
  ];
  function intensityOf(c) { return INTENSITY.filter(function (x) { return x.id === c.intensity; })[0] || INTENSITY[1]; }
  var DEF = { scope: 'block', weeks: 12, by: 'time', model: 'auto', seed: 0, intensity: 'moderate',
    disc: { Run: { on: true, n: '2-3' }, Bike: { on: true, n: '2-3' }, Swim: { on: true, n: '2' }, Hyrox: { on: false, n: '1-2' }, Strength: { on: true, n: '1-2' } } };

  // --- Session library ---
  var LIB = null, libErr = '', loading = false;
  function loadLib() {
    if (LIB || loading) return;
    loading = true;
    fetch('data/training-library.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { LIB = j; libErr = ''; }, function (e) { libErr = e.message; })
      .then(function () { loading = false; if (TP.view.page === 'reports' || TP.view.page === 'myweek') TP.render(); });
  }

  // --- Saved settings and goals ---
  function doc() { return TP.mine.get('assistant') || {}; }
  function cfg() {
    var s = doc().settings || {}, out = Object.assign({}, DEF, s), d = {};
    SPORTS.forEach(function (k) { d[k] = Object.assign({}, DEF.disc[k], (s.disc || {})[k] || {}); });
    out.disc = d;
    return out;
  }
  function setCfg(patch) { var d = Object.assign({}, doc()); d.settings = Object.assign({}, cfg(), patch); TP.mine.set('assistant', d); }
  function goals() { return (doc().goals || []).slice(); }
  function setGoals(list) { var d = Object.assign({}, doc()); d.goals = list; TP.mine.set('assistant', d); }

  // --- Small helpers ---
  function fin(x) { return typeof x === 'number' && isFinite(x); }
  function mean(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function median(a) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  function fmtMin(m) { m = Math.round(m); return m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : '') : m + ' min'; }
  function pace(s) { s = Math.round(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function tfmt(s) { return TP.fmtDuration(s); }
  function km(x, sport) { return x >= 10 || sport === 'Run' ? Math.round(x) + ' km' : x.toFixed(1) + ' km'; }
  function range(txt) {
    var m = String(txt).trim().match(/^(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?$/);
    if (!m) return null;
    var a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) { var t = a; a = b; b = t; }
    return b <= 14 ? [a, b] : null;
  }
  function nextMonday() { return TP.weekStart(TP.addDays(TP.today(), 7)); }

  // ===========================================================================
  // What your history shows: recent volume, fitness, thresholds, wellness and past blocks
  // ===========================================================================
  var histCache = null;
  function consentBlocked() { var G = TP.garmin; return !!(G && G.acts.length && G.consentKnown() && !G.consented()); }
  function history() {
    var G = TP.garmin, acts = G && G.loaded && !consentBlocked() ? G.acts : [], today = TP.today();
    var key = today + '|' + acts.length + '|' + (acts[0] ? acts[0].id : '') + '|' + (G ? G.wellness.length : 0) + '|' + JSON.stringify((TP.mine.get('settings') || {}).thresholds || {});
    if (histCache && histCache.key === key) return histCache;
    var H = { key: key, has: acts.length > 0, recent: {}, longest: {}, weeks: [] };
    var from6 = TP.addDays(today, -42), from12 = TP.addDays(today, -84), from26 = TP.addDays(TP.weekStart(today), -26 * 7);
    SPORTS.forEach(function (k) { H.recent[k] = { h: 0, km: 0, n: 0 }; H.longest[k] = 0; });
    var wk = {}, days6 = {};
    acts.forEach(function (a) {
      if (a.date >= today) return;
      var sp = a.sport, kmv = (a.distance_m || 0) / 1000, hrs = (a.moving_s || a.duration_s || 0) / 3600;
      if (a.date >= from6) { days6[a.date] = 1; if (H.recent[sp]) { H.recent[sp].h += hrs / 6; H.recent[sp].km += kmv / 6; H.recent[sp].n += 1 / 6; } }
      if (a.date >= from12 && H.longest[sp] !== undefined && kmv > H.longest[sp]) H.longest[sp] = kmv;
      if (a.date >= from26) { var w = TP.weekStart(a.date), x = wk[w] = wk[w] || { week: w, h: 0, n: 0 }; x.h += hrs; x.n++; }
    });
    H.activeDays = Object.keys(days6).length / 6;
    for (var w = from26; w < TP.weekStart(today); w = TP.addDays(w, 7)) H.weeks.push(wk[w] || { week: w, h: 0, n: 0 });
    var active = H.weeks.filter(function (x) { return x.n >= 2; });
    H.activeWeeks = active.length; H.avgH = mean(active.map(function (x) { return x.h; })) || 0; H.avgN = mean(active.map(function (x) { return x.n; })) || 0;
    H.weekH = SPORTS.reduce(function (s, k) { return s + H.recent[k].h; }, 0);
    H.level = H.activeWeeks >= 20 && H.avgH >= 8 ? 3 : H.activeWeeks >= 10 && H.avgH >= 4 ? 2 : 1;
    H.levelName = ['', 'Building up', 'Experienced', 'Advanced'][H.level];
    // Fitness, thresholds and intensity from the analysis.
    H.ctl = H.weekH * 55 / 7; H.atl = H.ctl;
    if (H.has) {
      try {
        var A = TP.TA, ctx = G.ctx(), prof = ctx.prof, load = A.loadModel(ctx.scored, TP.addDays(today, -90), TP.addDays(today, -1));
        if (load.length) { var last = load[load.length - 1]; H.ctl = last.ctl; H.atl = last.atl; H.load = load; }
        // Your training stress per hour, so planned sessions are scored on the same scale as your history.
        var t6 = 0, h6 = 0; ctx.scored.forEach(function (a) { if (a.date >= from6 && a.date < today && fin(a.tss) && a.hours > 0) { t6 += a.tss; h6 += a.hours; } });
        if (h6 >= 6) H.tssPerH = t6 / h6;
        var src = prof.sources || {}, runs = acts.filter(function (a) { return a.sport === 'Run' && a.date >= from12; }).length;
        if (runs && fin(prof.thr_pace_s_km)) H.thr = prof.thr_pace_s_km;
        if (!/default/.test(src.ftp || '') && fin(prof.ftp)) H.ftp = prof.ftp;
        if (acts.some(function (a) { return a.sport === 'Swim' && a.date >= from12; }) && fin(prof.css_s_100)) H.css = prof.css_s_100;
        var z = [0, 0, 0], from8 = TP.addDays(today, -56), hard = null;
        ctx.scored.forEach(function (a) {
          if (a.date < from8 || a.date >= today) return;
          z[0] += a.z1 || 0; z[1] += a.z2 || 0; z[2] += a.z3 || 0;
          if ((a.z3 >= 600 || (fin(a.intensity) && a.intensity >= 0.9 && a.hours >= 0.4)) && (!hard || a.date > hard)) hard = a.date;
        });
        var zt = z[0] + z[1] + z[2];
        if (zt > 3 * 3600) H.zones = z.map(function (x) { return x / zt * 100; });
        H.lastHard = hard;
        var rides = ctx.scored.filter(function (a) { return a.discipline === 'Bike' && a.date >= from12 && a.hours >= 1 && a.km > 0 && !/indoor|virtual/i.test(a.type || ''); });
        if (rides.length >= 2) H.rideKmh = median(rides.map(function (a) { return a.km / a.hours; }));
        if (load.length > 14) { var mx = 0; load.slice(-84).forEach(function (r) { if (fin(r.ramp) && r.ramp > mx) mx = r.ramp; }); H.maxRamp = mx; }
      } catch (e) { console.error(e); }
      var vo = acts.filter(function (a) { return fin(a.vo2max); }); if (vo.length) H.vo2 = vo[0].vo2max;
    }
    // Wellness: resting HR, HRV and sleep against heavy weeks.
    var wl = G && !consentBlocked() ? G.wellness : [];
    if (wl.length) {
      var w14 = wl.filter(function (r) { return r.date >= TP.addDays(today, -14); });
      H.rhr = mean(w14.map(function (r) { return r.rhr; }).filter(fin));
      var hrv = wl.filter(function (r) { return fin(r.hrv); }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      if (hrv.length >= 10) {
        var lastV = hrv[hrv.length - 1], base = hrv.filter(function (r) { return r.date < lastV.date && r.date >= TP.addDays(lastV.date, -28); }).map(function (r) { return r.hrv; });
        if (base.length >= 7) { var m = mean(base), sd = Math.sqrt(mean(base.map(function (v) { return (v - m) * (v - m); }))); H.hrv = { last: lastV.hrv, date: lastV.date, lo: m - sd, hi: m + sd, mean: m }; }
      }
      var byWeek = {}; wl.forEach(function (r) { var w = TP.weekStart(r.date); (byWeek[w] = byWeek[w] || []).push(r); });
      var rows = H.weeks.filter(function (x) { return x.n >= 2 && byWeek[x.week]; }).map(function (x) {
        var r = byWeek[x.week]; return { h: x.h, sleep: mean(r.map(function (y) { return y.sleep_h; }).filter(fin)), rhr: mean(r.map(function (y) { return y.rhr; }).filter(fin)) };
      });
      if (rows.length >= 8) {
        var cut = rows.map(function (r) { return r.h; }).sort(function (a, b) { return a - b; })[Math.floor(rows.length * 0.75)];
        var heavy = rows.filter(function (r) { return r.h >= cut; }), rest = rows.filter(function (r) { return r.h < cut; });
        var sl = function (a, k) { return mean(a.map(function (r) { return r[k]; }).filter(fin)); };
        H.heavy = { hours: cut, n: heavy.length, sleep: fin(sl(heavy, 'sleep')) && fin(sl(rest, 'sleep')) ? (sl(heavy, 'sleep') - sl(rest, 'sleep')) * 60 : null,
          rhr: fin(sl(heavy, 'rhr')) && fin(sl(rest, 'rhr')) ? sl(heavy, 'rhr') - sl(rest, 'rhr') : null };
      }
    }
    // Planned sessions you completed (sessions in the calendar matched to activities).
    try { var c = TP.match.compliance(from12, today); if (c && c.planned >= 8) H.completion = c.completion; } catch (e) {}
    // Past races: the taper before the best one.
    try {
      var best = null;
      TP.blocks.list().forEach(function (rv) {
        if (rv.race_date >= today) return;
        var r = TP.blocks.result(rv); if (!r || r.empty || !r.race_summary || !r.taper) return;
        var ratio = r.race_summary.display_ratio;
        if (fin(ratio) && (!best || ratio > best.ratio)) best = { ratio: ratio, name: rv.name, days: r.taper.taper_days, tsb: r.taper.tsb_race };
      });
      H.bestRace = best;
    } catch (e) {}
    histCache = H;
    return H;
  }
  function insights(H) {
    var out = [];
    if (!H.has) return out;
    out.push(H.activeWeeks >= 20 ? ['good', 'You train consistently.', 'You trained in ' + H.activeWeeks + ' of the last 26 weeks, ' + H.avgH.toFixed(1) + ' h and ' + H.avgN.toFixed(1) + ' sessions a week on average. Level set to ' + H.levelName + '.']
      : H.activeWeeks >= 10 ? ['mid', 'Some gaps in your training.', 'You trained in ' + H.activeWeeks + ' of the last 26 weeks (' + H.avgH.toFixed(1) + ' h a week when you did). Level set to ' + H.levelName + ', and the plan builds gradually.']
      : ['bad', 'Not much recent training.', 'Only ' + H.activeWeeks + ' of the last 26 weeks had two or more sessions. Level set to ' + H.levelName + ': mostly easy sessions, building slowly.']);
    if (H.zones) {
      var z = H.zones;
      out.push(z[1] > 25 ? ['mid', Math.round(z[1]) + '% of your training is moderate (grey zone).', 'Over the last 8 weeks: ' + Math.round(z[0]) + '% easy, ' + Math.round(z[1]) + '% moderate, ' + Math.round(z[2]) + '% hard by heart rate. Easier easy days and harder hard days usually work better, so the assistant leans polarised.']
        : ['good', 'Your intensity mix is healthy.', 'Over the last 8 weeks: ' + Math.round(z[0]) + '% easy, ' + Math.round(z[1]) + '% moderate, ' + Math.round(z[2]) + '% hard by heart rate.']);
    }
    if (H.heavy && (fin(H.heavy.sleep) || fin(H.heavy.rhr))) {
      var bad = (H.heavy.sleep !== null && H.heavy.sleep < -20) || (H.heavy.rhr !== null && H.heavy.rhr > 2);
      var bits = []; if (fin(H.heavy.sleep)) bits.push('sleep ' + (H.heavy.sleep < 0 ? Math.round(-H.heavy.sleep) + ' min shorter' : Math.round(H.heavy.sleep) + ' min longer'));
      if (fin(H.heavy.rhr)) bits.push('resting HR ' + (H.heavy.rhr >= 0 ? '+' : '') + H.heavy.rhr.toFixed(1) + ' bpm');
      out.push(bad ? ['bad', 'Your biggest weeks cost you recovery.', 'In weeks over ' + H.heavy.hours.toFixed(1) + ' h: ' + bits.join(', ') + '. The plan builds slowly and uses an easier week every fourth week.']
        : ['good', 'You recover well from bigger weeks.', 'In weeks over ' + H.heavy.hours.toFixed(1) + ' h: ' + bits.join(', ') + ', compared with other weeks.']);
    }
    if (fin(H.maxRamp) && H.maxRamp > 8) out.push(['bad', 'Fitness has risen too fast at times.', 'Your fastest rise in the last 12 weeks was ' + H.maxRamp.toFixed(1) + ' CTL a week, above the ~8 that raises injury and illness risk. The plan keeps rises below that.']);
    if (fin(H.completion)) out.push(H.completion >= 80 ? ['good', 'You finish ' + Math.round(H.completion) + '% of planned sessions.', 'Over the last 12 weeks. The plan uses the top of your session ranges in building weeks.']
      : ['mid', 'You finish ' + Math.round(H.completion) + '% of planned sessions.', 'Over the last 12 weeks. The plan stays near the bottom of your session ranges so it is realistic.']);
    if (H.bestRace) out.push(['good', 'Your best race came after a ' + H.bestRace.days + '-day taper.', H.bestRace.name + ': ' + Math.abs((H.bestRace.ratio - 1) * 100).toFixed(1) + '% ' + (H.bestRace.ratio >= 1 ? 'faster' : 'slower') + ' than predicted' + (fin(H.bestRace.tsb) ? ', with form at ' + (H.bestRace.tsb >= 0 ? '+' : '') + Math.round(H.bestRace.tsb) + ' on race day' : '') + '. The plan aims for a similar taper.']);
    return out;
  }

  // ===========================================================================
  // Current levels and predictions
  // ===========================================================================
  var TRI = { sprint: [0.75, 20, 5, 3, 1.04], olympic: [1.5, 40, 10, 4, 1.07], half: [1.9, 90, 21.1, 6, 1.12], full: [3.8, 180, 42.2, 9, 1.2] };
  function runTime(H, kmv) { if (!H.thr || !(kmv > 0)) return null; var d1 = 3600 / H.thr; return 3600 * Math.pow(kmv / d1, 1.06); }
  function bikeTime(H, kmv) { var v = H.rideKmh ? H.rideKmh * 1.06 : null; return v && kmv > 0 ? kmv / v * 3600 * (kmv > 100 ? 1.05 : 1) : null; }
  function swimTime(H, kmv) { return H.css && kmv > 0 ? kmv * 10 * H.css * (kmv > 1.5 ? 1.06 : 1.02) : null; }
  function triTime(H, t) { var s = swimTime(H, t[0]), b = bikeTime(H, t[1]), r = runTime(H, t[2]); return s && b && r ? s + b * (t[1] > 60 ? 1.04 : 1) + r * t[4] + t[3] * 60 : null; }
  var RACES = [
    { name: '5K', run: 5 }, { name: '10K', run: 10 }, { name: 'Half marathon', run: 21.0975 }, { name: 'Marathon', run: 42.195 },
    { name: 'Sprint triathlon', tri: 'sprint' }, { name: 'Olympic triathlon', tri: 'olympic' }, { name: 'Half Ironman (70.3)', tri: 'half' }, { name: 'Ironman', tri: 'full' }, { name: 'Hyrox', hyrox: true }];
  var ALIAS = { '5k': 0, '5 k': 0, parkrun: 0, '10k': 1, '10 k': 1, half: 2, 'half marathon': 2, hm: 2, marathon: 3, 'full marathon': 3,
    sprint: 4, 'sprint triathlon': 4, 'sprint tri': 4, olympic: 5, 'olympic triathlon': 5, 'olympic tri': 5, standard: 5,
    '70.3': 6, 'half ironman': 6, 'half-ironman': 6, 'half ironman (70.3)': 6, 'middle distance': 6, ironman: 7, 'full ironman': 7, '140.6': 7, hyrox: 8 };
  function raceNow(H, r) {
    if (!r) return null;
    var t = r.run ? (r.run > 30 ? (runTime(H, r.run) || 0) * 1.04 || null : runTime(H, r.run)) : r.tri ? triTime(H, TRI[r.tri]) : r.bike ? bikeTime(H, r.bike) : r.swim ? swimTime(H, r.swim) : null;
    if (!t) return null;
    var e = r.elev || 0;
    return t + e / 100 * (r.tri ? 180 : r.bike ? 120 : r.run ? 60 : 0);
  }
  // A typed race distance: a name ("half marathon", "70.3") or a distance ("50 km", "10 miles", "800 m").
  function parseRace(txt) {
    var t = String(txt || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!t) return null;
    var cal = upcomingRaces().filter(function (r) { return r.label.toLowerCase() === t; })[0];
    if (cal) return Object.assign({}, cal.race, { label: cal.race.name, date: cal.date, name: cal.name });
    if (ALIAS[t] !== undefined) { var r = RACES[ALIAS[t]]; return Object.assign({}, r, { label: r.name + (r.run ? ' (' + TP.round(r.run, 1) + ' km run)' : '') }); }
    var m = t.match(/^(\d+(?:[.,]\d+)?)\s*(km|k|kilometres?|kilometers?|mi|miles?|m|metres?|meters?)?(?:\s*(run|race))?$/);
    if (!m) return null;
    var v = parseFloat(m[1].replace(',', '.')), u = m[2] || 'km', mi = /^mi/.test(u);
    var kmv = mi ? v * 1.609344 : /^(m|metre|meter)/.test(u) ? v / 1000 : v;
    if (!(kmv > 0) || kmv > 500) return null;
    var known = RACES.filter(function (x) { return x.run && Math.abs(x.run - kmv) < 0.15; })[0];
    if (known) return Object.assign({}, known, { label: known.name + ' (' + TP.round(known.run, 1) + ' km)' });
    var shown = mi ? v + (v === 1 ? ' mile' : ' miles') : kmv < 1 ? Math.round(kmv * 1000) + ' m' : TP.round(kmv, 1) + ' km';
    return { name: shown + ' run', run: kmv, label: shown + ' run' + (mi ? ' (' + TP.round(kmv, 1) + ' km)' : '') };
  }
  // Races in your calendar, with what they are.
  function eventRace(p) {
    var d = String(TP.eventDistance(p) || ''), lc = d.toLowerCase(), num = parseFloat(d), out = { name: TP.eventName(p) };
    if (p.race_type === 'Run') { var a = ALIAS[lc]; if (a !== undefined) out.run = RACES[a].run; else if (num > 0) out.run = /mile/.test(lc) ? num * 1.609344 : num; out.elev = TP.num(p.course_run_elev, 0); }
    else if (p.race_type === 'Triathlon') { out.tri = /sprint/.test(lc) ? 'sprint' : /olympic|standard/.test(lc) ? 'olympic' : /half/.test(lc) ? 'half' : /iron|full/.test(lc) ? 'full' : null; out.elev = TP.num(p.course_bike_elev, 0) + TP.num(p.course_run_elev, 0); }
    else if (p.race_type === 'Bike') { if (num > 0) out.bike = /mile/.test(lc) ? num * 1.609344 : num; out.elev = TP.num(p.course_bike_elev, 0); }
    else if (p.race_type === 'Swim') { if (num > 0) out.swim = num; }
    else if (p.race_type === 'Hyrox') out.hyrox = true;
    return out;
  }
  function upcomingRaces() {
    var today = TP.today();
    return Object.keys(TP.state.events).map(function (id) { return TP.state.events[id]; })
      .filter(function (p) { return p.race_type !== 'Training Only' && p.race_date > today; })
      .sort(function (a, b) { return a.race_date < b.race_date ? -1 : 1; })
      .map(function (p) { var r = eventRace(p); return { name: TP.eventName(p), date: p.race_date, race: r, label: TP.eventName(p) + ' · ' + TP.fmt(p.race_date, '%e %b %Y'), p: p }; });
  }

  // A goal as shown: its name, where you are now (worked out live) and the target.
  var KINDS = [
    { id: 'race', name: 'A race', hint: 'Plans the block backwards from race day.' },
    { id: 'faster', name: 'Get faster', hint: 'Leans on threshold and VO2max sessions.' },
    { id: 'longer', name: 'Go longer', hint: 'Leans on long sessions and steady volume.' },
    { id: 'volume', name: 'Train more', hint: 'Raises volume gradually, watching recovery.' },
    { id: 'health', name: 'General fitness', hint: 'Mostly easy aerobic work with some variety.' }];
  function specifics(H, kind) {
    var r = H.recent;
    if (kind === 'volume') return [
      { name: 'Weekly hours', now: H.has ? H.weekH.toFixed(1) + ' h a week' : null, ph: 'e.g. ' + Math.max(4, Math.round(H.weekH * 1.25)) + ' h' },
      { name: 'Weekly running distance', now: H.has ? Math.round(r.Run.km) + ' km a week' : null, ph: 'e.g. ' + Math.max(20, Math.round(r.Run.km * 1.3 / 5) * 5) + ' km' },
      { name: 'Weekly cycling distance', now: H.has ? Math.round(r.Bike.km) + ' km a week' : null, ph: 'e.g. ' + Math.max(60, Math.round(r.Bike.km * 1.3 / 10) * 10) + ' km' },
      { name: 'Sessions completed', now: fin(H.completion) ? Math.round(H.completion) + '% completed' : null, ph: 'e.g. 90%' }];
    return [
      { name: 'Resting heart rate', now: fin(H.rhr) ? Math.round(H.rhr) + ' bpm' : null, ph: 'e.g. ' + (fin(H.rhr) ? Math.round(H.rhr) - 3 : 50) + ' bpm' },
      { name: 'VO2max', now: fin(H.vo2) ? String(Math.round(H.vo2)) : null, ph: 'e.g. ' + (fin(H.vo2) ? Math.round(H.vo2) + 3 : 50) },
      { name: 'Consistency', now: H.has ? H.activeDays.toFixed(1) + ' active days a week' : null, ph: 'e.g. 5 days' }];
  }
  function longest(H, d) { var v = H.longest[d]; return v > 0 ? (d === 'Swim' ? Math.round(v * 1000) + ' m' : km(v, d)) : 'none in the last 12 weeks'; }
  function discTime(H, disc, kmv) { return disc === 'Run' ? runTime(H, kmv) : disc === 'Bike' ? bikeTime(H, kmv) : disc === 'Swim' ? swimTime(H, kmv) : null; }
  function discLevel(H, disc) { return disc === 'Run' && H.thr ? 'Threshold ' + pace(H.thr) + ' /km' : disc === 'Bike' && H.ftp ? 'FTP ' + H.ftp + ' W' : disc === 'Swim' && H.css ? 'CSS ' + pace(H.css) + ' /100 m' : null; }
  function describe(H, g) {
    var by = g.by ? TP.fmt(g.by, '%e %b %Y') : 'Date suggested', DN = { Run: 'Running', Bike: 'Cycling', Swim: 'Swimming', Hyrox: 'Hyrox' };
    if (g.kind === 'race') {
      var r = parseRace(g.dist), e = Object.assign({}, r || {}, { elev: g.elev || (r && r.elev) || 0 }), now = raceNow(H, r ? e : null);
      return { name: 'Race: ' + (r ? r.name : g.dist) + (g.elev ? ' · ' + g.elev + ' m climb' : ''), now: now ? tfmt(now) + ' predicted' : 'not enough data yet', nowS: now, target: g.target || 'As fast as possible', by: by };
    }
    if (g.kind === 'faster') {
      var sw = g.disc === 'Swim', t = g.disc && g.dist ? discTime(H, g.disc, g.dist / (sw ? 1000 : 1)) : null;
      return { name: 'Faster' + (g.disc ? ': ' + DN[g.disc] : '') + (g.dist ? ' ' + g.dist + (sw ? ' m' : ' km') : ''), now: t ? tfmt(t) : g.disc ? discLevel(H, g.disc) || 'not enough data yet' : 'Overall', target: g.target || 'Improve', by: by };
    }
    if (g.kind === 'longer') return { name: 'Longer: ' + DN[g.disc], now: 'Longest ' + longest(H, g.disc), target: g.dist + (g.disc === 'Swim' ? ' m' : ' km'), by: by };
    var sp = g.spec != null ? specifics(H, g.kind)[g.spec] : null, k = KINDS.filter(function (x) { return x.id === g.kind; })[0];
    return { name: sp ? sp.name : k.name, now: sp ? sp.now || 'not enough data yet' : 'Overall', target: sp && g.target ? g.target : 'Improve', by: by };
  }

  // ===========================================================================
  // The planner
  // ===========================================================================
  var plan = null, planKey = '', ui = { week: 0, sel: null, moving: false, added: false };
  function chooseModel(H, c, G) {
    if (c.model !== 'auto') return { id: c.model, why: '' };
    var race = G.filter(function (g) { return g.kind === 'race' && g.by; })[0];
    var top = G[0];
    if ((top && (top.kind === 'longer' || top.kind === 'volume' || top.kind === 'health')) || (H.has && H.level === 1)) return { id: 'aerobic', why: H.level === 1 && H.has ? 'you’re building back up, so most work is easy aerobic volume' : 'your top goal is about ' + (top.kind === 'health' ? 'general fitness' : top.kind === 'volume' ? 'training more' : 'going longer') + ', so most work is steady aerobic volume' };
    if (top && top.kind === 'faster') return { id: 'pyramidal', why: 'your top goal is getting faster, so there’s regular threshold and VO2max work' };
    if (race && c.scope === 'block' && TP.daysBetween(TP.today(), race.by) <= 10 * 7) return { id: 'specific', why: 'your race is close, so sessions move towards race pace' };
    if (H.has && H.weekH > 0 && H.weekH < 5) return { id: 'sweetspot', why: 'you train under 5 h a week, where threshold work gives the most per hour' };
    if (H.zones && H.zones[1] > 25) return { id: 'polarised', why: 'a lot of your training is moderate, so easy days get easier and hard days harder' };
    return { id: 'pyramidal', why: H.has ? 'it suits your volume and intensity mix' : 'a good default until there is history to learn from' };
  }
  function model(c, H, G) { var id = chooseModel(H, c, G).id; return LIB.weekModels.filter(function (m) { return m.id === id; })[0] || LIB.weekModels[1]; }
  function speed(s) { var v = LIB.typicalSpeedKmh[s.sport]; return v ? (HARD[s.type] ? v.hard : v.easy) : 0; }
  function itemKm(x) { return x.s.sport === 'Strength' ? 0 : x.min / 60 * speed(x.s); }
  function phasesFor(n, H) {
    var shares = LIB.blockRules.phaseShares, keys = Object.keys(shares).map(Number);
    var k = keys.reduce(function (a, b) { return Math.abs(b - n) < Math.abs(a - n) ? b : a; });
    var p = shares[k].map(function (x) { return x * n / k; }), r = p.map(Math.floor);
    var left = n - r.reduce(function (a, b) { return a + b; }, 0);
    p.map(function (x, i) { return [x - Math.floor(x), i]; }).sort(function (a, b) { return b[0] - a[0]; }).slice(0, left).forEach(function (x) { r[x[1]]++; });
    if (n >= 2 && !r[3]) { r[3] = 1; r[0] = Math.max(0, r[0] - 1); }
    // Your best race followed a short taper: one week is enough.
    if (H.bestRace && H.bestRace.days <= 9 && r[3] > 1) { r[3] = 1; r[2]++; }
    var out = []; ['base', 'build', 'specific', 'taper'].forEach(function (ph, i) { for (var j = 0; j < r[i]; j++) out.push(ph); });
    return out;
  }
  function build(c, H, G, startAt) {
    var level = H.has ? H.level : 2, m = model(c, H, G), seed = c.seed || 0;
    // Goals earlier in the list win: a discipline's focus and rank come from its highest-priority goal.
    var focus = {}, rank = {}; G.forEach(function (g, i) { if (g.disc && !focus[g.disc]) { focus[g.disc] = g.kind; rank[g.disc] = i; } });
    var raceTri = G.some(function (g) { var r = g.kind === 'race' && parseRace(g.dist); return r && r.tri; });
    var hillsWanted = G.some(function (g) { return g.kind === 'race' && g.elev > 200; });
    var on = SPORTS.filter(function (d) { return c.disc[d].on && range(c.disc[d].n); });
    var nWk = c.scope === 'block' ? Math.max(2, Math.min(30, +c.weeks || 12)) : 1;
    var ph = c.scope === 'block' ? phasesFor(nWk, H) : ['build'], nB = ph.filter(function (p) { return p !== 'taper'; }).length;
    var lowRange = fin(H.completion) && H.completion < 80, IN = intensityOf(c);
    function pick(list, i) { return list.length ? list[(i + seed) % list.length] : null; }
    function cands(sport, types, phase) { return LIB.sessions.filter(function (s) { return s.sport === sport && types.indexOf(s.type) >= 0 && s.phases.indexOf(phase) >= 0 && s.level <= level && s.type !== 'Test'; }); }
    function week(w, phase, prog, recovery) {
      var cnt = {}, total = 0;
      on.forEach(function (d) { var r = range(c.disc[d].n); cnt[d] = recovery || phase === 'taper' ? r[0] : r[0] + Math.round((r[1] - r[0]) * Math.min(1, prog * (lowRange ? 0.5 : 1) * IN.build)); total += cnt[d]; });
      var endur = on.filter(function (d) { return d !== 'Strength' && cnt[d] > 0; });
      var hardN = Math.min(total, recovery ? 1 : LIB.weekRules.hardByCount[Math.max(3, Math.min(14, total))] || 1);
      // Intensity: Gentle drops a hard session; Ambitious and All in add them in building weeks (not easier weeks or the taper).
      if (!recovery && phase !== 'taper') hardN = Math.max(IN.hard < 0 ? (total >= 3 ? 1 : 0) : 0, hardN + (IN.hard > 0 ? Math.min(IN.hard, prog >= 0.34 || IN.hard > 1 ? IN.hard : 0) : IN.hard));
      else if (IN.hard < 0 && recovery) hardN = 0;
      hardN = Math.min(hardN, Math.max(1, Math.floor(total / 2)));
      if (level === 1) hardN = Math.min(hardN, recovery ? 0 : IN.hard > 0 ? 2 : 1);
      var hardTypes = phase === 'base' ? (m.id === 'polarised' ? ['VO2max', 'Speed', 'Tempo'] : m.id === 'norwegian' ? ['Threshold'] : ['Threshold', 'Tempo'])
        : phase === 'build' ? m.hardTypes : phase === 'specific' ? ['Race-specific', 'Brick', 'Threshold'] : ['Race-specific', 'Threshold'];
      if (m.id === 'aerobic') { hardN = Math.min(hardN, 1); hardTypes = ['Tempo', 'Threshold']; }
      if (m.id === 'block' && phase === 'build') { if (w % 2 === 0) hardN += 1; else { hardN = 1; hardTypes = ['Threshold']; } }
      // Hard sessions go to the disciplines with goals first, then those with the most sessions; each keeps an easier one.
      var hardBy = {}, order = endur.slice().sort(function (a, b) { var ra = focus[a] === 'faster' ? rank[a] : 99, rb = focus[b] === 'faster' ? rank[b] : 99; return ra - rb || cnt[b] - cnt[a]; }), tries = 0;
      while (hardN > 0 && order.length && tries < order.length * 4) {
        var d = order[(tries + (focus[order[0]] ? 0 : w)) % order.length], cap = cnt[d] >= 2 ? cnt[d] - 1 : endur.length === 1 ? 1 : 0;
        if ((hardBy[d] || 0) < Math.min(cap, m.id === 'block' ? 3 : 2)) { hardBy[d] = (hardBy[d] || 0) + 1; hardN--; }
        tries++;
      }
      var out = [];
      endur.forEach(function (sp, si) {
        var n = cnt[sp], hh = hardBy[sp] || 0;
        for (var i = 0; i < hh; i++) {
          var types = hardTypes.slice(); if (sp === 'Swim' || sp === 'Hyrox') types = types.concat(['Threshold', 'VO2max']);
          var cc = cands(sp, types, phase);
          if (sp === 'Bike' && phase === 'specific' && endur.indexOf('Run') >= 0 && (raceTri || endur.indexOf('Swim') >= 0) && i === hh - 1) cc = cands('Triathlon', ['Brick'], phase).concat(cc).slice(0, 1);
          if (hillsWanted && (sp === 'Run' || sp === 'Bike') && phase !== 'taper') { var hl = cc.filter(function (s) { return /hill/i.test(s.name + s.structure); }); if (hl.length && i === 0) cc = hl; }
          var s = pick(cc, w + i + si) || pick(cands(sp, phase === 'taper' ? ['Threshold', 'Tempo'] : ['Threshold', 'Tempo', 'VO2max'], 'build'), w + i);
          if (s) { out.push({ s: s, hard: true }); n--; }
        }
        if (n > 0 && (sp === 'Run' || sp === 'Bike' || (sp === 'Swim' && focus.Swim === 'longer')) && cnt[sp] >= 2) {
          var lg = pick(cands(sp, ['Long'], phase === 'taper' ? 'specific' : phase), w) || pick(cands(sp, ['Endurance'], phase), w);
          if (lg) { out.push({ s: lg, long: true }); n--; }
        }
        for (var j = 0; j < n; j++) { var e = pick(cands(sp, sp === 'Hyrox' ? ['Strength', 'Threshold'] : ['Endurance', 'Recovery'], phase), w + j + si); if (e) out.push({ s: e }); }
      });
      for (var k = 0; k < (cnt.Strength || 0); k++) { var st = pick(cands('Strength', ['Strength', 'Recovery'], phase), w + k); if (st) out.push({ s: st }); }
      place(out);
      return { phase: phase, recovery: recovery, items: out };
    }
    var weeks = ph.map(function (p, w) { var rec = c.scope === 'block' && p !== 'taper' && (w + 1) % 4 === 0; return week(w, p, nB > 1 ? Math.min(1, w / (nB - 1)) : 1, rec); });
    var start = startAt || (c.scope === 'session' ? TP.addDays(TP.today(), 1) : nextMonday());
    weeks.forEach(function (w, i) { fit(w, i, nB, i === weeks.length - 1, c, H); });
    // Race week: no session on race day, no long session, and nothing hard in the two days before.
    // Sessions are sized first, so dropping them lowers the week's volume rather than moving it elsewhere.
    var races = upcomingRaces().map(function (r) { return r.date; }).concat(G.filter(function (g) { return g.kind === 'race' && g.by; }).map(function (g) { return g.by; }));
    if (c.scope !== 'session') weeks.forEach(function (w, i) {
      w.items = w.items.filter(function (x) {
        var d = TP.addDays(start, 7 * i + x.day);
        return !races.some(function (r) { var gap = TP.daysBetween(d, r); return gap >= 0 && gap <= 6 && (gap === 0 || x.long || (x.hard && gap <= 2)); });
      });
      w.race = races.filter(function (r) { return r >= TP.addDays(start, 7 * i) && r <= TP.addDays(start, 7 * i + 6); })[0] || null;
      total(w);
    });
    return { weeks: weeks, model: m, start: start, scope: c.scope, by: c.by };
  }
  function place(out) {
    var hardDays = {}, n = out.length, used = DAYS.map(function () { return 0; });
    out.filter(function (x) { return x.long; }).forEach(function (x, i) { x.day = i === 0 ? 6 : 5; used[x.day]++; hardDays[x.day] = 1; });
    out.filter(function (x) { return x.hard; }).forEach(function (x) {
      var pref = [1, 3, 5, 2, 4, 0, 6], free = pref.filter(function (d) { return !hardDays[d] && !hardDays[d - 1] && !hardDays[d + 1]; });
      var d = free.length ? free[0] : pref.filter(function (d) { return !hardDays[d]; })[0];
      if (d === undefined) d = pref.slice().sort(function (a, b) { return used[a] - used[b]; })[0];
      x.day = d; hardDays[d] = 1; used[d]++;
    });
    var easyOrder = n <= 6 ? [4, 2, 5, 3, 1, 6, 0] : [4, 2, 0, 5, 3, 1, 6];
    out.filter(function (x) { return x.day === undefined; }).forEach(function (x) {
      var d = easyOrder.slice().sort(function (a, b) { return used[a] - used[b] || easyOrder.indexOf(a) - easyOrder.indexOf(b); })[0];
      x.day = d; used[d]++;
    });
    out.sort(function (a, b) { return a.day - b.day || (b.hard ? 1 : 0) - (a.hard ? 1 : 0); });
  }
  // Each discipline is fitted to your recent weekly volume: building weeks rise from 80% to 100% of the peak
  // (about 20% above it), easier weeks drop to 65%, and the taper cuts volume by about 40% and then 55%.
  function recentFor(H, d) { return H.recent[d] || { h: 0, km: 0 }; }
  function fit(w, i, nB, last, c, H) {
    var t = w.phase === 'taper' ? (last ? 0.45 : 0.6) : w.recovery ? 0.65 : 0.8 + 0.2 * Math.min(1, i / Math.max(1, nB - 2));
    w.items.forEach(function (x) { x.min = x.s.minutes; x.load = x.s.load; });
    SPORTS.filter(function (d) { return c.disc[d].on; }).forEach(function (d) {
      var mine = w.items.filter(function (x) { return x.s.sport === d || (x.s.sport === 'Triathlon' && d === 'Bike'); });
      if (!mine.length) return;
      var r = recentFor(H, d), byKm = c.by === 'distance' && d !== 'Strength' && r.km > 0;
      var limit = (byKm ? r.km : (r.h > 0.25 ? r.h : 1.5) * 60) * intensityOf(c).peak;
      var now = mine.reduce(function (a, x) { return a + (byKm ? itemKm(x) : x.min); }, 0);
      var f = Math.max(0.3, Math.min(1.3, limit * t / now));
      mine.forEach(function (x) { var g = HARD[x.s.type] ? Math.max(f, 0.75) : f; x.min *= g; x.load *= g; });
    });
    if (c.by === 'distance') w.items.forEach(function (x) {
      if (x.s.sport !== 'Run') return;
      var k = Math.max(1, Math.round(itemKm(x))), f = k / itemKm(x); x.min *= f; x.load *= f;
    });
    total(w);
  }
  function total(w) { w.min = w.items.reduce(function (a, x) { return a + x.min; }, 0); w.load = w.items.reduce(function (a, x) { return a + x.load; }, 0); }

  // ===========================================================================
  // Page
  // ===========================================================================
  var host = null;
  AS.render = function (root) {
    host = root;
    loadLib();
    if (libErr) { root.appendChild(h('div', { class: 'panel' }, 'Couldn’t load the session library: ' + libErr + '. Check your connection and reload.')); return; }
    if (!LIB) { root.appendChild(h('p', { class: 'muted' }, 'Loading the session library…')); return; }
    var G = TP.garmin;
    if (G && !G.loaded) { root.appendChild(h('p', { class: 'muted' }, 'Loading your activities…')); return; }
    if (consentBlocked() && G.consentPanel) root.appendChild(G.consentPanel());
    var c = cfg(), H = history(), GL = goals();
    var GA = activeGoals(GL, c), key = JSON.stringify([c, GA, H.key]);
    if (!plan || key !== planKey) {
      planKey = key; ui = { week: 0, sel: null, moving: false, added: false };
      plan = SPORTS.some(function (d) { return c.disc[d].on && range(c.disc[d].n) && range(c.disc[d].n)[1] > 0; }) ? build(c, H, GA) : null;
    }
    draw(root, c, H, GL);
  };
  function redraw() { if (!host || !host.isConnected) return; var c = cfg(), H = history(), GL = goals(); TP.clear(host); draw(host, c, H, GL); }
  function draw(root, c, H, ALL) {
    var GL = activeGoals(ALL, c);
    root.appendChild(h('div', { class: 'ta-top' }, settingsPanel(c, H, GL, ALL), h('div', { class: 'ta-side' }, goalsPanel(H, ALL, c), intensityPanel(c, H, GL))));
    var ins = insights(H);
    root.appendChild(h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, 'What your training history shows'),
      h('div', { class: 'muted small' }, H.has ? 'From your activities' + (TP.garmin.wellness.length ? ', sleep, HRV and resting heart rate' : '') + '. These shape the plan below.' : 'Nothing to learn from yet.'),
      ins.length ? h('div', { style: 'margin-top:6px' }, ins.map(function (x) { return h('div', { class: 'ta-insight' }, h('div', { class: 'ta-flag ' + x[0] }), h('div', null, h('b', null, x[1]), h('div', { class: 'muted' }, x[2]))); }))
        : h('p', { class: 'small', style: 'margin:8px 0 0' }, 'Sync or upload your activities in Analysis and the assistant will learn what works for you: how you respond to volume and intensity, how you sleep and recover, and how your tapers went. Until then it plans from sensible defaults.')));
    if (!plan) { root.appendChild(h('div', { class: 'empty' }, h('h3', null, 'Choose a discipline'), h('p', null, 'Turn on at least one discipline with sessions a week to get a suggestion.'))); return; }
    root.appendChild(blockPanel(c, H, GL));
    root.appendChild(weekPanel(c, H, GL));
    if (c.scope !== 'session') root.appendChild(predPanel(c, H, GL));
  }

  // --- Settings ---
  function settingsPanel(c, H, GL, ALL) {
    var scope = TP.selectEl([{ value: 'block', label: 'Block' }, { value: 'week', label: 'One week' }, { value: 'session', label: 'One session' }], c.scope, { onchange: function () { setCfg({ scope: scope.value }); } });
    var weeks = TP.input('number', c.weeks, { min: 2, max: 30, onchange: function () { var v = Math.max(2, Math.min(30, Math.round(+weeks.value) || 12)); setCfg({ weeks: v }); } });
    var by = TP.chips([{ value: 'time', label: 'Time' }, { value: 'distance', label: 'Distance' }], c.by, function (v) { setCfg({ by: v }); }, 'seg seg-full');
    var disc = h('div', { class: 'ta-disc' }, h('div', { class: 'ta-disc-h' }, 'Discipline'), h('div', { class: 'ta-disc-h' }, 'Sessions a week'), h('div', { class: 'ta-disc-h' }, 'Your recent week'));
    SPORTS.forEach(function (d) {
      var x = c.disc[d], r = H.recent[d];
      var chip = h('button', { type: 'button', class: 'chip' + (x.on ? ' on' : ''), 'aria-pressed': String(x.on), onclick: function () { var nd = Object.assign({}, c.disc); nd[d] = Object.assign({}, x, { on: !x.on }); setCfg({ disc: nd }); } },
        h('span', { class: 'chip-dot', style: 'background:' + COL[d] }), LABEL[d]);
      var n = TP.input('text', x.n, { 'aria-label': LABEL[d] + ' sessions a week', placeholder: 'e.g. 2-3', disabled: !x.on, onchange: function () {
        var rr = range(n.value); n.classList.toggle('bad', !rr);
        if (!rr) { TP.toast('Use a number or a range, such as 2 or 2-4.', 'warn'); return; }
        var nd = Object.assign({}, c.disc); nd[d] = Object.assign({}, x, { n: rr[0] === rr[1] ? String(rr[0]) : rr[0] + '-' + rr[1] }); setCfg({ disc: nd });
      } });
      var useKm = c.by === 'distance' && d !== 'Strength' && r.km > 0;
      var recent = !(r.h > 0.25) ? (H.has ? 'No recent sessions: starts gently' : 'No activities yet: starts gently') : useKm ? km(r.km, d) : fmtMin(r.h * 60);
      disc.appendChild(chip); disc.appendChild(n); disc.appendChild(h('div', { class: 'ta-recent' + (x.on ? '' : ' off') }, recent));
    });
    var mdl = TP.selectEl(LIB.weekModels.map(function (m) { return { value: m.id, label: m.name }; }), c.model, { onchange: function () { setCfg({ model: mdl.value }); } });
    var ch = chooseModel(H, c, GL), chosen = LIB.weekModels.filter(function (m) { return m.id === ch.id; })[0] || {};
    var note = c.model === 'auto' ? 'Using ' + chosen.name + ': ' + ch.why + '.' : (chosen.desc || '');
    var next = upcomingRaces()[0];
    return h('div', { class: 'panel ta-form' },
      h('div', { class: 'panel-h' }, 'Plan settings'),
      h('div', { class: 'muted small' }, 'Tell the assistant what you have time for. It builds from the session library and your history.'),
      h('div', { class: 'ta-row' }, TP.field('Plan length', scope), c.scope === 'block' ? TP.field('Weeks', weeks) : null,
        h('div', { class: 'field ta-by' }, h('span', { class: 'field-l' }, 'Plan by'), by)),
      h('div', { class: 'ta-sub' }, 'Disciplines'), disc,
      h('div', { class: 'ta-note' }, 'Sessions a week can be a number or a range, such as 2 or 2-4. Ranges give the assistant room: more in building weeks, fewer in easier weeks and the taper. Weekly volume starts from your recent weeks (last 6 weeks of activities) and builds by about 5–8% a week.'),
      h('div', { class: 'ta-sub' }, 'Goals for this plan'), goalPicker(c, H, ALL),
      h('div', { style: 'margin-top:10px' }, TP.field('Training style', mdl), h('div', { class: 'ta-note' }, note)),
      h('div', { class: 'ta-exp' }, h('b', null, 'Level: ' + (H.has ? H.levelName : 'Experienced')),
        h('span', null, H.has ? 'Set by the assistant from your last 26 weeks (' + H.activeWeeks + ' weeks training, ' + H.avgH.toFixed(1) + ' h a week on average' + (fin(H.completion) ? ', ' + Math.round(H.completion) + '% of planned sessions completed' : '') + '). It changes the sessions offered: advanced sessions such as double-threshold days need more.'
          : 'A default until your activities are synced. The assistant then sets it from your history.')),
      h('div', { class: 'ta-actions' },
        h('button', { class: 'btn btn-primary', onclick: function () { setCfg({ seed: (c.seed || 0) + 1 }); TP.toast('New plan suggested.'); setTimeout(function () { var b = document.getElementById('ta-block'); if (b) b.scrollIntoView({ behavior: 'smooth' }); }, 50); } }, 'Suggest a plan'),
        next ? h('button', { class: 'btn', title: next.label, onclick: function () {
          var w = Math.max(2, Math.min(30, Math.floor(TP.daysBetween(nextMonday(), TP.weekStart(next.date)) / 7) + 1));
          setCfg({ scope: 'block', weeks: w }); TP.toast('Planned ' + w + ' weeks to your next race: ' + next.label + '.');
        } }, 'Use my next race') : null));
  }

  // --- Goals ---
  // Goals in priority order. Drag a goal's box to move it: with a mouse it starts once you move a few pixels,
  // with a finger after a short hold (so the page still scrolls). With the keyboard, focus a goal and use the arrows.
  var focusGoal = null;
  function gid(g, i) { return g.id || 'g' + i; }
  function activeGoals(GL, c) { var off = c.goalsOff || []; return GL.filter(function (g, i) { return off.indexOf(gid(g, i)) < 0; }); }
  function moveGoal(from, to) {
    var l = goals(); if (to < 0 || to >= l.length || from === to) return;
    l.forEach(function (g, i) { if (!g.id) g.id = 'g' + i; });
    l.splice(to, 0, l.splice(from, 1)[0]); focusGoal = to; setGoals(l);
    TP.toast(describe(history(), l[to]).name + ' is now priority ' + (to + 1) + '.');
  }
  function sortable(row, list) {
    var st = null;
    function begin() {
      st.on = true; row.classList.add('dragging'); list.classList.add('sorting');
      try { row.setPointerCapture(st.id); } catch (e) {}
    }
    function mv(ev) {
      if (!st) return;
      if (!st.on) {
        if (Math.abs(ev.clientY - st.y) + Math.abs(ev.clientX - st.x) < 5) return;
        if (st.touch) { end(); return; }   // a finger moving before the hold ends is a scroll
        begin();
      }
      ev.preventDefault();
      var y = ev.clientY, prev = row.previousElementSibling, next = row.nextElementSibling;
      if (prev && y < prev.getBoundingClientRect().top + prev.offsetHeight / 2) list.insertBefore(row, prev);
      else if (next && y > next.getBoundingClientRect().top + next.offsetHeight / 2) list.insertBefore(next, row);
      [].forEach.call(list.children, function (r, k) { var p = r.querySelector('.ta-goal-p'); if (p) p.textContent = k + 1; });
    }
    function end() {
      if (!st) return;
      clearTimeout(st.timer);
      var was = st.on, from = st.from; st = null;
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end);
      row.classList.remove('dragging', 'holding'); list.classList.remove('sorting');
      if (!was) return;
      row.dataset.dragged = '1'; setTimeout(function () { delete row.dataset.dragged; }, 0);
      var to = [].indexOf.call(list.children, row);
      if (to !== from) moveGoal(from, to);
    }
    row.addEventListener('pointerdown', function (e) {
      if (e.button > 0 || e.target.closest('.ta-x') || list.children.length < 2) return;
      st = { id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', on: false, from: [].indexOf.call(list.children, row) };
      if (st.touch) st.timer = setTimeout(function () { if (st) { row.classList.add('holding'); begin(); } }, 280);
      else e.preventDefault();   // no text selection while dragging
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
    });
    // Once a held finger is dragging, stop the page scrolling under it.
    row.addEventListener('touchmove', function (e) { if (st && st.on) e.preventDefault(); }, { passive: false });
    row.addEventListener('contextmenu', function (e) { if (st) e.preventDefault(); });
  }
  function goalsPanel(H, GL, c) {
    var list = h('div', { class: 'ta-goal-list' }), off = c.goalsOff || [];
    GL.forEach(function (g, i) {
      var d = describe(H, g), out = off.indexOf(gid(g, i)) >= 0;
      var row = h('div', { class: 'ta-goal-row' + (GL.length > 1 ? ' movable' : '') + (out ? ' out' : ''), tabindex: GL.length > 1 ? '0' : null,
        title: GL.length > 1 ? 'Drag to change priority' : null,
        'aria-label': 'Priority ' + (i + 1) + ' of ' + GL.length + ': ' + d.name + (out ? ', not in this plan' : '') + (GL.length > 1 ? '. Use the up and down arrow keys to change the priority.' : '') },
        h('div', { class: 'ta-goal-p' }, String(i + 1)),
        h('div', null, h('div', { class: 'ta-goal-n' }, d.name), h('div', { class: 'ta-goal-v' }, 'Now ' + d.now + ' → ', h('b', null, d.target), ' · ' + d.by),
          out ? h('div', { class: 'ta-goal-off' }, 'Not in this plan') : null),
        h('button', { class: 'ta-x', title: 'Remove goal', 'aria-label': 'Remove goal', onclick: function () { var l = goals(); l.splice(i, 1); setGoals(l); TP.toast('Goal removed.'); } }, '×'));
      if (GL.length > 1) {
        sortable(row, list);
        row.addEventListener('keydown', function (e) {
          if (e.target !== row) return;
          if (e.key === 'ArrowUp') { e.preventDefault(); moveGoal(i, i - 1); } else if (e.key === 'ArrowDown') { e.preventDefault(); moveGoal(i, i + 1); }
        });
      }
      if (focusGoal === i) setTimeout(function () { row.focus(); }, 0);
      list.appendChild(row);
    });
    focusGoal = null;
    return h('div', { class: 'panel', id: 'ta-goals' },
      h('div', { class: 'panel-top' }, h('div', { class: 'panel-h' }, 'Goals'), h('button', { class: 'btn btn-sm', onclick: function () { addGoal(H); } }, TP.icon('plus'), 'Add goal')),
      h('div', { class: 'muted small', style: 'margin-bottom:6px' }, GL.length > 1 ? 'In priority order: the top goal counts most. Drag a goal to change the order. Where you are now is worked out from your activities.'
        : 'The plan is weighted towards these. Where you are now is worked out from your activities.'),
      GL.length ? list : h('div', { class: 'muted small' }, 'No goals yet. Add one so the plan has something to aim at.'));
  }
  // Training intensity: one card per level, each with what that plan is modelled to give.
  var intCache = null;
  function intensityPanel(c, H, GA) {
    var anyOn = SPORTS.some(function (d) { return c.disc[d].on && range(c.disc[d].n) && range(c.disc[d].n)[1] > 0; });
    var key = JSON.stringify([c, GA, H.key]);
    if (anyOn && c.scope !== 'session' && (!intCache || intCache.key !== key)) {
      intCache = { key: key, f: INTENSITY.map(function (x) { return forecast(build(Object.assign({}, c, { intensity: x.id }), H, GA), c, H, GA); }) };
    }
    var sel = intensityOf(c).id, sign = function (v) { return (v >= 0 ? '+' : '') + Math.round(v); };
    var cards = INTENSITY.map(function (x, i) {
      var F = c.scope !== 'session' && anyOn ? intCache.f[i] : null, on = x.id === sel, rows = [];
      if (F) {
        rows.push(['Fitness at the end', Math.round(F.start) + ' → ' + Math.round(F.end[0]) + (F.peak > F.end[0] + 1 && F.peak > F.start + 1 ? ' (peak ' + Math.round(F.peak) + ')' : '')]);
        rows.push(['Form at the end', sign(F.form)]);
        if (F.vo2) rows.push(['VO2 max', Math.round(H.vo2) + ' → ' + Math.round(F.vo2[0]) + (Math.round(F.vo2[1]) !== Math.round(F.vo2[0]) ? '–' + Math.round(F.vo2[1]) : '')]);
        if (F.race) rows.push([F.race.name, tfmt(F.race.fast) + '–' + tfmt(F.race.slow)]);
        else if (H.thr && c.disc.Run.on) rows.push(['Run threshold', pace(H.thr / (1 + F.hi2 / 100)) + '–' + pace(H.thr / (1 + F.lo2 / 100)) + ' /km']);
        else if (H.ftp && c.disc.Bike.on) rows.push(['FTP', Math.round(H.ftp * (1 + F.lo2 / 100)) + '–' + Math.round(H.ftp * (1 + F.hi2 / 100)) + ' W']);
        rows.push(['Each week', fmtMin(F.hours * 60) + ', ' + F.hardWeek.toFixed(1).replace(/\.0$/, '') + ' hard']);
      }
      var warn = F && F.ramp > 8 ? 'Fitness rises fast (' + F.ramp.toFixed(1) + ' a week): watch sleep and soreness.' : null;
      return h('button', { type: 'button', class: 'ta-int' + (on ? ' on' : ''), role: 'radio', 'aria-checked': String(on), onclick: function () { if (!on) { setCfg({ intensity: x.id }); TP.toast('Training intensity: ' + x.name + '.'); } } },
        h('div', { class: 'ta-int-h' }, h('span', { class: 'ta-int-bars', 'aria-hidden': 'true' }, [0, 1, 2, 3].map(function (b) { return h('i', { class: b <= i ? 'f' : null }); })), h('b', null, x.name), on ? h('span', { class: 'ta-int-tick' }, '✓') : null),
        h('div', { class: 'ta-int-a' }, x.about),
        rows.length ? h('dl', { class: 'ta-int-o' }, rows.map(function (r) { return [h('dt', null, r[0]), h('dd', null, r[1])]; })) : null,
        warn ? h('div', { class: 'ta-int-w' }, warn) : null);
    });
    return h('div', { class: 'panel', id: 'ta-intensity' },
      h('div', { class: 'panel-h' }, 'Training intensity'),
      h('div', { class: 'muted small', style: 'margin-bottom:8px' }, c.scope === 'session' ? 'How hard the plan pushes. Pick a block or a week to compare predicted outcomes.'
        : 'How hard the plan pushes. Each option shows what the ' + (c.scope === 'block' ? +c.weeks + '-week block' : 'week') + ' is modelled to give; ranges are typical, not guaranteed.'),
      h('div', { class: 'ta-ints', role: 'radiogroup', 'aria-label': 'Training intensity' }, cards));
  }
  // Plan settings: which saved goals this plan works towards (all of them unless unticked).
  function goalPicker(c, H, GL) {
    var off = c.goalsOff || [];
    var add = h('button', { type: 'button', class: 'btn btn-sm ta-pick-add', onclick: function () { addGoal(H); } }, TP.icon('plus'), 'Add goal');
    if (!GL.length) return h('div', null, h('div', { class: 'ta-note', style: 'margin-top:0' }, 'No goals yet. Add one and the plan works towards it.'), add);
    return h('div', null, h('div', { class: 'ta-goal-pick' }, GL.map(function (g, i) {
      var id = gid(g, i), cb = TP.input('checkbox', '', { checked: off.indexOf(id) < 0 });
      cb.addEventListener('change', function () {
        var l = goals(); l.forEach(function (x, k) { if (!x.id) x.id = 'g' + k; });
        var o = (cfg().goalsOff || []).filter(function (x) { return x !== id; });
        if (!cb.checked) o.push(id);
        if (!GL[i].id) { var d = Object.assign({}, doc()); d.goals = l; d.settings = Object.assign({}, cfg(), { goalsOff: o }); TP.mine.set('assistant', d); }
        else setCfg({ goalsOff: o });
      });
      return h('label', { class: 'check ta-pick' }, cb, h('span', { class: 'ta-goal-p' }, String(i + 1)), h('span', null, describe(H, g).name));
    })), add, h('div', { class: 'ta-note' }, 'Untick a goal to leave it out of this plan. It stays saved under Goals, and the numbers are its priority there. New goals are included.'));
  }
  function addGoal(H) {
    var kind = TP.selectEl(KINDS.map(function (k) { return { value: k.id, label: k.name }; }), 'race');
    var kindHint = h('div', { class: 'hint' }), box = h('div'), byHint = h('div', { class: 'hint' });
    var by = TP.input('date', '', { min: TP.addDays(TP.today(), 1) }), get = null, autoDate = false;
    by.addEventListener('input', function () { autoDate = false; });
    function K() { return KINDS.filter(function (k) { return k.id === kind.value; })[0]; }
    function nowBox() { return h('div', { class: 'field' }, h('span', { class: 'field-l' }, 'Where you are now'), h('div', { class: 'ta-now' })); }
    function showNow(nb, txt) { nb.hidden = !txt; if (txt) { var n = TP.clear(nb.querySelector('.ta-now')); n.appendChild(h('b', null, txt)); n.appendChild(h('span', { class: 'muted' }, ' · worked out from your activities')); } }
    function dateHint(d) {
      if (d) { by.value = d; autoDate = true; byHint.textContent = 'Race day, from your calendar. Change it if this is a different race.'; }
      else { if (autoDate) by.value = ''; autoDate = false; byHint.textContent = 'Optional. Pick an exact day, or leave it blank and the assistant suggests a realistic date.'; }
    }
    function field(label, input, hint) { return h('label', { class: 'field' }, h('span', { class: 'field-l' }, label), input, hint || null); }
    function unitInput(input, unit) { return h('div', { class: 'ta-unit' }, input, unit); }
    function discSelect(withAny) { return TP.selectEl((withAny ? [{ value: '', label: 'Any discipline' }] : []).concat(['Run', 'Bike', 'Swim', 'Hyrox'].map(function (d) { return { value: d, label: LABEL[d] }; }))); }
    function draw() {
      var k = K(); TP.clear(box); kindHint.textContent = k.hint; dateHint(null);
      if (k.id === 'race') {
        var cal = upcomingRaces(), dl = h('datalist', { id: 'ta-race-dists' }, cal.map(function (r) { return h('option', { value: r.label }); }).concat(RACES.map(function (r) { return h('option', { value: r.name }); })));
        var dist = TP.input('text', '', { list: 'ta-race-dists', placeholder: 'e.g. Half marathon, 70.3, 50 km or 10 miles', autocomplete: 'off' });
        var seen = h('div', { class: 'hint' }), time = TP.input('text', '', { placeholder: 'h:mm:ss' }), nb = nowBox();
        var elev = TP.input('number', '', { min: 0, step: 10, placeholder: 'e.g. 450' }), elevHint = h('div', { class: 'hint' }), elevTouched = false;
        elev.addEventListener('input', function () { elevTouched = true; });
        var upd = function () {
          var r = parseRace(dist.value); dist.classList.remove('bad');
          if (r && r.elev && !elevTouched) elev.value = r.elev || '';
          seen.textContent = !dist.value.trim() ? 'Type the race distance, pick one from the list, or choose a race from your calendar.' : r ? 'Understood as: ' + r.label : 'Not recognised yet. Try a name such as Marathon, or a distance such as 50 km.';
          var e = parseFloat(elev.value) || 0, p = r ? raceNow(H, Object.assign({}, r, { elev: e })) : null;
          showNow(nb, r ? (p ? tfmt(p) + ' predicted' + (e && !r.hyrox ? ' (with ' + e + ' m of climbing)' : '') : 'Not enough ' + (r.hyrox ? 'Hyrox' : r.tri ? 'swim, bike and run' : r.bike ? 'cycling' : r.swim ? 'swimming' : 'running') + ' data to predict yet') : null);
          time.placeholder = p ? 'e.g. ' + tfmt(p * 0.96) : 'h:mm:ss';
          elevHint.textContent = r && r.hyrox ? 'Hyrox is indoors and flat, so this is ignored.' : 'Total ascent over the course. The plan adds hill sessions and the prediction allows for it.';
          dateHint(r && r.date);
        };
        dist.addEventListener('input', upd); elev.addEventListener('input', upd);
        [field('Race distance', h('div', null, dist, dl), seen), field('Elevation gain (optional)', unitInput(elev, h('span', null, 'm')), elevHint), nb,
          field('Target time (optional)', time, h('div', { class: 'hint' }, 'Leave blank to race as fast as the plan allows.'))].forEach(function (x) { box.appendChild(x); });
        upd();
        get = function () {
          var r = parseRace(dist.value); if (!r) { dist.classList.add('bad'); return null; }
          if (time.value.trim() && !TP.TA.parseHms(time.value)) { time.classList.add('bad'); return null; }
          return { kind: 'race', dist: dist.value.trim(), elev: parseFloat(elev.value) || 0, target: time.value.trim() };
        };
      } else if (k.id === 'faster' || k.id === 'longer') {
        var faster = k.id === 'faster', disc = discSelect(faster), d = TP.input('number', '', { min: 0, step: 0.1 }), unit = h('span', null, 'km');
        var t = TP.input('text', '', { placeholder: 'h:mm:ss' }), nb2 = nowBox();
        var upd2 = function () {
          var sw = disc.value === 'Swim'; unit.textContent = sw ? 'm' : 'km';
          d.placeholder = sw ? (faster ? 'e.g. 400' : 'e.g. 3800') : disc.value === 'Bike' ? (faster ? 'e.g. 40' : 'e.g. 160') : (faster ? 'e.g. 10' : 'e.g. 30');
          var kmv = parseFloat(d.value) / (sw ? 1000 : 1);
          if (faster) {
            var now = disc.value ? discTime(H, disc.value, kmv) : null;
            showNow(nb2, now ? tfmt(now) + ' for ' + d.value + (sw ? ' m' : ' km') : disc.value ? discLevel(H, disc.value) || 'Not enough ' + LABEL[disc.value].toLowerCase() + ' data yet' : null);
            t.placeholder = now ? 'e.g. ' + tfmt(now * 0.96) : 'h:mm:ss';
          } else showNow(nb2, disc.value ? 'Longest recent: ' + longest(H, disc.value) : null);
        };
        disc.addEventListener('change', upd2); d.addEventListener('input', upd2);
        box.appendChild(field(faster ? 'Discipline (optional)' : 'Discipline', disc));
        box.appendChild(field(faster ? 'Distance (optional)' : 'Distance to reach', unitInput(d, unit)));
        box.appendChild(nb2);
        if (faster) box.appendChild(field('Target time (optional)', t, h('div', { class: 'hint' }, 'Leave blank to get as fast as the plan allows.')));
        upd2();
        get = function () {
          if (!faster && !(d.value > 0)) { d.classList.add('bad'); return null; }
          return { kind: k.id, disc: disc.value || null, dist: parseFloat(d.value) > 0 ? parseFloat(d.value) : null, target: faster ? t.value.trim() : '' };
        };
      } else {
        var sp = specifics(H, k.id), spec = TP.selectEl([{ value: '', label: 'Any: let the assistant decide' }].concat(sp.map(function (x, i) { return { value: String(i), label: x.name }; })));
        var target = TP.input('text', ''), nb3 = nowBox(), tw = field('Target (optional)', target, h('div', { class: 'hint' }, 'Leave blank to simply improve it as far as the plan allows.'));
        var upd3 = function () { var x = sp[+spec.value], has = spec.value !== ''; tw.hidden = !has; showNow(nb3, has ? x.now || 'Not enough data yet' : null); if (has) target.placeholder = x.ph; };
        spec.addEventListener('change', upd3);
        [field('More specific (optional)', spec), nb3, tw].forEach(function (x) { box.appendChild(x); });
        upd3();
        get = function () { return { kind: k.id, spec: spec.value === '' ? null : +spec.value, target: spec.value === '' ? '' : target.value.trim() }; };
      }
    }
    kind.addEventListener('change', draw);
    draw();
    var m = TP.modal({ size: 's', cls: 'ta-goal-md', title: h('div', { class: 'md-t' }, 'Add a goal'),
      body: [field('What are you working towards?', kind, kindHint), box, field('By (optional)', by, byHint)],
      footer: [h('button', { class: 'btn', onclick: function () { m.close(); } }, 'Cancel'), h('span', { class: 'grow' }),
        h('button', { class: 'btn btn-primary', onclick: function () {
          var g = get(); if (!g) { TP.toast('Fill in the highlighted box.', 'warn'); return; }
          g.by = by.value || ''; g.id = TP.uid();
          var l = goals(); l.push(g); m.close(); setGoals(l); TP.toast('Goal added. ' + K().hint);
        } }, 'Add goal')] });
  }

  // --- The suggested block ---
  function volLine(items, by) {
    var mins = fmtMin(items.reduce(function (a, x) { return a + x.min; }, 0));
    if (by === 'time') return mins;
    var o = {}; items.forEach(function (x) { var sp = x.s.sport === 'Triathlon' ? 'Bike' : x.s.sport; if (sp !== 'Strength') o[sp] = (o[sp] || 0) + itemKm(x); });
    return Object.keys(o).map(function (k) { return k + ' ' + km(o[k], k); }).join(' · ') || mins;
  }
  // When planning by distance, the session's timed steps ("15 min easy · 20 min at threshold") are written as
  // distances at the pace that step is run at: from your threshold pace (run), usual ride speed (bike) or CSS (swim),
  // with typical values when there's no data yet. Rests, recoveries, short reps, hill reps and time trials stay as time.
  function stepIntensity(t, sport) {
    t = t.toLowerCase();
    var ftp = /(\d+)(?:–\d+)?% (?:of )?ftp/.exec(t), f = ftp ? +ftp[1] : null;
    if (sport === 'Bike') {
      if (f) return f >= 105 ? 1.22 : f >= 88 ? 1.15 : f >= 76 ? 1.08 : 1.0;
      return /z1|easy|recovery/.test(t) ? 0.88 : /z3|threshold|race/.test(t) ? 1.1 : 1.0;
    }
    if (sport === 'Swim') return /easy|warm/.test(t) ? 1.12 : /steady/.test(t) ? 1.06 : 1.0;   // seconds per 100 m multiplier
    // Run: multiplier on threshold pace (s/km)
    return /very easy|recovery/.test(t) ? 1.35 : /^\s*steady|chatty pace\b.*fuel/.test(t) ? 1.2 : /easy|z1|chatty/.test(t) ? 1.25 : /steady|low z2/.test(t) ? 1.2
      : /half-marathon/.test(t) ? 1.03 : /marathon/.test(t) ? 1.07 : /\br pace|mile pace/.test(t) ? 0.88
      : /\bi pace|5k|vo2/.test(t) ? 0.93 : /10k/.test(t) ? 0.97 : 1.0;
  }
  function stepsByDistance(x, H) {
    var sp = x.s.sport, str = x.s.structure;
    if (['Run', 'Bike', 'Swim'].indexOf(sp) < 0) return str;
    var thr = H.thr || 300, kmh = H.rideKmh || 27, css = H.css || 125;
    var re = /(\d+(?:\.\d+)?)(?:–(\d+(?:\.\d+)?))?\s*(min|h)\b/g, m, segs = [], all = 0;
    while ((m = re.exec(str))) {
      var after = str.slice(m.index + m[0].length).split(/[·,]/)[0], before = str.slice(Math.max(0, m.index - 8), m.index);
      if (/(every|last|of|over|under)\s*$/i.test(before)) continue;
      all++;
      var mult = m[3] === 'h' ? 60 : 1, a = +m[1] * mult, b = m[2] ? +m[2] * mult : a;
      if (b < 6 || /^\s*(as|rest|jog|recovery|between|walk)|rest|jog|float|between|recovery|time trial|all-out|uphill|continuous at race/i.test(after) || /×\s*$/.test(before) && b < 10) continue;
      segs.push({ i: m.index, len: m[0].length, a: a, b: b, k: stepIntensity(after, sp) });
    }
    if (!segs.length) return str;
    function dist(min, k) { return sp === 'Run' ? min * 60 / (thr * k) : sp === 'Bike' ? min / 60 * kmh * k : min * 60 / (css * k) * 100; }
    function fmt(v) {
      if (sp === 'Swim') return Math.max(50, Math.round(v / 50) * 50);
      if (sp === 'Bike') return Math.max(1, Math.round(v));
      return Math.max(1, Math.round(v));   // run distances are whole km
    }
    // A session that is one continuous run or ride ("40–70 min easy") is just the planned distance.
    var whole = all === 1 && segs.length === 1 && segs[0].i < 12;
    var out = str, plannedKm = itemKm(x);
    for (var j = segs.length - 1; j >= 0; j--) {
      var g = segs[j], txt;
      if (whole && plannedKm > 0) txt = sp === 'Swim' ? Math.round(plannedKm * 1000 / 50) * 50 + ' m' : Math.round(plannedKm) + ' km';
      else {
        var lo = fmt(dist(g.a, g.k)), hi = fmt(dist(g.b, g.k)), unit = sp === 'Swim' ? ' m' : ' km';
        txt = (sp === 'Run' ? '' : '≈') + (lo === hi ? lo : lo + '–' + hi) + unit;
      }
      out = out.slice(0, g.i) + txt + out.slice(g.i + g.len);
    }
    return out;
  }
  function stepsText(x, by, H) { return by === 'distance' ? stepsByDistance(x, H || history()) : x.s.structure; }
  function sessMeta(x, by) { return by === 'distance' && x.s.sport !== 'Strength' ? (x.s.sport === 'Run' ? '' : '≈') + km(itemKm(x), x.s.sport) : fmtMin(x.min); }
  function phaseOf(id) { return LIB.blockPhases.filter(function (b) { return b.id === id; })[0]; }
  function blockPanel(c, H, GL) {
    var n = plan.weeks.length, all = []; plan.weeks.forEach(function (w) { all = all.concat(w.items); });
    var g0 = GL[0], d0 = g0 ? describe(H, g0) : null;
    var towards = !g0 ? null : g0.kind === 'longer' ? LABEL[g0.disc] + ' ' + d0.target : d0.name.replace(/^Race: /, '');
    var title, sub;
    if (c.scope === 'session') {
      var r = readiness(H);
      title = 'Suggested session for tomorrow (' + TP.fmt(plan.start, '%a %e %b') + ')'; sub = r.text;
    } else {
      title = n > 1 ? 'Suggested ' + n + '-week block' : 'Suggested week';
      sub = (towards ? 'Towards ' + towards + ' · ' : '') + plan.model.name + ' · ' + volLine(all, c.by) + ' in total, starting ' + TP.fmt(plan.start, '%a %e %b') + '.' + (n > 1 ? ' Click a week to see it.' : '');
    }
    var panel = h('div', { class: 'panel', id: 'ta-block' },
      h('div', { class: 'panel-top' }, h('div', null, h('div', { class: 'panel-h' }, title), h('div', { class: 'muted small' }, sub)),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-sm', onclick: function () { setCfg({ seed: (c.seed || 0) + 1 }); TP.toast('Sessions shuffled.'); } }, 'Shuffle sessions'),
          h('button', { class: 'btn btn-sm btn-primary', onclick: function () { toCalendar(c); } }, ui.added ? 'Added ✓' : 'Add to calendar'))));
    if (c.scope !== 'block' || n < 2) return panel;
    var runs = [];
    plan.weeks.forEach(function (w) { var l = runs[runs.length - 1]; if (l && l.p === w.phase) l.n++; else runs.push({ p: w.phase, n: 1 }); });
    panel.appendChild(h('div', { class: 'ta-phases' }, runs.map(function (r) { var b = phaseOf(r.p); return h('div', { class: 'ta-phase', style: 'flex:' + r.n + ';background:' + PHASE_COL[r.p], title: b.aim }, b.name); })));
    var max = Math.max.apply(null, plan.weeks.map(function (w) { return w.min; })) || 1;
    panel.appendChild(h('div', { class: 'ta-weeks', style: 'grid-template-columns:repeat(' + n + ', minmax(0, 1fr))' }, plan.weeks.map(function (w, i) {
      var bt = {}; w.items.forEach(function (x) { var t = HARD[x.s.type] ? 'Hard' : x.long ? 'Long' : x.s.sport === 'Strength' ? 'Strength' : 'Easy'; bt[t] = (bt[t] || 0) + x.min; });
      var runKm = w.items.filter(function (x) { return x.s.sport === 'Run'; }).reduce(function (a, x) { return a + itemKm(x); }, 0);
      return h('button', { type: 'button', class: 'ta-wk' + (i === ui.week ? ' on' : ''), title: 'Week ' + (i + 1) + ': ' + volLine(w.items, c.by), onclick: function () { ui.week = i; ui.sel = null; ui.moving = false; redraw(); } },
        h('div', { class: 'ta-wk-t' }, c.by === 'time' || !runKm ? (w.min / 60).toFixed(1) + 'h' : Math.round(runKm) + ' km'),
        h('div', { class: 'ta-wk-bar' }, ['Easy', 'Long', 'Hard', 'Strength'].map(function (t) { return bt[t] ? h('i', { style: 'height:' + (bt[t] / max * 96) + 'px;background:' + { Easy: '#9fd9bf', Long: '#2b4dff', Hard: '#ff3b30', Strength: '#585858' }[t] }) : null; })),
        h('div', { class: 'ta-wk-l' }, 'W' + (i + 1) + (w.recovery ? ' ↓' : '')));
    })));
    panel.appendChild(h('div', { class: 'ta-legend' }, [['Easy', '#9fd9bf'], ['Long', '#2b4dff'], ['Hard (threshold, VO2, race pace)', '#ff3b30'], ['Strength', '#585858']].map(function (x) { return h('span', null, h('i', { style: 'background:' + x[1] }), x[0]); }),
      h('span', { class: 'muted' }, '↓ easier week (3:1 loading)' + (c.by === 'distance' ? ' · labels show running km' : ''))));
    return panel;
  }
  // Tomorrow: a quality session if HRV is in range and the last hard session was over a day ago.
  function readiness(H) {
    var bits = [], ok = true, tomorrow = TP.addDays(TP.today(), 1);
    if (H.hrv && H.hrv.date >= TP.addDays(TP.today(), -2)) {
      if (H.hrv.last < H.hrv.lo) { ok = false; bits.push('your HRV (' + Math.round(H.hrv.last) + ' ms) is below your normal range'); } else bits.push('your HRV is in your normal range');
    }
    if (H.lastHard) {
      var d = TP.daysBetween(H.lastHard, tomorrow);
      if (d <= 1) { ok = false; bits.push('you trained hard today'); } else bits.push('your last hard session was ' + d + ' days before tomorrow');
    }
    if (!bits.length) return { ok: true, text: 'Sync your activities and wellness data and the suggestion will take your recovery into account. This is the session that moves your goals most.' };
    var t = bits.join(' and ');
    return { ok: ok, text: t.charAt(0).toUpperCase() + t.slice(1) + (ok ? ', so tomorrow can be a quality session. This is the one that moves your goals most.' : ', so tomorrow should be easy.') };
  }
  function weekPanel(c, H, GL) {
    var w = plan.weeks[Math.min(ui.week, plan.weeks.length - 1)], phase = phaseOf(w.phase), single = c.scope === 'session';
    var panel = h('div', { class: 'panel' });
    if (single) {
      var r = readiness(H), best = r.ok ? (w.items.filter(function (x) { return x.hard; })[0] || w.items[0]) : (w.items.filter(function (x) { return !x.hard && x.s.sport !== 'Strength'; })[0] || w.items[0]);
      if (!best) return panel;
      best.day = (TP.parse(plan.start).getDay() + 6) % 7; ui.sel = best;
      panel.appendChild(h('div', { class: 'panel-h' }, best.s.name));
      panel.appendChild(h('div', { class: 'muted small' }, best.s.sport + ' · ' + best.s.type + ' · ' + sessMeta(best, c.by)));
      panel.appendChild(detail(best, phase, w, c, GL, true));
      return panel;
    }
    var nHard = w.items.filter(function (x) { return HARD[x.s.type]; }).length, wStart = TP.addDays(plan.start, 7 * ui.week);
    panel.appendChild(h('div', { class: 'panel-top' },
      h('div', null, h('div', { class: 'panel-h' }, (plan.weeks.length > 1 ? 'Week ' + (ui.week + 1) + ' · ' : 'Next week · ') + phase.name + (w.recovery ? ' · easier week' : '') + ' · ' + TP.fmt(wStart, '%e %b')),
        h('div', { class: 'muted small' }, phase.aim + '. ' + w.items.length + ' sessions, ' + volLine(w.items, c.by) + ', ' + nHard + ' hard. Click a session to see it, swap it, move it or remove it.')),
      plan.weeks.length > 1 ? h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-sm', disabled: ui.week === 0, onclick: function () { ui.week--; ui.sel = null; ui.moving = false; redraw(); } }, '‹ Week'),
        h('button', { class: 'btn btn-sm', disabled: ui.week >= plan.weeks.length - 1, onclick: function () { ui.week++; ui.sel = null; ui.moving = false; redraw(); } }, 'Week ›')) : null));
    panel.appendChild(h('div', { class: 'ta-days' }, DAYS.map(function (name, i) {
      var items = w.items.filter(function (x) { return x.day === i; });
      var isRace = w.race === TP.addDays(wStart, i);
      return h('div', { class: 'ta-day' }, h('div', { class: 'ta-day-h' }, name + ' ' + TP.fmt(TP.addDays(wStart, i), '%e')), isRace ? h('div', { class: 'ta-race' }, 'Race day') : null, items.length ? items.map(function (x) {
        return h('button', { type: 'button', class: 'ta-sess' + (ui.sel === x ? ' on' : ''), style: '--c:' + COL[x.s.sport], onclick: function () { ui.sel = x; ui.moving = false; redraw(); } },
          h('div', { class: 'ta-sess-s' }, x.s.sport.toUpperCase()), h('div', { class: 'ta-sess-n' }, x.s.name),
          h('div', { class: 'ta-sess-m' }, h('span', null, sessMeta(x, c.by)), h('span', { class: 'ta-tag', style: 'background:' + TYPE_COL[x.s.type] }, x.s.type)));
      }) : isRace ? null : h('div', { class: 'ta-rest' }, 'Rest'));
    })));
    var sel = w.items.indexOf(ui.sel) >= 0 ? ui.sel : w.items.filter(function (x) { return HARD[x.s.type]; })[0] || w.items[0];
    panel.appendChild(sel ? detail(sel, phase, w, c, GL, false) : h('div', { class: 'empty', style: 'margin-top:12px' }, h('h3', null, 'No sessions this week'), h('p', null, 'Every session was removed. Press Shuffle sessions to start again.')));
    return panel;
  }
  function detail(sel, phase, w, c, GL, single) {
    var s = sel.s, H = history(), why = [phase.name + ' phase: leans on ' + phase.leans.join(', ').toLowerCase() + ' sessions.'];
    GL.forEach(function (g, i) {
      var d = describe(H, g), lbl = GL.length > 1 ? 'Goal ' + (i + 1) + ': ' : 'Goal: ';
      if (g.kind === 'race' && (HARD[s.type] || sel.long) && s.type !== 'Strength') why.push(lbl + d.name.replace(/^Race: /, '') + (g.target ? ' in ' + g.target : '') + '.');
      else if (g.kind === 'faster' && (!g.disc || g.disc === s.sport) && HARD[s.type]) why.push(lbl + d.name + ' needs ' + s.type.toLowerCase() + ' work.');
      else if (g.kind === 'longer' && g.disc === s.sport && sel.long) why.push(lbl + 'build towards ' + d.target + '. Longest recent: ' + longest(H, g.disc) + '.');
    });
    if (/hill/i.test(s.name + s.structure) && GL.some(function (g) { return g.elev > 200; })) why.push('Your race has a lot of climbing, so hill work is included.');
    if (HARD[s.type] && !single) why.push('Placed with an easier day either side, so you come to it fresh.');
    if (c.model === 'hrv' && HARD[s.type]) why.push('HRV-guided: if your morning HRV is below your normal range, make this an easy session.');
    if (!single) why.push('Fits ' + sessMeta(sel, c.by) + ' of your ' + volLine(w.items, c.by) + ' week.');
    var actions = h('div', { class: 'ta-actions' },
      h('button', { class: 'btn btn-sm', onclick: function () { swap(sel, w); } }, 'Swap for another'),
      single ? null : h('button', { class: 'btn btn-sm' + (ui.moving ? ' btn-soft' : ''), onclick: function () { ui.moving = !ui.moving; ui.sel = sel; redraw(); } }, 'Move day'),
      single ? null : h('button', { class: 'btn btn-sm btn-outline-danger', onclick: function () { w.items.splice(w.items.indexOf(sel), 1); total(w); ui.sel = null; ui.moving = false; ui.added = false; TP.toast(s.name + ' removed from week ' + (ui.week + 1) + '.'); redraw(); } }, 'Remove'));
    var mover = ui.moving && !single ? h('div', { class: 'ta-move' }, 'Move to: ', DAYS.map(function (dn, i) {
      return h('button', { type: 'button', class: 'chip' + (sel.day === i ? ' on' : ''), onclick: function () { sel.day = i; ui.moving = false; ui.added = false; w.items.sort(function (a, b) { return a.day - b.day; }); TP.toast(s.name + ' moved to ' + dn + '.'); redraw(); } }, dn);
    })) : null;
    return h('div', { class: 'ta-detail', style: '--c:' + COL[s.sport] },
      h('div', null, h('div', { class: 'rp-type', style: 'color:' + COL[s.sport] }, s.sport.toUpperCase() + ' · ' + s.type.toUpperCase() + ' · ' + DAYS[sel.day]),
        h('h3', null, s.name), h('p', null, h('b', null, 'Planned: '), sessMeta(sel, c.by)), h('p', null, h('b', null, 'Session: '), stepsText(sel, c.by, H)), h('p', null, h('b', null, 'What it does: '), s.purpose), actions, mover),
      h('div', { class: 'ta-why' }, h('b', null, 'Why this session'), h('ul', null, why.map(function (t) { return h('li', null, t); }))));
  }
  function swap(x, w) {
    var level = history().has ? history().level : 2;
    var alt = LIB.sessions.filter(function (s) { return s.sport === x.s.sport && s.type === x.s.type && s.id !== x.s.id && s.level <= level; });
    if (!alt.length) alt = LIB.sessions.filter(function (s) { return s.sport === x.s.sport && !!HARD[s.type] === !!HARD[x.s.type] && s.id !== x.s.id && s.level <= level && s.type !== 'Test'; });
    if (!alt.length) { TP.toast('No other ' + x.s.sport.toLowerCase() + ' session of this kind in the library.'); return; }
    var s = alt[(Math.random() * alt.length) | 0], ratio = x.min / x.s.minutes;
    TP.toast(x.s.name + ' swapped for ' + s.name + '.');
    x.s = s; x.min = s.minutes * ratio; x.load = s.load * ratio; total(w); ui.sel = x; ui.added = false; redraw();
  }

  // --- Add to calendar ---
  var TYPE_MAP = {
    Run: { Recovery: 'Recovery', Endurance: 'Easy', Long: 'Long', Tempo: 'Tempo', Threshold: 'Tempo', VO2max: 'Intervals', Speed: 'Intervals', 'Race-specific': 'Tempo' },
    Bike: { Recovery: 'Recovery', Endurance: 'Endurance', Long: 'Long', Tempo: 'Tempo', Threshold: 'Intervals', VO2max: 'Intervals', Speed: 'Intervals', 'Race-specific': 'Tempo' },
    Swim: { Recovery: 'Recovery', Endurance: 'Endurance', Long: 'Endurance', Threshold: 'Tempo', VO2max: 'Speed', Speed: 'Speed', 'Race-specific': 'Mixed' },
    Hyrox: { 'Race-specific': 'Simulation', Strength: 'Strength endurance', VO2max: 'Erg intervals', Threshold: 'Compromised running' },
    Strength: { Strength: 'Strength', Recovery: 'Mobility' } };
  function toSession(x, date, by) {
    var sp = x.s.sport === 'Triathlon' ? 'Bike' : x.s.sport, disc = sp === 'Bike' ? 'Outdoor Bike' : sp;
    var type = x.s.sport === 'Triathlon' ? 'Brick' : (TYPE_MAP[sp] || {})[x.s.type] || (x.s.type === 'Brick' ? 'Brick' : 'Other');
    var dist = sp === 'Strength' || sp === 'Hyrox' ? 0 : itemKm(x), byDist = by === 'distance' && dist > 0;
    return TP.normaliseSession({ id: '', date: date, discipline: disc, type: type, block_id: TP.trainingBlockOn(date),
      details: x.s.name + ': ' + stepsText(x, by) + '. ' + x.s.purpose + '. (Training Assistant)',
      plan_by: byDist ? 'Distance' : 'Time', duration_min: Math.max(5, Math.round(x.min / 5) * 5),
      total_dist: dist > 0 ? (sp === 'Run' ? Math.round(dist) : TP.round(dist, sp === 'Swim' ? 1 : 0)) : 0 });
  }
  function toCalendar(c) {
    if (ui.added) { TP.toast('Already added. Open the calendar to see it.'); return; }
    var list = [], base = Date.now();
    if (c.scope === 'session') { if (ui.sel) list.push(toSession(ui.sel, plan.start, c.by)); }
    else plan.weeks.forEach(function (w, i) { w.items.forEach(function (x) { list.push(toSession(x, TP.addDays(plan.start, 7 * i + x.day), c.by)); }); });
    if (!list.length) { TP.toast('There are no sessions to add.', 'warn'); return; }
    list.forEach(function (s, i) { s.id = String(base + i); });
    var first = list.reduce(function (a, s) { return s.date < a ? s.date : a; }, list[0].date), last = list.reduce(function (a, s) { return s.date > a ? s.date : a; }, list[0].date);
    var n = list.length, f = function (d) { return TP.fmt(d, '%a %e %b %Y'); };
    var m = TP.modal({ size: 's', title: h('div', { class: 'md-t' }, 'Add to calendar'),
      body: [h('p', null, 'Add ' + n + (n === 1 ? ' session' : ' sessions') + ' to your calendar, ' + (first === last ? 'on ' + f(first) : 'from ' + f(first) + ' to ' + f(last)) + '?'),
        h('p', { class: 'muted small' }, 'They can be edited or deleted there like any other session. Sessions already in those days are kept.')],
      footer: [h('button', { class: 'btn', onclick: function () { m.close(); } }, 'Cancel'), h('span', { class: 'grow' }),
        h('button', { class: 'btn btn-primary', onclick: function () {
          m.close(); TP.state.sessions = TP.state.sessions.concat(list); ui.added = true; TP.save();
          TP.toast(n + (n === 1 ? ' session' : ' sessions') + ' added to the calendar.');
        } }, 'Add')] });
  }

  // ===========================================================================
  // Home page: a suggestion for the coming week of the training block it falls in
  // ===========================================================================
  // The whole block is planned from its first week to race week (so the phase is right for where you are), and
  // the coming week is taken from it. ws: the Monday of the week shown on the home page.
  var homeCache = null;
  AS.homeCard = function (ws) {
    var p = h('div', { class: 'panel ta-home' }, h('div', { class: 'panel-top' }, h('div', { class: 'panel-h' }, 'Training Assistant suggestion'),
      h('button', { class: 'btn btn-sm', onclick: function () { TP.view.rtab = 'Training Assistant'; TP.go('reports'); } }, 'Open Training Assistant')));
    loadLib();
    if (libErr) { p.appendChild(h('p', { class: 'muted small' }, 'Couldn’t load the session library: ' + libErr + '.')); return p; }
    if (!LIB) { p.appendChild(h('p', { class: 'muted small' }, 'Loading the session library…')); return p; }
    if (TP.garmin && !TP.garmin.loaded) { p.appendChild(h('p', { class: 'muted small' }, 'Loading your activities…')); return p; }
    var wk = TP.addDays(ws, 7); if (wk < nextMonday()) wk = nextMonday();
    var entry = TP.schedule().filter(function (e) { return e.kind === 'train' && e.start <= TP.addDays(wk, 6) && e.end >= wk; })
      .sort(function (a, b) { return a.end < b.end ? -1 : 1; })[0];
    if (!entry) {
      p.appendChild(h('p', { class: 'muted small' }, 'No training block in the week of ' + TP.fmt(wk, '%e %b') + '. Add an event to the calendar, or plan a week in the Training Assistant.'));
      return p;
    }
    var ev = TP.state.events[entry.bid], start = TP.weekStart(entry.start), n = Math.max(2, Math.min(30, Math.floor(TP.daysBetween(start, TP.weekStart(ev.race_date)) / 7) + 1));
    var idx = Math.min(n - 1, Math.floor(TP.daysBetween(start, wk) / 7));
    var c = Object.assign({}, cfg(), { scope: 'block', weeks: n }), H = history(), GA = activeGoals(goals(), c);
    var discRow = h('div', { class: 'ta-home-disc', role: 'group', 'aria-label': 'Disciplines to include' }, h('span', { class: 'ta-home-dl' }, 'Include'),
      SPORTS.map(function (d) {
        var x = c.disc[d];
        return h('button', { type: 'button', class: 'chip' + (x.on ? ' on' : ''), 'aria-pressed': String(x.on), onclick: function () {
          var all = cfg().disc, nd = Object.assign({}, all); nd[d] = Object.assign({}, all[d], { on: !all[d].on });
          if (!SPORTS.some(function (k) { return nd[k].on; })) { TP.toast('Keep at least one discipline.'); return; }
          setCfg({ disc: nd });
        } }, h('span', { class: 'chip-dot', style: 'background:' + COL[d] }), LABEL[d]);
      }));
    p.appendChild(h('div', { class: 'muted small' }, TP.blockWeekLabel(entry, wk) + ' · ' + TP.fmt(wk, '%e %b') + ' – ' + TP.fmt(TP.addDays(wk, 6), '%e %b')));
    p.appendChild(discRow);
    if (!SPORTS.some(function (d) { return c.disc[d].on && range(c.disc[d].n) && range(c.disc[d].n)[1] > 0; })) {
      p.appendChild(h('p', { class: 'muted small' }, 'Set how many sessions a week you want for these in the Training Assistant.')); return p;
    }
    var key = JSON.stringify([c, GA, H.key, entry.bid, ev.race_date, start]);
    if (!homeCache || homeCache.key !== key) homeCache = { key: key, plan: build(c, H, GA, start), added: false };
    var pl = homeCache.plan, w = pl.weeks[idx];
    if (!w) return p;
    var phase = phaseOf(w.phase), nHard = w.items.filter(function (x) { return HARD[x.s.type]; }).length;
    var already = TP.state.sessions.filter(function (s) { return s.date >= wk && s.date <= TP.addDays(wk, 6); }).length;
    p.appendChild(h('div', { class: 'ta-home-sum' }, h('span', { class: 'ta-phase', style: 'background:' + PHASE_COL[w.phase] }, phase.name + (w.recovery ? ' · easier week' : '')),
      h('span', null, w.items.length + ' sessions · ' + volLine(w.items, c.by) + ' · ' + nHard + ' hard')));
    p.appendChild(h('div', { class: 'muted small', style: 'margin-bottom:6px' }, phase.aim + '.'));
    p.appendChild(h('div', { class: 'ta-home-days' }, DAYS.map(function (dn, i) {
      var d = TP.addDays(wk, i), items = w.items.filter(function (x) { return x.day === i; }), race = w.race === d;
      return h('div', { class: 'ta-home-day' }, h('div', { class: 'ta-home-d' }, dn + ' ' + TP.fmt(d, '%e')),
        h('div', { class: 'ta-home-list' }, race ? h('div', { class: 'ta-race' }, 'Race day') : null, items.length ? items.map(function (x) {
          return h('div', { class: 'ta-home-s', style: '--c:' + COL[x.s.sport], title: stepsText(x, c.by, H) },
            h('b', null, x.s.name), h('span', null, x.s.sport + ' · ' + sessMeta(x, c.by)), h('span', { class: 'ta-tag', style: 'background:' + TYPE_COL[x.s.type] }, x.s.type));
        }) : race ? null : h('span', { class: 'ta-rest' }, 'Rest')));
    })));
    var addBtn = h('button', { class: 'btn btn-sm btn-primary', onclick: function () {
      if (homeCache.added) { TP.toast('Already added. Open the calendar to see it.'); return; }
      var list = w.items.map(function (x, i) { var s = toSession(x, TP.addDays(wk, x.day), c.by); s.id = String(Date.now() + i); return s; });
      var m = TP.modal({ size: 's', title: h('div', { class: 'md-t' }, 'Add to calendar'),
        body: [h('p', null, 'Add these ' + list.length + ' sessions to your calendar for the week of ' + TP.fmt(wk, '%a %e %b') + '?'),
          already ? h('p', { class: 'muted small' }, 'You already have ' + already + (already === 1 ? ' session' : ' sessions') + ' planned that week. They are kept.') : h('p', { class: 'muted small' }, 'They can be edited or deleted there like any other session.')],
        footer: [h('button', { class: 'btn', onclick: function () { m.close(); } }, 'Cancel'), h('span', { class: 'grow' }),
          h('button', { class: 'btn btn-primary', onclick: function () { m.close(); homeCache.added = true; TP.state.sessions = TP.state.sessions.concat(list); TP.save(); TP.toast(list.length + ' sessions added to the calendar.'); } }, 'Add')] });
    } }, homeCache.added ? 'Added ✓' : 'Add week to calendar');
    p.appendChild(h('div', { class: 'btn-row', style: 'margin-top:10px' }, addBtn,
      already && !homeCache.added ? h('span', { class: 'muted small' }, 'You already have ' + already + (already === 1 ? ' session' : ' sessions') + ' planned that week.') : null));
    return p;
  };

  // --- Predictions ---
  // Modelled outcome of a plan: fitness/fatigue day by day, plus typical gains for the load and intensity planned.
  function forecast(plan, c, H, GL) {
    var lm = LIB.prediction.loadModel, ctl = H.ctl || 0, atl = H.atl || 0, pts = [[ctl, atl]];
    var pl = 0, ph = 0; plan.weeks.forEach(function (w) { pl += w.load; ph += w.min / 60; });
    var scale = H.tssPerH && pl > 0 ? H.tssPerH / (pl / ph) : 1;
    plan.weeks.forEach(function (w) { DAYS.forEach(function (_, d) {
      var l = w.items.filter(function (x) { return x.day === d; }).reduce(function (a, x) { return a + x.load; }, 0) * scale;
      ctl += (l - ctl) / lm.fitnessDays; atl += (l - atl) / lm.fatigueDays; pts.push([ctl, atl]);
    }); });
    var end = pts[pts.length - 1], peak = Math.max.apply(null, pts.map(function (p) { return p[0]; })), start = pts[0][0], dCtl = peak - start, form = end[0] - end[1];
    var items = []; plan.weeks.forEach(function (w) { items = items.concat(w.items); });
    var hardShare = items.filter(function (it) { return HARD[it.s.type]; }).length / Math.max(1, items.length);
    var rel = start > 5 ? dCtl / start : dCtl / 20, gain = Math.max(0.5, Math.min(8, rel * 10 + hardShare * 5)), spread = plan.weeks.length < 6 ? 0.5 : 0.3;
    var lo2 = gain * (1 - spread), hi2 = gain * (1 + spread * 0.6), taper = plan.weeks[plan.weeks.length - 1].phase === 'taper' ? 1.5 : 0;
    var conf = (plan.weeks.length >= 8 ? 0.6 : plan.weeks.length >= 4 ? 0.45 : 0.3) + (H.activeWeeks >= 20 ? 0.15 : H.activeWeeks >= 10 ? 0.05 : -0.1), ramp = 0;
    for (var i = 7; i < pts.length; i += 7) ramp = Math.max(ramp, pts[i][0] - pts[i - 7][0]);
    var F = { pts: pts, start: start, peak: peak, end: end, dCtl: dCtl, form: form, lo2: lo2, hi2: hi2, conf: conf, ramp: ramp, hours: ph / Math.max(1, plan.weeks.length),
      hardWeek: items.filter(function (it) { return HARD[it.s.type]; }).length / Math.max(1, plan.weeks.length) };
    // VO2 max usually moves less than threshold: about half the gain, from your watch's estimate.
    if (H.vo2) F.vo2 = [H.vo2 * (1 + lo2 * 0.5 / 100), H.vo2 * (1 + hi2 * 0.5 / 100)];
    var rg = GL.filter(function (g) { return g.kind === 'race'; })[0];
    if (rg) { var d = describe(H, rg); if (d.nowS) F.race = { name: d.name.replace(/^Race: /, ''), now: d.nowS, fast: d.nowS / (1 + (hi2 + taper) / 100), slow: d.nowS / (1 + (lo2 + taper * 0.5) / 100), target: rg.target }; }
    return F;
  }
  function predPanel(c, H, GL) {
    var lm = LIB.prediction.loadModel, ctl = H.ctl || 0, atl = H.atl || 0, pts = [[ctl, atl]];
    var pl = 0, ph = 0; plan.weeks.forEach(function (w) { pl += w.load; ph += w.min / 60; });
    var scale = H.tssPerH && pl > 0 ? H.tssPerH / (pl / ph) : 1;
    plan.weeks.forEach(function (w) { DAYS.forEach(function (_, d) {
      var l = w.items.filter(function (x) { return x.day === d; }).reduce(function (a, x) { return a + x.load; }, 0) * scale;
      ctl += (l - ctl) / lm.fitnessDays; atl += (l - atl) / lm.fatigueDays; pts.push([ctl, atl]);
    }); });
    var W = 560, HH = 210, P = 28, n = pts.length - 1, lo = -30, hi = Math.max(60, Math.max.apply(null, pts.map(function (p) { return Math.max(p[0], p[1]); })) + 5);
    var x = function (i) { return P + i / n * (W - P - 8); }, y = function (v) { return 8 + (hi - v) / (hi - lo) * (HH - 30); };
    var line = function (f, col, wd) { return '<path d="' + pts.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(f(p)).toFixed(1); }).join('') + '" fill="none" stroke="' + col + '" stroke-width="' + wd + '"/>'; };
    var g = ''; [-20, 0, 20, 40, 60, 80, 100, 120].filter(function (v) { return v <= hi; }).forEach(function (v) { g += '<line x1="' + P + '" x2="' + (W - 8) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="' + (v === 0 ? '#999' : '#ebebeb') + '"/><text x="' + (P - 4) + '" y="' + (y(v) + 3) + '" font-size="9" text-anchor="end" fill="#999">' + v + '</text>'; });
    plan.weeks.forEach(function (w, i) { if (plan.weeks.length < 13 || i % 2 === 0) g += '<text x="' + x(i * 7 + 3.5) + '" y="' + (HH - 6) + '" font-size="9" text-anchor="middle" fill="#999">W' + (i + 1) + '</text>'; });
    var svg = '<svg viewBox="0 0 ' + W + ' ' + HH + '" role="img" aria-label="Planned fitness, fatigue and form">' + g + line(function (p) { return p[0] - p[1]; }, '#00a86b', 1.5) + line(function (p) { return p[1]; }, '#ff3b30', 1.2) + line(function (p) { return p[0]; }, '#2b4dff', 2.4) + '</svg>';
    var end = pts[pts.length - 1], peak = Math.max.apply(null, pts.map(function (p) { return p[0]; })), start = pts[0][0], dCtl = peak - start, form = end[0] - end[1];
    var items = []; plan.weeks.forEach(function (w) { items = items.concat(w.items); });
    var hardShare = items.filter(function (it) { return HARD[it.s.type]; }).length / Math.max(1, items.length);
    // Typical gains for the fitness rise and intensity planned (published ranges for trained athletes), wider for short blocks.
    var rel = start > 5 ? dCtl / start : dCtl / 20, gain = Math.max(0.5, Math.min(8, rel * 10 + hardShare * 5)), spread = plan.weeks.length < 6 ? 0.5 : 0.3;
    var lo2 = gain * (1 - spread), hi2 = gain * (1 + spread * 0.6), taper = plan.weeks[plan.weeks.length - 1].phase === 'taper' ? 1.5 : 0;
    var conf = (plan.weeks.length >= 8 ? 0.6 : plan.weeks.length >= 4 ? 0.45 : 0.3) + (H.activeWeeks >= 20 ? 0.15 : H.activeWeeks >= 10 ? 0.05 : -0.1), ramp = 0;
    for (var i = 7; i < pts.length; i += 7) ramp = Math.max(ramp, pts[i][0] - pts[i - 7][0]);
    var on = function (d) { return c.disc[d].on; }, k = [];
    function kpi(v, l, s, cf) { return h('div', { class: 'kpi' }, h('div', { class: 'kpi-v', html: v }), h('div', { class: 'kpi-l' }, l), h('div', { class: 'kpi-s' }, s),
      fin(cf) ? h('div', { class: 'kpi-s', html: 'Confidence <span class="ta-conf"><i style="width:' + Math.round(Math.max(0.1, Math.min(0.9, cf)) * 100) + '%"></i></span>' }) : null); }
    var up = function (t) { return '<span class="ta-up">' + t + '</span>'; };
    k.push(kpi(Math.round(start) + ' → ' + up(Math.round(peak)), 'Peak fitness (CTL)', (dCtl >= 0 ? '+' : '') + dCtl.toFixed(0) + ' · fastest rise ' + ramp.toFixed(1) + ' a week' + (ramp > 8 ? ' (high)' : '') + ' · ' + Math.round(end[0]) + ' at the end'));
    var best = H.bestRace && fin(H.bestRace.tsb) ? H.bestRace.tsb : null;
    k.push(kpi((form >= 0 ? '+' : '') + form.toFixed(0), 'Form at the end', best !== null ? 'Your best race was at ' + (best >= 0 ? '+' : '') + Math.round(best) : form >= 5 && form <= 25 ? 'Fresh: in the usual race-ready range (+5 to +25)' : form < 5 ? 'Still carrying fatigue' : 'Very fresh: some fitness may be lost'));
    var goalOf = function (test) { return GL.filter(test)[0]; };
    if (on('Run') && H.thr) { var gr = goalOf(function (g) { return g.kind === 'faster' && g.disc === 'Run'; });
      k.push(kpi(pace(H.thr) + ' → ' + up(pace(H.thr / (1 + hi2 / 100)) + '–' + pace(H.thr / (1 + lo2 / 100))), 'Run threshold /km', '+' + lo2.toFixed(1) + ' to +' + hi2.toFixed(1) + '%' + (gr && gr.target ? ' · goal ' + gr.target : ''), conf)); }
    if (on('Bike') && H.ftp) k.push(kpi(H.ftp + ' → ' + up(Math.round(H.ftp * (1 + lo2 / 100)) + '–' + Math.round(H.ftp * (1 + hi2 / 100)) + ' W'), 'FTP', '+' + lo2.toFixed(1) + ' to +' + hi2.toFixed(1) + '%', conf));
    if (H.vo2) k.push(kpi(Math.round(H.vo2) + ' → ' + up(Math.round(H.vo2 * (1 + lo2 * 0.5 / 100)) + '–' + Math.round(H.vo2 * (1 + hi2 * 0.5 / 100))), 'VO2 max', 'From your watch’s estimate; it usually moves less than race times', conf - 0.1));
    if (on('Swim') && H.css) k.push(kpi(pace(H.css) + ' → ' + up(pace(H.css / (1 + hi2 * 0.6 / 100)) + '–' + pace(H.css / (1 + lo2 * 0.6 / 100))), 'Swim CSS /100 m', 'Swimming usually responds less to a block than running and cycling', conf - 0.15));
    var rg = goalOf(function (g) { return g.kind === 'race'; });
    if (rg) {
      var d = describe(H, rg);
      if (d.nowS) {
        var tFast = d.nowS / (1 + (hi2 + taper) / 100), tSlow = d.nowS / (1 + (lo2 + taper * 0.5) / 100), tgt = rg.target ? TP.TA.parseHms(rg.target) : null;
        k.push(kpi(tfmt(d.nowS) + ' → ' + up(tfmt(tFast) + '–' + tfmt(tSlow)), d.name.replace(/^Race: /, '') + ' prediction',
          tgt ? (tFast <= tgt ? 'Target ' + rg.target + ' within reach' : 'Target ' + rg.target + ': needs more than this block') : 'No target time set', conf - 0.1));
      }
    }
    if (!H.has) k.push(kpi('–', 'Thresholds', 'Sync your activities to see predictions for pace, power and race times.'));
    return h('div', { class: 'panel' }, h('div', { class: 'panel-h' }, 'What this ' + (plan.weeks.length > 1 ? 'block' : 'week') + ' should achieve'),
      h('div', { class: 'muted small' }, 'Fitness, fatigue and form are modelled from your current training load and the planned sessions. Gains are typical ranges for the fitness rise planned, not guarantees; confidence grows with more history.'),
      h('div', { class: 'ta-pred', style: 'margin-top:12px' },
        h('div', { class: 'ta-chart' }, h('div', { html: svg }), h('div', { class: 'ta-legend' }, h('span', null, h('i', { style: 'background:#2b4dff' }), 'Fitness (CTL)'), h('span', null, h('i', { style: 'background:#ff3b30' }), 'Fatigue (ATL)'), h('span', null, h('i', { style: 'background:#00a86b' }), 'Form (TSB)'))),
        h('div', { class: 'ta-kpis' }, k)));
  }
})(window.TP);
