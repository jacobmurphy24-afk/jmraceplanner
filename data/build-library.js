// Builds data/training-library.json, the Training Assistant's database of sessions, weeks and blocks.
// Run with: node data/build-library.js   (edit the tables below, then rebuild)
// Each session row: [id, sport, name, type, level, phases, minutes, load, structure, purpose, adapts, source]
//   type: Recovery | Endurance | Long | Tempo | Threshold | VO2max | Speed | Race-specific | Strength | Brick | Test
//   level: 1 beginner · 2 intermediate · 3 advanced ; phases: B base · D build · S specific · T taper
//   load: estimated training stress (TSS-like, 100 = one hour flat out at threshold) for a typical athlete
//   adapts: what it mainly develops (aerobic, threshold, vo2max, economy, speed, durability, specificity, strength, recovery, skill)
const fs = require('fs'), path = require('path');

const SOURCES = {
  norwegian_tp: { title: 'The Norwegian Training Method (TrainingPeaks)', url: 'https://www.trainingpeaks.com/blog/the-norwegian-training-method/' },
  norwegian_pmc: { title: 'Casado, Foster, Bakken & Tjelta (2023): double-threshold and lactate-guided training', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10000870/' },
  norwegian_outside: { title: 'The Norwegian method and Jakob Ingebrigtsen (Outside)', url: 'https://www.outsideonline.com/health/training-performance/norwegian-method-jakob-ingebrigtsen/' },
  norwegian_tri: { title: 'Norwegian method for world-champion triathletes (TrainingPeaks)', url: 'https://www.trainingpeaks.com/coach-blog/norwegian-training-method-world-champion-triathletes/' },
  norwegian_tri_week: { title: 'Blummenfelt, Stornes and Iden training week (Triathlon Magazine Canada)', url: 'https://triathlonmagazine.ca/feature/meanwhile-in-norway-blummenfelt-stornes-and-iden-post-a-monster-training-week/' },
  canova: { title: 'Canova special block training (RunnersConnect)', url: 'https://runnersconnect.net/special-block-training/' },
  canova_methods: { title: 'The Methods of Renato Canova (PDF)', url: 'https://static1.squarespace.com/static/5ee7adf2d2607b6317b264a2/t/617b39fd2ab06110f223ae2d/1635465725741/The-Methods-of-Renato-Canova.pdf' },
  daniels: { title: 'Daniels\' Running Formula, 4th ed. (Human Kinetics)', url: 'https://us.humankinetics.com/products/daniels-running-formula-3rd-edition' },
  daniels_defs: { title: 'V.O2 training intensity definitions (Daniels)', url: 'https://vdoto2.com/LearnMore/TrainingDefinitions' },
  ronnestad_tp: { title: 'Rønnestad 30/15 intervals (TrainingPeaks)', url: 'https://www.trainingpeaks.com/blog/ronnestad-30-15-intervals/' },
  ronnestad_2020: { title: 'Rønnestad et al. (2020): short vs long intervals, effort-matched, elite cyclists', url: 'https://paulogentil.com/pdf/Short%20intervals%20induce%20superior%20training%20adaptations%20compared%20with%20long%20intervals%20in%20cyclists%20%E2%80%93%20An%20effort-matched%20approach.pdf' },
  seiler_2013: { title: 'Seiler et al. (2013): 4×4 vs 4×8 vs 4×16 min intervals', url: 'https://pubmed.ncbi.nlm.nih.gov/21812820/' },
  css_tp: { title: 'How to use Critical Swim Speed (TrainingPeaks)', url: 'https://www.trainingpeaks.com/blog/how-to-use-critical-swim-speed/' },
  css_usms: { title: 'How to train with CSS intervals (USMS)', url: 'https://www.usms.org/fitness-and-training/articles-and-videos/articles/how-to-train-with-critical-swim-speed-intervals' },
  css_test: { title: 'The CSS test explained (Swim Smooth)', url: 'https://swimsmooth.com/free-resources/2019/02/the-css-test-explained.html' },
  swim_elite: { title: 'Periodisation of elite individual-medley swimmers (PMC)', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9536385' },
  hyrox_rb: { title: 'Mastering compromised running for HYROX (Red Bull)', url: 'https://www.redbull.com/us-en/how-to-master-compromised-running-for-hyrox' },
  hyrox_pros: { title: 'HYROX pros on running and lifting (Red Bull)', url: 'https://www.redbull.com/gb-en/hyrox-pros-running-lifting-training-tips' },
  hyrox_tp: { title: 'Why a HYROX race is an endurance competition (TrainingPeaks)', url: 'https://www.trainingpeaks.com/blog/why-a-hyrox-race-is-an-endurance-competition/' },
  taper_2007: { title: 'Bosquet, Montpetit, Arvisais & Mujika (2007): tapering meta-analysis', url: 'https://pubmed.ncbi.nlm.nih.gov/17762369/' },
  taper_2023: { title: 'Wang et al. (2023): tapering in endurance athletes, meta-analysis', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10171681/' },
  tid_2024: { title: 'Polarised vs other intensity distributions, meta-analysis (Sports Medicine 2024)', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11329428' },
  tid_elite: { title: 'Training intensity distribution in elite endurance athletes (Stöggl & Sperlich)', url: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4621419/' },
  block_bp: { title: 'Block periodisation of endurance training: review (Mølmen, Øfsteng & Rønnestad)', url: 'https://www.dovepress.com/block-periodization-of-endurance-training-a-systematic-review-and-meta-peer-reviewed-fulltext-article-OAJSM' },
  block_issurin: { title: 'Issurin: block periodisation (Sports Medicine)', url: 'https://link.springer.com/10.1007/s40279-018-1019-9' },
  hrv_2021: { title: 'HRV-guided training meta-analysis (Manresa-Rocamora et al. 2021)', url: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8507742/' },
  hrv_2020: { title: 'HRV-based training for VO2max, meta-analysis (2020)', url: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7663087/' },
  practice: { title: 'Common coaching practice (no single source)', url: null }
};

const S = [
  // ---------------- RUN ----------------
  ['run-recovery', 'Run', 'Recovery jog', 'Recovery', 1, 'BDST', 30, 18, '20–35 min very easy (Z1, conversational), flat route', 'Blood flow and volume without adding fatigue', ['recovery'], 'daniels_defs'],
  ['run-easy', 'Run', 'Easy aerobic run', 'Endurance', 1, 'BDST', 50, 38, '40–70 min easy (Z1, below LT1)', 'The base of every week: capillaries, mitochondria and durability at low cost', ['aerobic', 'durability'], 'daniels_defs'],
  ['run-easy-strides', 'Run', 'Easy run + strides', 'Endurance', 1, 'BDST', 50, 42, '40–50 min easy, then 6–8 × 20 s strides (fast, relaxed) with full walk-back recovery', 'Keeps leg speed and running economy in the aerobic weeks', ['aerobic', 'economy'], 'daniels'],
  ['run-long', 'Run', 'Long run', 'Long', 1, 'BDS', 120, 95, '90–150 min steady (Z1–low Z2); fuel every 30–40 min on runs over 90 min', 'Durability, fat oxidation and fatigue resistance late in races', ['aerobic', 'durability'], 'daniels'],
  ['run-long-progression', 'Run', 'Progressive long run', 'Long', 2, 'DS', 120, 115, '90–120 min: first two-thirds easy, last 20–30 min building to marathon pace', 'Teaches pace control on tired legs', ['durability', 'specificity'], 'canova_methods'],
  ['run-tempo', 'Run', 'Tempo run', 'Threshold', 2, 'BD', 55, 70, '15 min easy · 20 min at threshold pace (T, comfortably hard) · 10 min easy', 'Raises the pace you can hold before lactate builds up', ['threshold'], 'daniels'],
  ['run-cruise', 'Run', 'Cruise intervals', 'Threshold', 2, 'BD', 60, 75, '15 min easy · 5 × 1 mile (or 1.6 km) at T pace, 1 min rest · 10 min easy', 'Threshold volume broken up so the pace stays honest', ['threshold'], 'daniels'],
  ['run-nor-1000', 'Run', 'Norwegian 10 × 1 km', 'Threshold', 2, 'BDS', 70, 80, '15 min easy · 10 × 1000 m at lactate threshold (≈2–3 mmol/L, about half-marathon effort), 60 s rest · 10 min easy', 'Large amount of threshold work while staying under the lactate turn point', ['threshold', 'aerobic'], 'norwegian_tp'],
  ['run-nor-400', 'Run', 'Norwegian 20 × 400 m', 'Threshold', 2, 'BD', 60, 70, '15 min easy · 20 × 400 m at threshold, 30 s rest · 10 min easy', 'Short reps at controlled threshold; easier on legs than long reps', ['threshold', 'economy'], 'norwegian_outside'],
  ['run-nor-6min', 'Run', 'Norwegian 5 × 6 min', 'Threshold', 2, 'BD', 60, 70, '15 min easy · 5 × 6 min at ≈2.5 mmol/L (low threshold), 1 min rest · 10 min easy', 'The morning half of a double-threshold day, usable on its own', ['threshold'], 'norwegian_pmc'],
  ['run-nor-double', 'Run', 'Double-threshold day', 'Threshold', 3, 'D', 130, 150, 'AM: 5 × 6 min at ≈2.5 mmol/L, 1 min rest. PM: 10 × 1000 m at ≈3–3.5 mmol/L, 60 s rest. Easy warm-up and cool-down each', 'Twice the threshold work in one day while keeping each session controlled. Only for experienced runners with high easy volume', ['threshold', 'aerobic'], 'norwegian_pmc'],
  ['run-nor-hills', 'Run', 'Hill 200s (Norwegian X-element)', 'VO2max', 2, 'D', 55, 70, '15 min easy · 20 × 200 m uphill at about 5K effort, jog-down recovery · 10 min easy', 'The weekly harder session in the Norwegian model: power and VO2 with low impact', ['vo2max', 'economy', 'strength'], 'norwegian_tp'],
  ['run-i-1600', 'Run', 'VO2 1600s', 'VO2max', 2, 'DS', 65, 85, '15 min easy · 4 × 1600 m at I pace (≈3–5K race pace), 3–4 min jog · 10 min easy', 'Maximum aerobic power. Daniels caps I-pace work at about 8% of weekly volume', ['vo2max'], 'daniels'],
  ['run-i-1000', 'Run', 'VO2 1000s', 'VO2max', 2, 'DS', 60, 80, '15 min easy · 5–6 × 1000 m at I pace, equal-time jog recovery · 10 min easy', 'Same aim as the 1600s with shorter, more repeatable reps', ['vo2max'], 'daniels'],
  ['run-r-mix', 'Run', 'Repetition mix', 'Speed', 2, 'BD', 55, 60, '15 min easy · 2 × (800 + 2 × 400 + 4 × 200 m) at R pace (≈mile pace), full recovery · 10 min easy', 'Speed and economy. Daniels keeps R work to about 5% of weekly volume', ['speed', 'economy'], 'daniels'],
  ['run-hills-90', 'Run', 'Long hill repeats', 'VO2max', 2, 'BD', 55, 70, '15 min easy · 8–10 × 90 s uphill hard, jog down · 10 min easy', 'Strength and VO2 with less impact than flat reps', ['vo2max', 'strength'], 'practice'],
  ['run-fartlek', 'Run', 'Kenyan fartlek', 'VO2max', 2, 'BD', 50, 65, '10 min easy · 20 × (1 min on at 10K effort / 1 min steady) · 10 min easy', 'Unstructured quality that keeps a fast float', ['vo2max', 'threshold'], 'practice'],
  ['run-5k-specific', 'Run', '5K-pace 1000s', 'Race-specific', 2, 'S', 60, 80, '15 min easy · 6 × 1000 m at goal 5K pace, 2 min jog · 10 min easy', 'Rehearses goal pace for 5K racing', ['vo2max', 'specificity'], 'practice'],
  ['run-hm-specific', 'Run', 'Half-marathon 3 × 5 km', 'Race-specific', 3, 'S', 95, 120, '3 km easy · 3 × 5 km at goal half-marathon pace, 1 km float at ~marathon pace · 3 km easy', 'Canova-style specific work: long reps at race pace with fast recoveries', ['specificity', 'threshold'], 'canova'],
  ['run-mp', 'Run', 'Marathon-pace run', 'Race-specific', 2, 'S', 100, 115, '20 min easy · 2 × 25 min at goal marathon pace, 5 min easy · 10 min easy', 'Locks in race pace and fuelling at speed', ['specificity', 'durability'], 'canova_methods'],
  ['run-canova-3x7', 'Run', 'Canova 3 × 7 km', 'Race-specific', 3, 'S', 120, 150, '3 km easy · 3 × 7 km at 103–105% of marathon pace, 1 km recovery at ≈98% of marathon pace · 3 km easy', 'Classic specific session (Bordin before 1988 Olympic gold): faster than race pace with near-race-pace recoveries', ['specificity', 'threshold', 'durability'], 'canova'],
  ['run-canova-4x6', 'Run', 'Canova 4 × 6 km', 'Race-specific', 3, 'S', 125, 150, '3 km easy · 4 × 6 km at 102–104% of marathon pace, 1 km float · 3 km easy', 'Marathon-specific endurance at slightly above race pace', ['specificity', 'durability'], 'canova'],
  ['run-canova-special', 'Run', 'Canova special block day', 'Race-specific', 3, 'S', 210, 230, 'AM: 3 km easy · 10 km between half-marathon and marathon pace · 10 km slightly faster · 3 km easy. PM: 10 × 1 km around half-marathon pace, 1 min float. No quality for 5–7 days after', 'A planned big day every 3–4 weeks (about 9, 6 and 3 weeks out) to load marathon-specific fatigue resistance', ['specificity', 'durability'], 'canova'],
  ['run-test-30', 'Run', '30-min threshold test', 'Test', 2, 'BDS', 50, 60, '15 min easy · 30 min solo time trial (average HR of last 20 min ≈ threshold HR) · 10 min easy', 'Updates threshold pace and HR so zones stay right', ['threshold'], 'practice'],
  // ---------------- BIKE ----------------
  ['bike-recovery', 'Bike', 'Recovery spin', 'Recovery', 1, 'BDST', 45, 22, '30–60 min Z1, high cadence, no efforts', 'Active recovery', ['recovery'], 'practice'],
  ['bike-endurance', 'Bike', 'Endurance ride', 'Endurance', 1, 'BDST', 120, 85, '1.5–3 h Z2 (60–75% FTP), steady cadence', 'Aerobic base and fat oxidation; most of the week\'s bike time', ['aerobic', 'durability'], 'tid_elite'],
  ['bike-long', 'Bike', 'Long ride', 'Long', 2, 'BDS', 240, 170, '3.5–5 h Z2 with 60–90 g carbohydrate an hour', 'Durability: holding power late in long events', ['durability', 'aerobic'], 'practice'],
  ['bike-sprints', 'Bike', 'Endurance + sprints', 'Speed', 1, 'BD', 90, 70, '90 min Z2 with 8 × 10 s seated max sprints, 5 min easy between', 'Neuromuscular power with little fatigue', ['speed'], 'practice'],
  ['bike-tempo', 'Bike', 'Tempo 2 × 30', 'Tempo', 2, 'BD', 100, 100, '20 min easy · 2 × 30 min at 76–87% FTP, 5 min easy · 10 min easy', 'Muscular endurance for long-course racing', ['aerobic', 'durability'], 'practice'],
  ['bike-sweetspot', 'Bike', 'Sweet spot 3 × 15', 'Threshold', 2, 'BD', 90, 95, '15 min easy · 3 × 15 min at 88–94% FTP, 5 min easy · 10 min easy', 'Threshold gains at manageable fatigue', ['threshold'], 'practice'],
  ['bike-2x20', 'Bike', 'Threshold 2 × 20', 'Threshold', 2, 'D', 80, 95, '15 min easy · 2 × 20 min at 95–100% FTP, 5 min easy · 10 min easy', 'Raises FTP directly', ['threshold'], 'practice'],
  ['bike-nor-thr', 'Bike', 'Norwegian bike threshold', 'Threshold', 2, 'BD', 90, 95, '20 min easy · 5 × 10 min at low threshold (≈2–3 mmol/L, ~90–95% FTP), 2 min easy · 10 min easy', 'Controlled threshold volume as used by the Norwegian triathlon team', ['threshold', 'aerobic'], 'norwegian_tri'],
  ['bike-overunder', 'Bike', 'Over-unders', 'Threshold', 3, 'DS', 75, 95, '15 min easy · 3 × 9 min as (2 min at 95% FTP / 1 min at 105%) × 3, 5 min easy · 10 min easy', 'Clearing lactate while holding near threshold: surges in races', ['threshold', 'specificity'], 'practice'],
  ['bike-seiler-4x8', 'Bike', 'Seiler 4 × 8 min', 'VO2max', 2, 'D', 75, 90, '15 min easy · 4 × 8 min at the highest power you can hold for all four (≈105–110% FTP), 2 min easy · 10 min easy', 'In Seiler\'s 2013 study, 4 × 8 gave larger gains than 4 × 4 or 4 × 16 in trained cyclists', ['vo2max', 'threshold'], 'seiler_2013'],
  ['bike-4x4', 'Bike', 'VO2 4 × 4 min', 'VO2max', 2, 'D', 60, 75, '15 min easy · 4 × 4 min at 110–120% FTP, 3 min easy · 10 min easy', 'Classic VO2max session', ['vo2max'], 'seiler_2013'],
  ['bike-ronnestad', 'Bike', 'Rønnestad 30/15', 'VO2max', 2, 'D', 70, 85, '15 min easy · 3 sets of 13 × (30 s hard / 15 s easy), 3 min between sets · 10 min easy', 'Short intervals that keep you near VO2max longer than long reps; beat 4 × 5 min in elite cyclists', ['vo2max'], 'ronnestad_2020'],
  ['bike-5x5', 'Bike', 'VO2 5 × 5 min', 'VO2max', 2, 'D', 70, 85, '15 min easy · 5 × 5 min at 106–115% FTP, 2.5 min easy · 10 min easy', 'Long-interval VO2 work (the comparison group in Rønnestad\'s studies)', ['vo2max'], 'ronnestad_tp'],
  ['bike-lowcad', 'Bike', 'Low-cadence strength', 'Tempo', 2, 'B', 75, 75, '20 min easy · 5 × 5 min at Z3, 50–60 rpm, 3 min easy · 10 min easy', 'Muscular force on the bike in the base phase', ['strength', 'durability'], 'practice'],
  ['bike-703-sim', 'Bike', '70.3 race-pace 3 × 30', 'Race-specific', 3, 'S', 150, 150, '30 min easy · 3 × 30 min at 70.3 target power (≈80–85% FTP), 5 min easy · fuel as on race day', 'Rehearses race power, position and fuelling', ['specificity', 'durability'], 'practice'],
  ['bike-ftp-test', 'Bike', '20-min FTP test', 'Test', 2, 'BDS', 60, 75, '20 min warm-up with 3 × 1 min hard · 5 min easy · 20 min all-out (FTP ≈ 95% of average) · 10 min easy', 'Updates FTP and power zones', ['threshold'], 'practice'],
  // ---------------- SWIM ----------------
  ['swim-tech', 'Swim', 'Technique and drills', 'Recovery', 1, 'BDST', 45, 30, '400 easy · 8 × 50 drill/swim · 6 × 100 steady with a focus (catch, rotation, breathing) · 200 easy', 'Efficiency is the biggest lever in the water', ['skill', 'recovery'], 'css_tp'],
  ['swim-aerobic', 'Swim', 'Aerobic endurance', 'Endurance', 1, 'BDS', 60, 50, '400 easy · 3 × 800 steady (CSS + 8–10 s/100), 30 s rest · 200 easy', 'Aerobic swim base', ['aerobic'], 'swim_elite'],
  ['swim-css-ladder', 'Swim', 'CSS ladder', 'Threshold', 2, 'BD', 60, 60, '400 easy + drills · 3 × (100 + 200 + 300) at CSS pace, 10 s rest · 200 easy', 'Swim Smooth\'s staple threshold set (≈1800 m for a 1:30/100 m swimmer)', ['threshold'], 'css_test'],
  ['swim-css-100s', 'Swim', 'CSS 100s', 'Threshold', 1, 'BD', 50, 50, '400 easy · 6–10 × 100 at CSS pace, 10–15 s rest (add one each week) · 200 easy', 'USMS progression: build from 6 to 10 × 100 at CSS', ['threshold'], 'css_usms'],
  ['swim-css-500s', 'Swim', 'CSS 4 × 500', 'Threshold', 2, 'DS', 60, 65, '400 easy · 4 × 500 at CSS pace, 45 s rest · 200 easy', 'Long threshold reps for distance and open-water racing', ['threshold', 'durability'], 'css_tp'],
  ['swim-broken-1500', 'Swim', 'Broken 1500', 'Race-specific', 2, 'S', 55, 60, '400 easy · 15 × 100 at CSS + 2 s, 5–10 s rest · 200 easy', 'Race-pace rhythm for 1500–1900 m triathlon swims', ['specificity', 'threshold'], 'css_tp'],
  ['swim-elite-3x8', 'Swim', 'Aerobic–threshold–VO2 3 × 8 × 100', 'VO2max', 3, 'D', 75, 80, '600 warm-up · 3 sets of 8 × 100: set 1 at ≈85% of best 100 pace, set 2 at threshold (≈90%), set 3 at VO2 pace · 300 easy', 'From an elite periodisation study: one set builds through all three intensities', ['aerobic', 'threshold', 'vo2max'], 'swim_elite'],
  ['swim-vo2', 'Swim', 'VO2 100s', 'VO2max', 2, 'D', 50, 60, '500 easy · 8 × 100 at CSS − 4–6 s, 30 s rest · 200 easy', 'Top-end swim speed and VO2', ['vo2max'], 'practice'],
  ['swim-sprint', 'Swim', 'Sprint 25s', 'Speed', 1, 'BD', 40, 35, '400 easy · 12 × 25 fast, 30 s rest · 300 easy', 'Speed and stroke rate for starts and buoy turns', ['speed'], 'practice'],
  ['swim-ow', 'Swim', 'Open-water continuous', 'Race-specific', 2, 'S', 50, 50, '10 min easy · 30–40 min continuous at race effort, sighting every 6–8 strokes · 5 min easy', 'Sighting, pacing and wetsuit feel', ['specificity', 'skill'], 'practice'],
  ['swim-css-test', 'Swim', 'CSS test', 'Test', 1, 'BDS', 45, 45, '400 easy · 400 m time trial · 10 min easy · 200 m time trial · 200 easy. CSS = 200 ÷ (T400 − T200)', 'Sets the threshold pace all swim sessions use', ['threshold'], 'css_test'],
  // ---------------- TRIATHLON / BRICK ----------------
  ['tri-brick-short', 'Triathlon', 'Short brick', 'Brick', 2, 'DS', 85, 90, '60 min bike with last 20 min at race effort · straight into 15–20 min run at race pace', 'Running off the bike: the legs learn the switch', ['specificity'], 'practice'],
  ['tri-brick-703', 'Triathlon', '70.3 brick', 'Brick', 3, 'S', 180, 190, '2.5 h bike with 3 × 20 min at 70.3 power · 30 min run at 70.3 pace', 'Race rehearsal for half distance, including fuelling', ['specificity', 'durability'], 'practice'],
  ['tri-transition', 'Triathlon', 'Transition repeats', 'Brick', 2, 'S', 70, 85, '15 min easy bike · 5 × (5 km bike at race effort + 1 km run at race pace) · 10 min easy', 'Fast transitions and pace control on repeated changes', ['specificity', 'skill'], 'practice'],
  ['tri-nor-double', 'Triathlon', 'Norwegian swim + bike threshold day', 'Threshold', 3, 'D', 150, 160, 'AM swim: 20 × 100 at threshold, short rest. PM bike: 5 × 10 min at low threshold (≈2–3 mmol/L)', 'The Norwegian team\'s Tuesday: two controlled threshold sessions in different sports', ['threshold'], 'norwegian_tri_week'],
  // ---------------- HYROX ----------------
  ['hyrox-compromised', 'Hyrox', 'Compromised 1 km repeats', 'Race-specific', 2, 'DS', 70, 95, '10 min warm-up · 8 × (1 km at race pace + 1 station at race weight, e.g. wall balls, lunges, sled) · 10 min easy', 'Running well straight off a station, the skill that decides HYROX times', ['specificity', 'durability'], 'hyrox_rb'],
  ['hyrox-half-sim', 'Hyrox', 'Half simulation', 'Race-specific', 2, 'S', 50, 75, '4 × 1 km run + 4 stations in race order at race weight, timed', 'Pacing practice and a fitness benchmark', ['specificity'], 'hyrox_pros'],
  ['hyrox-full-sim', 'Hyrox', 'Full simulation', 'Race-specific', 3, 'S', 95, 140, '8 × 1 km + all 8 stations at race weight. Use once, 4–6 weeks out', 'Full rehearsal: pacing, transitions and fuelling', ['specificity', 'durability'], 'hyrox_pros'],
  ['hyrox-sled-run', 'Hyrox', 'Sled and run', 'Strength', 2, 'BD', 55, 70, '6 × (25 m sled push + 25 m sled pull + 400 m run), 2 min rest', 'Strength endurance for the heaviest stations', ['strength', 'specificity'], 'hyrox_pros'],
  ['hyrox-erg', 'Hyrox', 'Ski and row intervals', 'VO2max', 2, 'BD', 50, 65, '10 min easy · 5 × (500 m SkiErg + 500 m row) at race pace, 2 min rest · 5 min easy', 'Erg engine and pacing', ['vo2max', 'specificity'], 'hyrox_tp'],
  ['hyrox-wb-lunge', 'Hyrox', 'Wall balls and lunges', 'Strength', 2, 'BD', 45, 50, '5 rounds: 20 wall balls + 20 m sandbag lunges + 200 m run, 90 s rest', 'Leg endurance for the last two stations', ['strength', 'specificity'], 'hyrox_pros'],
  ['hyrox-threshold', 'Hyrox', 'Run threshold 4 × 2 km', 'Threshold', 2, 'BD', 60, 75, '15 min easy · 4 × 2 km at threshold, 90 s rest · 10 min easy', 'HYROX is an endurance race: threshold running carries the 8 km', ['threshold'], 'hyrox_tp'],
  // ---------------- STRENGTH ----------------
  ['str-heavy', 'Strength', 'Heavy lower body', 'Strength', 2, 'BD', 50, 35, 'Back squat or trap-bar deadlift 4 × 4–6 · Bulgarian split squat 3 × 6 each · calf raise 3 × 10 · core 10 min', 'Heavy strength for running economy and injury resilience', ['strength', 'economy'], 'practice'],
  ['str-plyo', 'Strength', 'Plyometrics', 'Strength', 2, 'D', 30, 25, 'Pogo jumps 3 × 20 · box jumps 4 × 5 · bounding 4 × 30 m · single-leg hops 3 × 8 each', 'Stiffness and elastic return: faster for the same effort', ['economy', 'speed'], 'practice'],
  ['str-maintain', 'Strength', 'Strength maintenance', 'Strength', 1, 'ST', 30, 20, 'Squat 3 × 5 at moderate load · single-leg RDL 2 × 8 · core 8 min', 'Keeps strength through the race phase without soreness', ['strength'], 'practice'],
  ['str-mobility', 'Strength', 'Mobility and core', 'Recovery', 1, 'BDST', 25, 8, 'Hip, ankle and thoracic mobility 15 min · dead bug, side plank, bird dog 10 min', 'Recovery-day movement', ['recovery'], 'practice']
];

// Plain-English wording shown to users: [steps, what it does]. Replaces the coaching shorthand in the rows above
// (zones, mmol/L, T/I/R pace, CSS formulas). Keep the effort words (easy, threshold, marathon pace, 5K pace, % of FTP):
// the Training Assistant reads them to turn timed steps into distances.
const PLAIN = {
  'run-recovery': ['20–35 min very easy, at a chatty pace, on a flat route', 'Gets blood moving to help you recover, without adding tiredness'],
  'run-easy': ['40–70 min easy: you could hold a conversation', 'The backbone of every week: builds your aerobic engine for little cost'],
  'run-easy-strides': ['40–50 min easy, then 6–8 × 20 s strides (fast but relaxed), walking back between each', 'Keeps your legs used to running fast during easy weeks'],
  'run-long': ['90–150 min steady, still at a chatty pace; take on fuel every 30–40 min on runs over 90 min', 'Builds endurance so you stay strong late in a race'],
  'run-long-progression': ['90–120 min: the first two-thirds easy, then the last 20–30 min building to marathon pace', 'Practises holding pace when your legs are tired'],
  'run-tempo': ['15 min easy · 20 min at threshold pace (comfortably hard: a pace you could hold for about an hour) · 10 min easy', 'Raises the pace you can hold for a long time'],
  'run-cruise': ['15 min easy · 5 × 1.6 km at threshold pace (comfortably hard), 1 min rest · 10 min easy', 'Threshold running split into chunks so the pace stays steady'],
  'run-nor-1000': ['15 min easy · 10 × 1 km at threshold pace (comfortably hard, about half-marathon effort: never a strain), 1 min rest · 10 min easy', 'Lots of time at a strong pace while staying in control, so you recover quickly'],
  'run-nor-400': ['15 min easy · 20 × 400 m at threshold pace (comfortably hard), 30 s rest · 10 min easy', 'Short reps at a controlled strong pace; easier on the legs than long reps'],
  'run-nor-6min': ['15 min easy · 5 × 6 min at a controlled threshold effort (slightly easier than comfortably hard), 1 min rest · 10 min easy', 'Steady strong running you finish feeling you could do more'],
  'run-nor-double': ['Morning: 5 × 6 min at a controlled threshold effort, 1 min rest. Evening: 10 × 1 km at threshold pace (comfortably hard), 1 min rest. Easy warm-up and cool-down for each', 'Twice the strong running in one day, each session kept in control. Only for experienced runners who already run a lot'],
  'run-nor-hills': ['15 min easy · 20 × 200 m uphill at about 5K effort, jogging back down · 10 min easy', 'The week\u2019s harder session: power and top-end fitness with less pounding'],
  'run-i-1600': ['15 min easy · 4 × 1.6 km at 5K pace (hard), 3–4 min jog · 10 min easy', 'Raises your top-end aerobic fitness. Keep hard reps like these to a small part of the week'],
  'run-i-1000': ['15 min easy · 5–6 × 1 km at 5K pace (hard), jogging as long as each rep took · 10 min easy', 'Same aim as the 1.6 km reps, with shorter reps that are easier to repeat'],
  'run-r-mix': ['15 min easy · twice through 800 m + 2 × 400 m + 4 × 200 m at mile pace (fast), full recovery between · 10 min easy', 'Speed and smooth, efficient running. Keep fast work like this to a small part of the week'],
  'run-hills-90': ['15 min easy · 8–10 × 90 s uphill hard, jogging back down · 10 min easy', 'Builds leg strength and fitness with less impact than fast flat reps'],
  'run-fartlek': ['10 min easy · 20 × (1 min at 10K effort, then 1 min steady) · 10 min easy', 'Mixed-pace running that keeps the \u201ceasy\u201d minutes fairly quick'],
  'run-5k-specific': ['15 min easy · 6 × 1 km at your goal 5K pace, 2 min jog · 10 min easy', 'Practises your goal 5K pace'],
  'run-hm-specific': ['3 km easy · 3 × 5 km at goal half-marathon pace, with 1 km at about marathon pace between · 3 km easy', 'Long reps at race pace with fairly quick recoveries, to get used to race pace'],
  'run-mp': ['20 min easy · 2 × 25 min at goal marathon pace, 5 min easy between · 10 min easy', 'Locks in race pace, and practises fuelling while running at it'],
  'run-canova-3x7': ['3 km easy · 3 × 7 km a little faster than marathon pace, with 1 km just slower than marathon pace between · 3 km easy', 'A classic marathon session: slightly faster than race pace, with recoveries that stay close to race pace'],
  'run-canova-4x6': ['3 km easy · 4 × 6 km a little faster than marathon pace, 1 km steady between · 3 km easy', 'Builds the endurance to hold marathon pace'],
  'run-canova-special': ['Morning: 3 km easy · 10 km between half-marathon and marathon pace · 10 km slightly faster · 3 km easy. Evening: 10 × 1 km at about half-marathon pace, 1 min steady between. No hard sessions for 5–7 days afterwards', 'A planned big day every 3–4 weeks (about 9, 6 and 3 weeks before a marathon) to build race-specific endurance'],
  'run-test-30': ['15 min easy · 30 min time trial on your own, as hard as you can hold evenly · 10 min easy', 'Updates your threshold pace and heart rate so the training zones stay right'],
  'bike-recovery': ['30–60 min very easy, spinning a light gear, no efforts', 'Helps you recover between harder days'],
  'bike-endurance': ['1.5–3 h steady at a chatty effort (60–75% of FTP), smooth pedalling', 'Builds your aerobic base; most of the week\u2019s riding'],
  'bike-long': ['3.5–5 h steady at a chatty effort, eating 60–90 g of carbohydrate an hour', 'Builds endurance so you can keep pushing late in long events'],
  'bike-sprints': ['90 min steady with 8 × 10 s seated all-out sprints, 5 min easy between', 'Keeps sprint power without making you tired'],
  'bike-tempo': ['20 min easy · 2 × 30 min at a firm, steady effort (76–87% of FTP), 5 min easy · 10 min easy', 'Builds leg endurance for long races'],
  'bike-sweetspot': ['15 min easy · 3 × 15 min at a hard but sustainable effort (88–94% of FTP), 5 min easy · 10 min easy', 'Raises the power you can hold, without too much fatigue'],
  'bike-2x20': ['15 min easy · 2 × 20 min at threshold (95–100% of FTP: about your best one-hour effort), 5 min easy · 10 min easy', 'Raises your FTP directly'],
  'bike-nor-thr': ['20 min easy · 5 × 10 min at a controlled threshold effort (about 90–95% of FTP), 2 min easy · 10 min easy', 'Lots of time at a strong effort while staying in control'],
  'bike-overunder': ['15 min easy · 3 × 9 min alternating 2 min just under threshold (95% of FTP) and 1 min just over (105%), 5 min easy · 10 min easy', 'Teaches you to recover while still riding hard, like after surges in a race'],
  'bike-seiler-4x8': ['15 min easy · 4 × 8 min at the highest power you can hold for all four (about 105–110% of FTP), 2 min easy · 10 min easy', 'Raises top-end fitness. In a well-known study this beat shorter and longer intervals'],
  'bike-4x4': ['15 min easy · 4 × 4 min hard (110–120% of FTP), 3 min easy · 10 min easy', 'A classic session for top-end aerobic fitness'],
  'bike-ronnestad': ['15 min easy · 3 sets of 13 × (30 s hard, 15 s easy), 3 min easy between sets · 10 min easy', 'Short hard bursts that keep you working near your limit for longer than long reps'],
  'bike-5x5': ['15 min easy · 5 × 5 min hard (106–115% of FTP), 2.5 min easy · 10 min easy', 'Long hard intervals for top-end aerobic fitness'],
  'bike-lowcad': ['20 min easy · 5 × 5 min at a firm effort in a big gear (50–60 rpm), 3 min easy · 10 min easy', 'Builds leg strength on the bike'],
  'bike-703-sim': ['30 min easy · 3 × 30 min at your 70.3 race effort (about 80–85% of FTP), 5 min easy · eat and drink as on race day', 'Rehearses race effort, riding position and fuelling'],
  'bike-ftp-test': ['20 min warm-up with 3 × 1 min hard · 5 min easy · 20 min all-out (your FTP is about 95% of the average power) · 10 min easy', 'Updates your FTP and power zones'],
  'swim-tech': ['400 m easy · 8 × 50 m drill then swim · 6 × 100 m steady, focusing on one thing (catch, body roll or breathing) · 200 m easy', 'Better technique is the quickest way to swim faster'],
  'swim-aerobic': ['400 m easy · 3 × 800 m steady (a little slower than threshold pace), 30 s rest · 200 m easy', 'Builds your swimming endurance'],
  'swim-css-ladder': ['400 m easy with drills · 3 × (100 + 200 + 300 m) at threshold pace (the fastest pace you can hold for a long swim), 10 s rest · 200 m easy', 'A staple threshold set to raise your sustainable swim pace'],
  'swim-css-100s': ['400 m easy · 6–10 × 100 m at threshold pace, 10–15 s rest (add one each week) · 200 m easy', 'Raises your sustainable swim pace, building from 6 to 10 reps'],
  'swim-css-500s': ['400 m easy · 4 × 500 m at threshold pace, 45 s rest · 200 m easy', 'Long threshold reps for distance and open-water races'],
  'swim-broken-1500': ['400 m easy · 15 × 100 m just slower than threshold pace, 5–10 s rest · 200 m easy', 'Practises race rhythm for triathlon swims of 1500–1900 m'],
  'swim-elite-3x8': ['600 m warm-up · 3 sets of 8 × 100 m: first set steady, second set at threshold pace, third set fast · 300 m easy', 'One set that builds from steady to fast'],
  'swim-vo2': ['500 m easy · 8 × 100 m fast (4–6 s per 100 m quicker than threshold pace), 30 s rest · 200 m easy', 'Top-end swim speed and fitness'],
  'swim-sprint': ['400 m easy · 12 × 25 m fast, 30 s rest · 300 m easy', 'Speed for race starts and buoy turns'],
  'swim-ow': ['10 min easy · 30–40 min continuous at race effort, looking up to sight every 6–8 strokes · 5 min easy', 'Practises sighting, pacing and swimming in a wetsuit'],
  'swim-css-test': ['400 m easy · 400 m flat out, timed · 10 min easy · 200 m flat out, timed · 200 m easy. The site works out your threshold pace from the two times', 'Sets the threshold pace every swim session uses'],
  'tri-brick-short': ['60 min bike with the last 20 min at race effort · straight into a 15–20 min run at race pace', 'Running off the bike: your legs learn the switch'],
  'tri-brick-703': ['2.5 h bike with 3 × 20 min at 70.3 race effort · 30 min run at 70.3 race pace', 'Half-distance race rehearsal, including fuelling'],
  'tri-transition': ['15 min easy bike · 5 × (5 km bike at race effort, then 1 km run at race pace) · 10 min easy', 'Faster transitions and pacing through repeated changes'],
  'tri-nor-double': ['Morning swim: 20 × 100 m at threshold pace, short rests. Evening bike: 5 × 10 min at a controlled threshold effort', 'Two controlled strong sessions in different sports on one day'],
  'hyrox-compromised': ['10 min warm-up · 8 × (1 km at race pace, then 1 station at race weight, such as wall balls, lunges or sled) · 10 min easy', 'Running well straight off a station: the skill that decides HYROX times'],
  'hyrox-half-sim': ['4 × 1 km run + 4 stations in race order at race weight, timed', 'Pacing practice and a fitness check'],
  'hyrox-full-sim': ['8 × 1 km + all 8 stations at race weight. Use once, 4–6 weeks before the race', 'Full rehearsal: pacing, transitions and fuelling'],
  'hyrox-sled-run': ['6 × (25 m sled push + 25 m sled pull + 400 m run), 2 min rest', 'Strength endurance for the heaviest stations'],
  'hyrox-erg': ['10 min easy · 5 × (500 m SkiErg + 500 m row) at race pace, 2 min rest · 5 min easy', 'Fitness and pacing on the ski and rowing machines'],
  'hyrox-wb-lunge': ['5 rounds: 20 wall balls + 20 m sandbag lunges + 200 m run, 90 s rest', 'Leg endurance for the last two stations'],
  'hyrox-threshold': ['15 min easy · 4 × 2 km at threshold pace (comfortably hard), 90 s rest · 10 min easy', 'HYROX is an endurance race: strong steady running carries you through the 8 km'],
  'str-heavy': ['Back squat or trap-bar deadlift 4 sets of 4–6 · Bulgarian split squat 3 sets of 6 each leg · calf raises 3 sets of 10 · core 10 min', 'Heavy strength work makes running cheaper and helps prevent injury'],
  'str-plyo': ['Pogo jumps 3 × 20 · box jumps 4 × 5 · bounding 4 × 30 m · single-leg hops 3 × 8 each leg', 'Springier legs: faster for the same effort'],
  'str-maintain': ['Squat 3 sets of 5 at a moderate weight · single-leg Romanian deadlift 2 sets of 8 · core 8 min', 'Keeps your strength through race season without leaving you sore'],
  'str-mobility': ['Hip, ankle and upper-back mobility 15 min · dead bug, side plank, bird dog 10 min', 'Gentle movement for a recovery day']
};

const keys = ['id', 'sport', 'name', 'type', 'level', 'phases', 'minutes', 'load', 'structure', 'purpose', 'adapts', 'source'];
const PH = { B: 'base', D: 'build', S: 'specific', T: 'taper' };
const sessions = S.map(r => {
  const o = {}; keys.forEach((k, i) => { o[k] = r[i]; });
  o.phases = o.phases.split('').map(c => PH[c]);
  if (!SOURCES[o.source]) throw new Error('Unknown source ' + o.source + ' in ' + o.id);
  if (!PLAIN[o.id]) throw new Error('No plain wording for ' + o.id);
  o.structure = PLAIN[o.id][0]; o.purpose = PLAIN[o.id][1];
  return o;
});
const ids = new Set(); sessions.forEach(s => { if (ids.has(s.id)) throw new Error('Duplicate id ' + s.id); ids.add(s.id); });

const library = {
  name: 'Training Assistant library',
  version: 1,
  built: new Date().toISOString().slice(0, 10),
  notes: 'Sessions are drawn from published elite methods and studies where one exists; "practice" marks widely used coaching sessions with no single source. Intensities use the site\'s own zones (threshold HR, threshold pace, FTP, CSS) so they scale to each person.',
  zones: [
    { zone: 'Z1', name: 'Easy', desc: 'Below LT1; conversational', hr: '< 81% threshold HR', power: '< 75% FTP', pace: 'threshold pace + 20–30%' },
    { zone: 'Z2', name: 'Steady', desc: 'Around LT1', hr: '81–89%', power: '76–87% FTP', pace: 'marathon pace' },
    { zone: 'Z3', name: 'Threshold', desc: 'LT1 to LT2; ≈2–4 mmol/L', hr: '90–100%', power: '88–100% FTP', pace: 'half-marathon to 1-hour pace; swim CSS' },
    { zone: 'Z4', name: 'VO2max', desc: 'Above LT2', hr: '> 100%', power: '105–120% FTP', pace: '3–5K pace; swim CSS − 4–6 s' },
    { zone: 'Z5', name: 'Speed', desc: 'Short, fast, full recovery', hr: 'n/a', power: '> 120% FTP', pace: 'mile pace and faster' }
  ],
  sources: SOURCES,
  sessions: sessions,
  // How a week is put together, by intensity model and the number of sessions asked for.
  weekModels: [
    { id: 'auto', name: 'Assistant\'s choice', desc: 'Picks the style that worked best in your past blocks (threshold gains against HRV, sleep and sessions completed). Starts as pyramidal until there are two complete blocks.', hardShare: null, hardTypes: null, source: 'tid_elite' },
    { id: 'polarised', name: 'Polarised (80/20)', desc: 'About 80% of sessions easy, the rest hard (VO2max); little threshold. Best evidence for raising VO2max over short blocks.', hardShare: 0.2, hardTypes: ['VO2max', 'Speed'], source: 'tid_2024' },
    { id: 'pyramidal', name: 'Pyramidal', desc: 'Mostly easy, a good share of threshold, a little VO2max. The pattern most elite endurance athletes actually follow.', hardShare: 0.25, hardTypes: ['Threshold', 'Tempo', 'VO2max'], source: 'tid_elite' },
    { id: 'norwegian', name: 'Norwegian threshold', desc: 'Two threshold days (optionally doubled) plus one harder session; everything else very easy. Lactate- or HR-capped.', hardShare: 0.3, hardTypes: ['Threshold', 'VO2max'], source: 'norwegian_pmc' },
    { id: 'block', name: 'Block periodisation', desc: 'Concentrated weeks: one week with 3+ VO2max sessions, then lighter weeks that keep only one hard session. Useful for experienced athletes whose gains have stalled.', hardShare: 0.3, hardTypes: ['VO2max'], source: 'block_bp' },
    { id: 'sweetspot', name: 'Time-crunched threshold', desc: 'Few hours a week, so most hard work is sweet spot and threshold, the best return for limited time.', hardShare: 0.35, hardTypes: ['Threshold', 'Tempo'], source: 'practice' },
    { id: 'aerobic', name: 'Aerobic base', desc: 'Almost all easy and long sessions, one tempo at most. For a return from a break, injury or a first season.', hardShare: 0.1, hardTypes: ['Tempo'], source: 'tid_elite' },
    { id: 'specific', name: 'Race-specific (Canova)', desc: 'Moves from general to specific: work drifts towards race pace and race duration as the race nears.', hardShare: 0.3, hardTypes: ['Threshold', 'Race-specific'], source: 'canova_methods' },
    { id: 'hrv', name: 'HRV-guided', desc: 'A pyramidal plan whose hard days move to easy ones when your morning HRV is below your normal range.', hardShare: 0.25, hardTypes: ['Threshold', 'Tempo', 'VO2max'], source: 'hrv_2021' }
  ],
  // Rough speeds to turn session time into distance when someone plans by distance (replaced by their own paces).
  typicalSpeedKmh: { Run: { easy: 10.5, hard: 12 }, Bike: { easy: 27, hard: 30 }, Swim: { easy: 2.8, hard: 3 }, Hyrox: { easy: 6, hard: 6 }, Triathlon: { easy: 20, hard: 22 } },
  // Hard sessions a week for each number of sessions, and the sessions always kept.
  weekRules: {
    hardByCount: { 3: 1, 4: 1, 5: 2, 6: 2, 7: 2, 8: 3, 9: 3, 10: 3, 11: 3, 12: 4, 13: 4, 14: 4 },
    alwaysOne: ['Long'],
    noBackToBackHard: true,
    doubleThresholdNeeds: 'level 3 and at least 8 sessions a week',
    sessionCaps: { 'Run VO2max (I pace)': '≈8% of weekly run volume', 'Run repetitions (R pace)': '≈5% of weekly run volume', 'Run threshold in one session': '≈30 min continuous, more if broken into reps' },
    source: 'daniels'
  },
  // Blocks: each phase's length, aim and the session types it leans on.
  blockPhases: [
    { id: 'base', name: 'Base (accumulation)', weeks: [3, 6], aim: 'Aerobic volume, technique, strength', leans: ['Endurance', 'Long', 'Tempo', 'Threshold', 'Strength'], source: 'block_issurin' },
    { id: 'build', name: 'Build (transmutation)', weeks: [3, 4], aim: 'Threshold and VO2max', leans: ['Threshold', 'VO2max', 'Long'], source: 'block_issurin' },
    { id: 'specific', name: 'Specific', weeks: [3, 5], aim: 'Race pace, race duration and fuelling', leans: ['Race-specific', 'Brick', 'Long', 'Threshold'], source: 'canova_methods' },
    { id: 'taper', name: 'Taper (realisation)', weeks: [1, 3], aim: 'Shed fatigue, keep fitness: cut volume 41–60%, keep intensity and frequency', leans: ['Race-specific', 'Threshold', 'Recovery'], source: 'taper_2023' }
  ],
  blockRules: {
    loadingPatterns: [{ id: '3:1', desc: 'Three building weeks, one easier week at 60–70% volume' }, { id: '2:1', desc: 'Two building, one easier: for masters athletes or when recovery data is poor' }],
    taper: { volumeCut: [0.41, 0.6], keepIntensity: true, keepFrequency: true, bestLengthDays: 14, maxDays: 21, sources: ['taper_2007', 'taper_2023'] },
    marathonSpecialBlocks: { weeksOut: [9, 6, 3], session: 'run-canova-special', source: 'canova' },
    phaseShares: { 8: [3, 2, 2, 1], 10: [4, 3, 2, 1], 12: [4, 3, 3, 2], 16: [6, 4, 4, 2], 20: [8, 5, 5, 2] },
    rampRateCaution: 'Fitness (CTL) rising more than about 5–8 a week is a warning sign for most athletes (coaching rule of thumb)'
  },
  // Goals the user can set, what they are measured by, and which sessions the planner leans on.
  goals: [
    { id: 'race_time', name: 'Race time', measure: 'Predicted finish time from current fitness', favours: ['Race-specific', 'Threshold', 'Long'] },
    { id: 'run_threshold', name: 'Faster threshold pace', measure: 'Threshold pace (min/km)', favours: ['Threshold'] },
    { id: 'ftp', name: 'Higher FTP', measure: 'FTP (W or W/kg)', favours: ['Threshold', 'VO2max'] },
    { id: 'vo2max', name: 'Higher VO2max', measure: 'Garmin VO2max estimate', favours: ['VO2max'] },
    { id: 'css', name: 'Faster swim (CSS)', measure: 'CSS pace per 100 m', favours: ['Threshold', 'VO2max'] },
    { id: 'durability', name: 'Endurance / durability', measure: 'Pace or power drift (decoupling) in long sessions', favours: ['Long', 'Endurance'] },
    { id: 'volume', name: 'Build volume safely', measure: 'Weekly hours with HRV in range', favours: ['Endurance'] }
  ],
  // Signals read from the person's own history to learn what works for them.
  learningSignals: [
    { id: 'hrv_response', desc: 'Overnight HRV against your normal range in the 48 h after each session type', good: 'back in range within 48 h', bad: 'below range 2+ days', source: 'hrv_2021' },
    { id: 'rhr_response', desc: 'Resting heart rate the next morning against your 7-day average', good: '< +3 bpm', bad: '≥ +5 bpm' },
    { id: 'sleep', desc: 'Sleep hours and score in heavy weeks against easy weeks', good: 'unchanged', bad: 'down by 30+ min a night' },
    { id: 'efficiency', desc: 'Efficiency factor (speed or power per heartbeat) on easy sessions over 4–6 weeks', good: 'rising', bad: 'falling' },
    { id: 'decoupling', desc: 'Pace or power against HR drift in long sessions', good: '< 5%', bad: '> 8%' },
    { id: 'threshold_change', desc: 'Change in threshold pace, FTP and CSS across each past block, set against what that block contained', good: 'improved', bad: 'flat or worse' },
    { id: 'completion', desc: 'Share of planned sessions done as planned, by session type and weekday', good: '> 85%', bad: '< 70%' }
  ],
  // How predictions are made.
  prediction: {
    loadModel: { name: 'Fitness–fatigue (Banister)', fitnessDays: 42, fatigueDays: 7, form: 'fitness − fatigue' },
    personal: 'Each person\'s own response is fitted from past blocks (change in threshold against load and session mix). Until there are at least two complete blocks, the research ranges below are used.',
    researchRanges: [
      { what: 'Endurance power or pace after a well-run 8–12 week block (recreational to trained)', range: '+3 to +8%', note: 'Seiler\'s group saw 5–10% gains in 40-min power in all 12-week groups', source: 'seiler_2013' },
      { what: 'Extra VO2max gain from polarised over other distributions', range: 'small', note: 'Only for VO2peak, mainly in blocks under 12 weeks', source: 'tid_2024' },
      { what: 'Race-day gain from a 2-week taper cutting volume 41–60%', range: 'moderate effect (ES ≈ 0.6–0.7)', note: 'Reported as effect sizes, not percentages; ≈2–3% is often quoted but unconfirmed', source: 'taper_2007' },
      { what: 'HRV-guided over fixed plans', range: 'small, not always significant', note: 'Fewer non-responders', source: 'hrv_2021' }
    ],
    caution: 'Predictions are estimates. They narrow as more of your own blocks are recorded.'
  }
};

const out = path.join(__dirname, 'training-library.json');
fs.writeFileSync(out, JSON.stringify(library, null, 1));
const by = {}; sessions.forEach(s => { by[s.sport] = (by[s.sport] || 0) + 1; });
console.log('Wrote', out, '—', sessions.length, 'sessions', JSON.stringify(by));
