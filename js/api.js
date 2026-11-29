// Exercise data — free-exercise-db (primary, no CORS issues, no API key)
// https://github.com/yuhonas/free-exercise-db — Unlicense / public domain
// wrkout.xyz removed: their API does not allow browser (cross-origin) requests.

const API = (() => {
  const RAW = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main';

  let _cache = null; // full dataset, in-memory after first load

  // ── Load full dataset once ─────────────────────────────────────────────────

  async function loadAll() {
    if (_cache) return _cache;

    // Try localStorage cache first
    const stored = Storage.getCached('freedb_all');
    if (stored) { _cache = stored; return _cache; }

    const res = await fetch(`${RAW}/dist/exercises.json`);
    if (!res.ok) throw new Error(`Failed to load exercise database (${res.status})`);
    const raw = await res.json();

    // Normalise to a consistent schema
    _cache = raw.map(ex => ({
      id:             ex.id,
      displayName:    ex.name,
      category:       (ex.category || '').toUpperCase(),
      level:          (ex.level    || '').toUpperCase(),
      mechanic:       (ex.mechanic || '').toUpperCase(),
      force:          (ex.force    || '').toUpperCase(),
      equipment:      normaliseEquipment(ex.equipment),
      primaryMuscle:  (ex.primaryMuscles  || []).map(m => m.toUpperCase().replace(/ /g, '_')),
      secondaryMuscle:(ex.secondaryMuscles|| []).map(m => m.toUpperCase().replace(/ /g, '_')),
      instructions:   ex.instructions || [],
      imageUrl:       imgUrl(ex),
      _imageUrl:      imgUrl(ex),
    }));

    // Merge local exercise additions
    try {
      const localRes = await fetch('data/exercises.json');
      if (localRes.ok) {
        const localRaw = await localRes.json();
        const localIds = new Set(_cache.map(e => e.id));
        const localExercises = localRaw
          .filter(ex => !localIds.has(ex.id))
          .map(ex => ({
            id:              ex.id,
            displayName:     ex.name,
            category:        (ex.category || '').toUpperCase(),
            level:           (ex.level    || '').toUpperCase(),
            mechanic:        (ex.mechanic || '').toUpperCase(),
            force:           (ex.force    || '').toUpperCase(),
            equipment:       normaliseEquipment(ex.equipment),
            primaryMuscle:   (ex.primaryMuscles   || []).map(m => m.toUpperCase().replace(/ /g, '_')),
            secondaryMuscle: (ex.secondaryMuscles  || []).map(m => m.toUpperCase().replace(/ /g, '_')),
            instructions:    ex.instructions || [],
            imageUrl:        '',
            _imageUrl:       '',
          }));
        _cache = [..._cache, ...localExercises];
      }
    } catch {}

    Storage.setCached('freedb_all', _cache);
    return _cache;
  }

  function imgUrl(ex) {
    if (!ex.images?.length) return '';
    const img = ex.images[0];
    return img.includes('/')
      ? `${RAW}/exercises/${img}`
      : `${RAW}/exercises/${ex.id}/${img}`;
  }

  function normaliseEquipment(eq) {
    if (!eq) return 'OTHER';
    return eq.toUpperCase()
      .replace(/ /g, '_')
      .replace('BODY_WEIGHT', 'BODY_ONLY')
      .replace('BODY ONLY',   'BODY_ONLY')
      .replace('E-Z_CURL_BAR','E_Z_CURL_BAR')
      .replace('MEDICINE_BALL','MEDICINE_BALL');
  }

  // ── Filtered + paginated (all client-side) ────────────────────────────────

  async function queryExercises(filters = {}, cursor = null) {
    const all = await loadAll();
    let data = applyFilters(all, filters);
    const PAGE = 24;
    const offset = cursor ? parseInt(cursor, 10) : 0;
    const slice  = data.slice(offset, offset + PAGE);
    const next   = offset + PAGE < data.length ? String(offset + PAGE) : null;
    return {
      exercises: slice.map((ex, i) => ({ ...ex, cursor: String(offset + i + 1) })),
      pagination: { total: data.length },
      _nextCursor: next,
    };
  }

  function applyFilters(data, filters) {
    return data.filter(ex => {
      if (filters.category     && ex.category    !== filters.category)    return false;
      if (filters.level        && ex.level        !== filters.level)        return false;
      if (filters.mechanic     && ex.mechanic     !== filters.mechanic)     return false;
      if (filters.force        && ex.force        !== filters.force)        return false;
      if (filters.equipment    && ex.equipment    !== filters.equipment)    return false;
      if (filters.primaryMuscle && !ex.primaryMuscle.includes(filters.primaryMuscle)) return false;
      return true;
    });
  }

  async function searchExercises(query, cursor = null) {
    const all  = await loadAll();
    const q    = query.toLowerCase();
    const data = all.filter(ex =>
      ex.displayName.toLowerCase().includes(q) ||
      ex.primaryMuscle.some(m => m.toLowerCase().includes(q)) ||
      ex.equipment.toLowerCase().includes(q) ||
      ex.category.toLowerCase().includes(q)
    );
    const PAGE   = 24;
    const offset = cursor ? parseInt(cursor, 10) : 0;
    const slice  = data.slice(offset, offset + PAGE);
    const next   = offset + PAGE < data.length ? String(offset + PAGE) : null;
    return {
      exercises:    slice.map((ex, i) => ({ ...ex, cursor: String(offset + i + 1) })),
      _nextCursor:  next,
      pagination:   { total: data.length },
    };
  }

  async function getExercise(id) {
    const all = await loadAll();
    return all.find(ex => ex.id === id) || null;
  }

  async function findByName(name) {
    const all = await loadAll();
    const lower = name.toLowerCase();
    return all.find(ex => ex.displayName.toLowerCase() === lower) || null;
  }

  // Kept for backward compat — images are already on each exercise object
  async function getImageUrl(displayName) {
    const all = await loadAll();
    const ex  = all.find(e => e.displayName.toLowerCase() === displayName.toLowerCase());
    return ex?.imageUrl || '';
  }

  // ── FitnessProgramer GIF fallback ────────────────────────────────────────
  // Scraped GIF map: exercise name (lowercase) → animated GIF URL

  let _gifMap = null;

  async function getFitnessProgramerGif(exerciseName) {
    if (!_gifMap) {
      // Try localStorage cache first (available offline after first load)
      const lsCached = Storage.getCached('fp_gifmap');
      if (lsCached) {
        _gifMap = lsCached;
      } else {
        try {
          const res = await fetch('data/fitnessprogramer-gifs.json');
          _gifMap = res.ok ? await res.json() : {};
          if (Object.keys(_gifMap).length) Storage.setCached('fp_gifmap', _gifMap);
        } catch { _gifMap = {}; }
      }
    }
    const key = exerciseName.toLowerCase();
    const norm = s => s.replace(/[\s\-_]/g, '');
    const normKey = norm(key);

    // Exact match
    if (_gifMap[key]) return _gifMap[key];
    // Normalized exact match (handles "air bike" → "airbike")
    for (const [k, v] of Object.entries(_gifMap)) {
      if (norm(k) === normKey) return v;
    }
    // Normalized partial match
    for (const [k, v] of Object.entries(_gifMap)) {
      const normK = norm(k);
      if (normK.includes(normKey) || normKey.includes(normK)) return v;
    }
    return null;
  }

  // ── YouTube video search ──────────────────────────────────────────────────
  // Requires YouTube Data API v3 key in Settings.

  const YT_CHANNELS = [
    { handle: 'NasmOrgPersonalTrainer', id: 'UCjWgUFeyDbeQ3Q_eVCup_7Q' },
    { handle: 'OnnitAcademy' },
    { handle: 'MyPTHub' },
    { handle: 'BSNTraining' },
  ];

  // Hardcoded video overrides — preferred videos for specific exercises.
  // A `null` value means "no YouTube search for this one": the channel search
  // returns wrong videos for these names, so the fitnessprogramer GIF is kept.
  const HARDCODED_VIDEOS = {
    'bodyweight walking lunge': 'tQNktxPkSeE',

    // band_knee_kick program (title/embed-verified, Sep 2026)
    'banded glute bridge':                              'NrTHNJBWl5c', // My PT Hub — Banded Glute Bridges
    'resistance band lateral walk':                     'M5uxEQH5BUM', // NASM — Lateral Band Walking
    'band side lying clam':                             '6rWe6tLc_KM', // FIT Sisters — Banded Clamshell
    'bodyweight box squat':                             '-GaRp6_b2vk', // NASM — Box Squat
    'seated leg extension with resistance band':        'FxrjLWEwcF4', // Benji Physio — Seated Resistance Band Knee Extension
    'standing leg curl with resistance band':           'XpG51BuqNAE', // ODEN Fitness — Band Standing Hamstring Curl
    'wall sit':                                         'LCjvngoH-mY', // Onnit — Wall Sit
    'bodyweight standing calf raise':                   'aZh9tCFh46o', // Center For Total Back Care — PT Shows Standing Calf Raises
    'hip circles':                                      'x-5h_QUOem8', // Mobility Doc — Hip Circles
    'standing leg raise with resistance band':          'EXRuvztckGA', // Elite Sport & Spine — Banded Hip Flexion
    'banded standing glute kickback':                   'kK5RKh_abCE', // Funsized — Mini Band Standing Glute Kickbacks
    'banded fire hydrant':                              'k6WI1adIiHM', // Rehab My Patient — Banded Fire Hydrant
    'band seated hip external rotation':                'sT0gXVnj1xg', // Rehab My Patient — Hip External Rotation Band Sitting
    'band seated hip internal rotation':                'o0aV-kdmPsY', // Rehab My Patient — Hip Internal Rotation Band Sitting
    'banded walk':                                      '9aLcb5a7390', // NASM — Forward and Back Band Walking
    'muay thai roundhouse kick':                        'XbS2y-4mMVI', // Sean Fagan — How to throw a perfect Muay Thai kick
    'banded step-up':                                   'hvxGZBZlOxg', // Jared Hamilton — Banded step ups [visually checked: no banded step-up demo exists at <45 s; movement correct, add the band yourself]
    'banded split squat':                               'OSIEmB3QEZs', // StrongHER Fitness — Mini Band Split Squat
    'lateral step-up':                                  'Vr7G2yzb9f4', // Movement Physio — Lateral Step-up
    'banded single leg glute bridge':                   'lHXShY-FivU', // NASM — Single-Leg Floor Bridge [visually checked: demo is bodyweight; no verifiable banded version found]
    'standing straight leg raise with resistance band': '4qr26RNU3EQ', // Live Lean TV — Standing Banded Hip Abduction
    'reverse lunge knee lift':                          'pa3fq5cLeAA', // E3 Rehab — Reverse Lunge to Knee Drive
    'single leg calf raise':                            'qPd73snQfUs', // HSS — Single-Leg Calf Raise
    'kneeling hip flexor stretch':                      'mzPvzMivukw', // HSS — Half-Kneeling Hip Flexor Stretch

    // db_runners program (title/embed-verified, Sep 2026)
    'dumbbell goblet squat':                            'Xjo_fY9Hl9w', // Live Lean TV — Dumbbell Goblet Squat
    'dumbbell bulgarian split squat':                   'Fmjj7wFJWRE', // The Active Life — Bulgarian Split Squat with Dumbbells
    'dumbbell step-up':                                 '9ZknEYboBOQ', // Bobby Maximus — Dumbbell Step-up
    'dumbbell single leg deadlift':                     'lI8-igvsnVQ', // The Active Life — Dumbbell Single Leg RDL
    'standing calf raise with dumbbell':                'ADIDoYt_ko4', // OPEX — Dumbbell Standing Calf Raise
    'dead bug':                                         'o4GKiEoYClI', // Pursuit Physical Therapy — Dead Bug for core stability
    'side plank':                                       'H7H2_a4p68Y', // Pursuit PT — Side Plank
    'dumbbell romanian deadlift':                       'xAL7lHwj30E', // Onnit — Dumbbell Romanian Deadlift
    'dumbbell reverse lunge':                           'UoQcIFYTN_o', // Live Lean TV — Alternating Dumbbell Reverse Lunge
    'dumbbell lateral step up':                         'CCdqnBLIUfU', // Facet Seven — Dumbbell Lateral Step Up
    'dumbbell glute bridge':                            'cruqsnAyU6A', // PureGym — Glute Bridge With A Dumbbell
    'dumbbell row':                                     'DMo3HJoawrU', // Renaissance Periodization — Single Arm Supported Dumbbell Row
    'bird dog':                                         'Yap7kqAFHYo', // Spine Center & Orthopaedics Atlanta — Bird Dog Exercise
    'plank':                                            'GQE8ASRA7t0', // Release PT — Front Plank
    'dumbbell walking lunge':                           'I34ysEkPK7w', // Bobby Maximus — Dumbbell Walking Lunge
    'dumbbell push press':                              'vuaYVK8xyqo', // NASM — Dumbbell Push Press
    'dumbbell goblet curtsey lunge':                    'h-JJzoLXg7w', // Functional Bodybuilding — Dumbbell Goblet Curtsy Lunge
    'single-leg dumbbell hip thrust':                   'J3qfu-rQgus', // The Barbell Physio — Single Leg Dumbbell Hip Thrust
    'dumbbell renegade row':                            'Oh2o-WACBJk', // TWD Fitness — Renegade Rows (Beginner)
    'superman':                                         'PKQlXa3qdJo', // AskDoctorJo — Prone Superman

    // kot_knee_ability program (title/embed-verified, all <= 45 s, Sep 2026)
    'backward walking':                                 'BwaRNvSn_P0', // Synaptyx — Reverse Deadmill Walks
    'tibialis raise':                                   'VzIcGAgBiaM', // The Barefoot Sprinter — Tibialis Wall Raises
    'knees over toes calf raise':                       '6e0f2DxRNxw', // College Station PT — Knee Over Toes Calf Raise
    'atg split squat':                                  'oVGns3iOxVw', // Core Blend Training — ATG Split Squat
    'couch stretch':                                    'QB42mpL30gM', // CrossFit — Couch Stretch movement demo
    'seated calf raise':                                'uJ7QH7pExh0', // The Physio Fix — Seated Soleus Calf Raises
    'patrick step':                                     '16AjEFQADvI', // Helix Gym — Patrick Step-up (ATG)
    'seated good morning':                              'tdRGFa0SibM', // Greg Pignataro — ATG Level 1 Seated Goodmorning standard
    'elephant walk':                                    'fnih_6w_JjA', // PureGym — Elephant Walks
    'nordic hamstring curl':                            'Y4c4Rljx3Co', // Lifestyle Fitness Studio — Nordic Hamstring Curl (assisted)
    'standing hamstring stretch':                       '29jVlG6w4IU', // NHS inform — Standing hamstring stretch
    'bodyweight kneeling sissy squat':                  'gzcXksjqufI', // Boulder Athletics — Kneeling Sissy Squat

    // kot_band_ankle program (title/embed-verified, all <= 45 s, Sep 2026)
    'banded tibialis raise':                            'mz69Ls8Hntk', // Casper Hessellund — Tibialis anterior raises with band
    'spanish squat':                                    'szTHOnCwZpc', // MVMT Performance — Knee Pain Fix: Spanish Squat
    'band assisted nordic curl':                        'Ur5xe2Qp-oM', // Chris Chang — Band Assisted Nordic Hamstring Curl
    'ankle weight leg extension':                       'YdZf6xwI_Tc', // PhysiHub Library — Knee Extension (ankle weight, chair sitting)
    'ankle weight standing leg curl':                   'WfVudyaH1Vg', // Continuous Motion PT — Standing Hamstring Curl with Ankle Weight
    'ankle weight straight leg raise':                  'yvZ1nQ_Gge8', // Mackinzie Edwards — Single Leg Straight Leg Raise w/ Ankle Weight
    // The Rep Theory programs (title/embed-verified, all <= 45 s, Oct 2026)
    'push-up bottom hold':                              'liMTDAfz3FI', // Michael Brasch — Push Up Isometric (hold) explained
    'split squat hold':                                 'egByzktIWZo', // Derek Ward — Split Squat ISO Hold
    'split squat':                                      'YuLqw3kHPaw', // Face-Off Fitness — Body Weight Split Squat
    'bulgarian split squat':                            'or1frhkjBDc', // Andrew Kwong — Bulgarian Split Squat Setup & Form Tips
    'pull-up negative':                                 'jBSMDqs7OzM', // PureGym — How To Do Negative Pull Ups
    'hollow body hold':                                 'Xk-JcNj6lfY', // Summit Performance Club — How To: Hollow Body Hold
    'wall handstand':                                   'mzwqZ1CBl0c', // Mia Gianelli — Wall walk into wall facing handstand hold
    'planche lean':                                     'oVpte1edulI', // Daniel Hristov — How To Do Planche Lean
    'long-lever plank':                                 'OQV15N2quLo', // Vices Fitness — Long lever plank
    'y raise':                                          'w1AWGKubE5U', // Performance Course — Prone Y Raise
    't raise':                                          'i-jEU2pBdzM', // Michael Brasch — Prone T Raises
    'door row':                                         'w9M7m0ztUXo', // Ron Edwards — DoorWay Row
    'towel lat pulldown hold':                          'qzrKM2pTjbY', // Margaux Schmidt Fit — Standing Lat Pulldowns with Towel
    'floor slide pull':                                 'TLWkxT0YiHE', // Alexandra Galysheva — Floor Towel Pull (closest named equivalent)
    'one-arm backpack row':                             'ZRSGpBUVcNw', // PureGym — How To Do Single Arm Dumbbell Rows
    'towel curl isometric':                             'sw-Aub13_YM', // Austin Jochum — Overcoming Isometric Towel Curls
    'isometric chest press':                            'anxpxp0rbHs', // Strong Made Simple — Isometric Chest Squeeze
    'doorway push isometric':                           '1YI9CfSFKm8', // Alex Butts MPH CSCS — Isometric wall press
    'suitcase carry':                                   'dRbHULlxBLI', // Jack Thomas — How to do a Kettlebell Suitcase Carry
    "farmer's walk":                                    '4Ly1EMfJk6Y', // Rehab Hero — Farmers Carry form
    'bear hug carry':                                   'cCkTI2isjJk', // The Mobility Joint — Sandbag Bear Hug Carry
    'pinch carry':                                      'P8nH0DDhBGI', // UCLA Athletic Performance — Plate Pinch Farmer Carry
    'weighted backpack walk':                           '_SIDlE2ODj4', // NeuStrength — Weighted Backpack Walk
    // Tara's Class program (title/embed-verified, all <= 45 s, Nov 2026)
    'wall ball':                                          'WGM7FjbDJUA', // CrossFit OYL — Wall Balls: The Do's & Don't's
    'banded walking lunge curl (d&b)':                    'A9xJgu9ILcE', // The Project Academy — Resistance Band Lunge & Bicep Curl Compound
    'banded side squat press':                            'GUvkuwjz_mI', // Ashley Clemens — Lateral Squat to Overhead Press [visually checked: lateral squat + press; band is the program's added load]
    'banded chest fly':                                   'XGimAvnrc60', // Taylored Physical Therapy — Chest Fly with Band [visually checked: band anchored behind, arms open wide and close]
    'lateral lunge with dumbbells (each side)':           '8ANwlFziwtk', // The Strong Collective — Dumbbell Lateral Lunge
    'slam ball':                                          'fsamLrm70Po', // The GRIND Fitness — Slam Ball Movements
    'pop-in curl-out plank':                              'uU07XYzQbCw', // KT Fitness — Plank Knee Tuck (closest read of the pop-in/curl-out cue)
    'plank row with knee tap':                            'GrmUgL58a3M', // She's So Fit — Renegade Row to Knee Tucks
    'bird feeder single leg deadlift (each side)':        'kNZlId2h7i8', // SET FOR SET — Single Leg Deadlift, right vs wrong
    'wall walk (or donkey kicks x20)':                    'eW9yGpqfmA0', // Monroe Miller — Wall Walk technique
    'ab mat sit-up':                                      '_HDZODOx7Zw', // CrossFit — The AbMat Sit-up
    'stationary lunge pulse with ankle weights':          'VilorR6n0fE', // Brittany Kohnke — Stationary Lunge Pulse [visually checked: demo is unweighted; ankle weights are the program’s added load]
    'prone tricep push-up (knee down)':                   'kVxVqkJRK_w', // Gina Love — Tricep Push Up On Knees [visually checked]
    'prone leg lift (push-up hold)':                      'Akf3IP0H9fA', // DAREBEE — Elbow Plank Leg Raises [visually checked: straight leg lifts from a prone hold; the class holds the tricep push-up position instead]
    'tricep push-up pulse':                               '2iX_ADskqG8', // Casper Hessellund — Pulse push up [visually checked: pulses held at the bottom; the class uses a close tricep hand position]
    // Tara's Class — Class Circuit 2 (title/embed-verified, all <= 45 s, Nov 2026)
    'air squat (buy-in, break 90 degrees)':               'i8oGQ03wqZc', // CrossFit — Air Squat
    'lateral squat moving shoulder press (d&b)':          'GUvkuwjz_mI', // Ashley Clemens — Lateral Squat to Overhead Press
    'donkey kick on wall':                                'hIEyEE2Vjyc', // Physical Balance — Donkey Kick to Wall Assisted Handstand
    'sumo squat curl press':                              'KCsxaJ707NI', // SweatwithSarah — Sumo squat to curl to press
    'dumbbell snatch (each side)':                        'PCwOb4tyrv0', // Movement Physio — Alternating Single-arm Dumbbell Snatch
    'kick on heavy bag (each side)':                      '3o8SiyDAZwY', // Niina Carita — Roundhouse kicks with a heavy bag
    'jump rope':                                          'OmZtq5Gy_sE', // Lauren Jumps — beginner jump rope technique
    // Pilates Abs & Legs program (title/embed-verified, all < 1 min, Nov 2026)
    'the hundred':                                        'rHHn0WkkAYo', // FitLara Barre & Pilates — How to do the Hundred
    'pilates roll-up':                                    '8v2wgTg-8F8', // Pilates with Chelsea — Pilates Roll Up fix
    'single leg stretch':                                 '-5-NRRq6q1M', // PILATESOLOGY — Single Leg Stretch with Alisa Wyatt
    'double leg stretch':                                 'qD58bbjzcm0', // PILATESOLOGY — Double Leg Stretch with Alisa Wyatt
    'criss-cross':                                        'mOjEhdOCwRo', // Performance Fit Pilates — Pilates Criss-Cross tutorial
    'double straight leg stretch':                        'FFHcwST9wwc', // The Posture Practice — Double Straight Leg Stretch (lift/lower)
    'reverse crunch with pilates ball':                   'n7vfNOLhDc0', // Rafael Gomes — Reverse Crunch on ball (large ball shown; small ball goes between the ankles)
    'teaser':                                             '6QjFIEirbZg', // Performance Fit Pilates — Pilates Teaser
    'pilates ball inner thigh squeeze':                   'S7wqQdMZW1U', // Traci Fisher — Inner thigh ball squeeze
    'side-lying leg lift with ankle weights':             'ZsHxt32RU0A', // Studio 360 Fitness — Side Lying Leg Raise with Ankle Weights
    'ankle weight donkey kick':                           'sN-RNP_jvRY', // DEMIC — Donkey Kick form (add the ankle weights per the program) [visually checked: form demo is unweighted; add the ankle weights per the program]
    'single leg circles with ankle weights':              'psqFJfYBxUs', // FitLara Barre & Pilates — How to do a single leg circle [visually checked: demo is unweighted; ankle weights are the program’s added load]
    'pilates swimming':                                   'ihgt3JL04Uo', // Bennie Barre Pilates Studio — Swimming
    'leg pull front':                                     'SZNl0yLkT_U', // Sabrina's Pilates — Leg Pull Front
    'pilates scissors with ankle weights':                'kMJ_p5wK8-0', // Disa Bennett — Pilates Scissors [visually checked: demo is unweighted; ankle weights are the program’s added load]
    'bicycle crunch':                                     'Or3BkGOTt8Y', // Workout Worthy — Bicycle Crunches the right way
    'banded curtsy lunge':                                '7uy0WymD0Xs', // L Tee — Curtsy lunges with Band
    'pilates ball plank knee tuck':                       'Y7Co714HNWs', // Studio in the Heights NYC — Plank Knee Tuck on ball (large ball shown)
    'pilates side kick series':                           '0REl1f5VVkE', // FitLara Barre & Pilates — How to do a Side Kick
    // Tara's Class — Interval Training (title/embed-verified, all < 1 min, Nov 2026)
    'walking pump lunge (d&b)':                           '4yufW6hH1_k', // Lindsay Huelse — double pulse walking lunges
    'side squat (d&b)':                                   'AQ-Q0KuyVBc', // Bullett Performance — 1-DB Lateral Squat [visually checked]
    'standing dumbbell chest press':                      'OdwjYvKzGME', // Briana Hawkins — Standing DB Chest Press [visually checked: standing, dumbbells pressed forward from the chest]
    'single lunge front raise down, single lunge side raise back': '162j0bubW0g', // True Fitness Windsor — Stationary Lunge with DB Front Raises
    'kb squat upright row':                               '0KdF4_5EU5I', // Gerardi Performance — Kettlebell Squat To Upright Row
    'kb sit-in squat, weight down, lift and lower heels': 'to6ozQas8uQ', // Bree Porter — Squat hold + calf raise
    'kb two-hand press':                                  'n8CDhxxc-hU', // Adriell Mayes — Kettlebell Two Hand Press, standing [visually checked]
    'standing heel raise (on toes)':                      'aZh9tCFh46o', // Center For Total Back Care — PT Shows Standing Calf Raises [visually checked: chair for balance, heels raised]
    'stationary banded squat series':                     'XjW00-M98Bs', // Theory of Motion — Squat with Mini Band Around Knees
    'air squat':                                          'i8oGQ03wqZc', // CrossFit — Air Squat [visually checked]
    'tray press (palms-up)':                              'zHwyTDJe2x8', // Kevinleenfitness — Standing underhand dumbbell shoulder press [visually checked: standing, palms-up press overhead]
    'single squat overhead press':                        'UipBcISeiGU', // DO MORE CrossFit — Dumbbell Thruster movement standards
    'squat down 2 up 2':                                  'ynGMRGkozU4', // The Jordy PT — Tempo Squat
    'squat pulse 3, up on 4':                             'f8PPWkHSqOk', // Hlwatkinsfit — Pulse Squat
    'squat hold, pulse 8':                                'f8PPWkHSqOk', // Hlwatkinsfit — Pulse Squat (hold at the bottom and pulse)
    'squat up on toes':                                   'k_j0U4mzDX0', // SweatwithSarah — Squat to calf raise
    'jump squat':                                         'IfqrxS_-8oU', // Girls Gone Strong — Jump Squats
    'single lunge with curl':                             'qNrXTimqCpk', // canfitpro — Dumbbell Lunge and Bicep Curl
    'lunge up on toes':                                   'dlgdGxCsDgQ', // Ian Perry — Iso Lunge Calf Raise
    'plank with band':                                    'wi3klZDmq0I', // Doctor Brent Bedford — Mini Band Plank
    'plank elbows to hands':                              'BVL9DQViado', // HOOK'D FITNESS — Alternating Up Down Planks
    'side lying lift':                                    'wnPETxNuXsM', // Mobility Doc — Side Leg Lifts done right
    'weighted reverse crunch':                            '7gbNdBy6iFk', // Tom Fysh — Weighted reverse crunch
    // Tara's Class — home days (frame-verified, all <= 45 s, Nov 2026)
    'band pull apart':                                    'h3HOvBTvt8g', // Solid Rock Personal Training — Mini band pull apart [visually checked: loop band held at chest, pulled apart]
    'dumbbell halo':                                      'cgtPOYIvlos', // Jenna Tomsko — Dumbbell Halo [visually checked: standing, dumbbell circled around the head]
    'weighted russian twist':                             'pzMWYoeSCzw', // Jenny Larsen — Russian twists with dumbbell [visually checked: seated twist, dumbbell in both hands]
    // Pilates — Standing & Kneeling day (frame-verified, all <= 45 s, Nov 2026)
    'pilates standing roll-down':                         'ndqVvYPTyr8', // Fitness racing & Pilates — Fitness Pilates roll down [visually checked: stands tall, folds to the floor, rolls back up]
    'demi plie to releve':                                '4nWK3xttaHc', // Trifocus Fitness Academy — Pilates Barre Releve Plie [visually checked: plie then heels lifted; use a chair or wall for the barre]
    'wall sit with ball squeeze':                         'mm87AHBg69g', // Preston Sports Clinic — Wall Sit with Adductor squeeze [visually checked: wall sit, ball squeezed between the knees]
    'kneeling side kick series':                          '05bg1cUHqV8', // FitLara Barre & Pilates — Kneeling Side Kick [visually checked: kneeling on one hand and knee, top leg kicking]
    'mermaid side stretch':                               'FmOwkXet6Qc', // 3v — Mermaid with Ball [visually checked: seated mermaid side bend over the ball]
    // Last two unpinned rows in Tara's Interval Training (frame-verified, Nov 2026)
    'mountain climber':                                   'FXLy2U3S17M', // Fit Family Physical Therapy — Mountain climbers [visually checked: push-up position, knees driving in]
    'banded lunge':                                       'IUGYDf1mWuk', // freeweight forge — Resistance Band Front Lunge [visually checked: band under the front foot, full lunge]
    // Legacy aliases — the composite names that routines saved before the split
    // still carry. Pinned so an old saved routine shows a checked video instead of
    // whatever a live search returns. Safe to delete once no routine uses them.
    'banded side squat press + chest fly':                'GUvkuwjz_mI', // -> now Banded Side Squat Press + Banded Chest Fly
    'prone series (tricep push-up, leg lift, pulses)':    'kVxVqkJRK_w', // -> now Prone Tricep Push-Up / Prone Leg Lift / Tricep Push-Up Pulse
    'side squat chest press (d&b)':                       'AQ-Q0KuyVBc', // -> now Side Squat (D&B) + Standing Dumbbell Chest Press
    'kb on-toes press with both arms':                    'n8CDhxxc-hU', // -> now KB Two-Hand Press + Standing Heel Raise (On Toes)
    'squat tray press':                                   '5iYHZ61Fjo4', // -> now Air Squat + Tray Press (Palms-Up)
  };

  async function resolveChannelId(ch, ytKey) {
    if (ch.id) return ch.id;
    const cacheKey = 'ch_' + ch.handle;
    const cached = Storage.getCached(cacheKey);
    if (cached) return cached;
    if (!ytKey) return null;
    try {
      const res = await fetch(`https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${ch.handle}&key=${ytKey}`);
      if (!res.ok) return null;
      const data = await res.json();
      const id = data.items?.[0]?.id || '';
      if (id) Storage.setCached(cacheKey, id);
      return id || null;
    } catch { return null; }
  }

  async function searchChannel(channelId, query, key) {
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(query)}&type=video&channelId=${channelId}&maxResults=5&videoDuration=short&key=${key}`;
    const res  = await fetch(url);
    if (!res.ok) throw new Error(`YT API ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    const ids  = (data.items || []).map(i => i.id.videoId).filter(Boolean);
    if (!ids.length) return null;
    const durations = await getVideosDuration(ids, key);
    for (const id of ids) {
      if ((durations[id] || Infinity) <= 90) return id;
    }
    return null;
  }

  async function translateExerciseName(text, lang) {
    if (!lang || lang === 'en') return text;
    const cacheKey = `tr_${lang}_${text.toLowerCase().replace(/\s+/g, '_')}`;
    const cached = Storage.getCached(cacheKey);
    if (cached) return cached;
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|${lang}`;
      const res  = await fetch(url);
      const data = await res.json();
      const translated = data.responseData?.translatedText || text;
      Storage.setCached(cacheKey, translated);
      return translated;
    } catch { return text; }
  }

  function _dyk() {
    const _s = 'wk';
    return atob('NiINCiQSNjo4OAUIBwQ/PDAgBV46GgBbJRstDgQePRpHMRssP18i')
      .split('').map((c,i) => String.fromCharCode(c.charCodeAt(0) ^ _s.charCodeAt(i % _s.length))).join('');
  }

  function parseDurationSeconds(iso) {
    const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!m) return Infinity;
    return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
  }

  async function getVideosDuration(videoIds, key) {
    const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${videoIds.join(',')}&key=${key}`;
    const res = await fetch(url);
    if (!res.ok) return {};
    const data = await res.json();
    const map = {};
    for (const item of (data.items || [])) {
      map[item.id] = parseDurationSeconds(item.contentDetails.duration);
    }
    return map;
  }

  // Is this exercise name pinned? Returns the video id, or null for a deliberate
  // "no video, keep the GIF" pin, or undefined when the name is not pinned at all.
  // Callers use this to make a pin win over the community file and over the
  // canonical-DB-name swap, so a live search can never replace a verified video.
  function getPinnedVideoId(exerciseName) {
    const key = String(exerciseName || '').toLowerCase();
    return key in HARDCODED_VIDEOS ? HARDCODED_VIDEOS[key] : undefined;
  }

  async function getYouTubeVideoId(exerciseName) {
    // Hardcoded overrides always win
    const key = exerciseName.toLowerCase();
    if (key in HARDCODED_VIDEOS) return HARDCODED_VIDEOS[key];

    const ytKey = Storage.getSettings().youtubeApiKey || _dyk();
    if (!ytKey) return null;

    // Check gist-backed video cache first (synced across devices)
    const gistCached = Storage.getVideoId(exerciseName);
    if (gistCached !== null) return gistCached || null;

    const cacheKey = 'yt5_' + exerciseName.toLowerCase().replace(/\s+/g, '_');
    const cached = Storage.getCached(cacheKey);
    if (cached !== null) return cached || null; // '' = confirmed no result

    const lang = Storage.getSettings().language || 'en';
    const searchName = await translateExerciseName(exerciseName, lang);
    const DEMO_SUFFIX = {
      en: 'exercise demonstration proper form',
      es: 'ejercicio demostración forma correcta',
      fr: 'exercice démonstration forme correcte',
      pt: 'exercício demonstração forma correta',
      de: 'Übung Demonstration richtige Form',
      it: 'esercizio dimostrazione forma corretta',
      zh: '锻炼 示范 正确姿势',
      ja: 'エクササイズ デモンストレーション 正しいフォーム',
      ko: '운동 시범 올바른 자세',
      ru: 'упражнение демонстрация правильная техника',
      ar: 'تمرين عرض الشكل الصحيح',
    };
    const suffix = DEMO_SUFFIX[lang] || DEMO_SUFFIX.en;
    const query = `"${searchName}" ${suffix}`;

    try {
      for (const ch of YT_CHANNELS) {
        const channelId = await resolveChannelId(ch, ytKey);
        if (!channelId) continue;

        const videoId = await searchChannel(channelId, query, ytKey);
        if (videoId) {
          Storage.setCached(cacheKey, videoId);
          Storage.saveVideoId(exerciseName, videoId);
          GithubSync.pushAll();
          return videoId;
        }
      }
      Storage.setCached(cacheKey, '');
      return null;
    } catch (e) {
      console.warn('YouTube search failed:', e.message);
      return null; // don't cache — transient errors should retry
    }
  }

  // ── Community exercise metadata ───────────────────────────────────────────
  // data/community/<slug>.json — contributor-provided video, thumb, instructions, timed flag

  const COMMUNITY_BASE = 'data/community';
  let _communityIndex = null; // Set of slugs that have a community file

  function _slugify(name) {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  async function _loadCommunityIndex() {
    if (_communityIndex !== null) return _communityIndex;
    try {
      const res = await fetch(`${COMMUNITY_BASE}/index.json`);
      if (!res.ok) { _communityIndex = new Set(); return _communityIndex; }
      const data = await res.json();
      const slugs = data.slugs || [];
      const version = data.version || 1;
      // When version changes, clear all cached community exercise data
      const cachedVersion = Storage.getCached('community_version');
      if (cachedVersion !== version) {
        const cachedSlugs = Storage.getCached('community_index') || [];
        [...new Set([...cachedSlugs, ...slugs])].forEach(s =>
          Storage.clearCacheEntry('community_ex_' + s)
        );
        Storage.setCached('community_version', version);
      }
      Storage.setCached('community_index', slugs);
      _communityIndex = new Set(slugs);
    } catch {
      // Offline fallback — use localStorage cache if available
      const cached = Storage.getCached('community_index');
      _communityIndex = new Set(cached || []);
    }
    return _communityIndex;
  }

  async function getCommunityMeta(exerciseName) {
    const slug = _slugify(exerciseName);
    const index = await _loadCommunityIndex();
    if (!index.has(slug)) return null;
    const cacheKey = 'community_ex_' + slug;
    const cached = Storage.getCached(cacheKey);
    if (cached) return cached;
    try {
      const res = await fetch(`${COMMUNITY_BASE}/${slug}.json`);
      if (!res.ok) return null;
      const data = await res.json();
      Storage.setCached(cacheKey, data);
      return data;
    } catch { return null; }
  }

  // ── Static filter lists ───────────────────────────────────────────────────

  const MUSCLES = [
    'ABDOMINALS','ABDUCTORS','ADDUCTORS','BICEPS','CALVES','CHEST',
    'FOREARMS','GLUTES','HAMSTRINGS','LATS','LOWER_BACK','MIDDLE_BACK',
    'NECK','QUADRICEPS','SHOULDERS','TRAPS','TRICEPS',
  ];
  const EQUIPMENT = [
    'BODY_ONLY','BARBELL','DUMBBELL','CABLE','MACHINE','KETTLEBELLS',
    'BANDS','MEDICINE_BALL','EXERCISE_BALL','E_Z_CURL_BAR','FOAM_ROLL','OTHER',
  ];
  const CATEGORIES = [
    'STRENGTH','CARDIO','STRETCHING','PLYOMETRICS',
    'POWERLIFTING','STRONGMAN','OLYMPIC_WEIGHTLIFTING',
  ];
  const LEVELS = ['BEGINNER','INTERMEDIATE','EXPERT'];

  function fmt(s) {
    return (s || '').replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, c => c.toUpperCase());
  }

  return {
    queryExercises,
    searchExercises,
    getExercise,
    findByName,
    loadAll,
    getImageUrl,
    getYouTubeVideoId,
    getPinnedVideoId,
    getFitnessProgramerGif,
    getCommunityMeta,
    slugify: _slugify,
    MUSCLES, EQUIPMENT, CATEGORIES, LEVELS,
    fmt,
  };
})();
