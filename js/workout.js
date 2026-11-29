// Active workout session — logging sets, rest timer, stopwatch, submit

const Workout = (() => {
  let log = null; // current workout log object
  let expanded = null; // index of expanded exercise
  let _lastVideoExIdx = null; // track which exercise's video is currently loaded
  let _lastVideoName  = null; // track name to detect mid-workout exercise changes
  const escHtml = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

  // ── Start ─────────────────────────────────────────────────────────────────

  function start(routineId) {
    const r = Storage.getRoutine(routineId);
    if (!r) return;

    log = Storage.createWorkoutLog(routineId, r.name);
    log.exercises = r.exercises.map(ex => ({
      exId: ex.exId,
      name: ex.name,
      targetSets: ex.sets,
      targetReps: ex.reps,
      restSeconds: ex.restSeconds,
      timed: ex.timed,
      sets: [],
    }));
    Storage.saveLog(log);
    GithubSync.pushAll().catch(() => {});

    App.showView('workout');
    document.getElementById('wk-title').textContent = r.name;
    document.getElementById('wk-date').textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric'
    });

    expanded = 0;
    render();
    setupActions();
  }

  // ── Resume (reload from log) ──────────────────────────────────────────────

  function resume(logId) {
    const saved = Storage.getLog(logId);
    if (!saved || saved.finishedAt) return;
    log = saved;
    App.showView('workout');
    document.getElementById('wk-title').textContent = log.routineName;
    document.getElementById('wk-date').textContent = new Date(log.startedAt).toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric'
    });
    expanded = 0;
    render();
    setupActions();
  }

  // ── Render ────────────────────────────────────────────────────────────────

  function render() {
    const container = document.getElementById('wk-exercises');
    if (!container || !log) return;

    // Save video content before re-render to avoid iframe reload when same exercise stays expanded
    const _prevVideoWrap = document.getElementById('wk-video-wrap');
    const _savedVideoHtml = (_prevVideoWrap && !_prevVideoWrap.querySelector('.wk-video-loading'))
      ? _prevVideoWrap.innerHTML : null;

    container.innerHTML = log.exercises.map((ex, i) => {
      const done = ex.sets.filter(s => s?.done).length;
      const isExpanded = i === expanded;

      return `
        <div class="wk-ex ${isExpanded ? 'expanded' : ''}" data-index="${i}">
          <div class="wk-ex-header" data-index="${i}">
            <div class="wk-ex-progress-ring">
              ${progressRing(done, ex.targetSets)}
            </div>
            <div class="wk-ex-meta">
              <div class="wk-ex-name">${escHtml(ex.name)}</div>
              <div class="wk-ex-sub">${done}/${ex.targetSets} sets${ex.timed ? ' · timed' : ` · ${ex.targetReps} reps`}</div>
            </div>
            <button class="icon-btn wk-ex-info" data-index="${i}" title="Exercise info">ℹ</button>
            <span class="wk-ex-chevron">${isExpanded ? '▲' : '▼'}</span>
          </div>
          ${isExpanded ? expandedHtml(ex, i) : ''}
        </div>`;
    }).join('');

    // Load video for expanded exercise — preserve iframe if same exercise is still showing
    if (expanded !== null && log.exercises[expanded]) {
      const _ex = log.exercises[expanded];
      const _newWrap = document.getElementById('wk-video-wrap');
      if (_savedVideoHtml && expanded === _lastVideoExIdx && _ex.name === _lastVideoName && _newWrap) {
        _newWrap.innerHTML = _savedVideoHtml;
      } else {
        _lastVideoExIdx = expanded;
        _lastVideoName  = _ex.name;
        loadWorkoutVideo(_ex.name, _ex.exId);
      }
    }

    // Delegation
    container.querySelectorAll('.wk-ex-header').forEach(h => {
      h.addEventListener('click', e => {
        if (e.target.closest('.wk-ex-info')) return;
        const idx = +h.dataset.index;
        expanded = expanded === idx ? null : idx;
        render();
      });
    });

    container.querySelectorAll('.wk-ex-info').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const ex = log.exercises[+btn.dataset.index];
        Exercises.openDetail(ex.exId, ex.name);
      });
    });

    container.querySelectorAll('.set-done-btn').forEach(btn => {
      btn.addEventListener('click', () => logSet(+btn.dataset.exIndex, +btn.dataset.setIndex));
    });

    container.querySelectorAll('.set-undo-btn').forEach(btn => {
      btn.addEventListener('click', () => undoSet(+btn.dataset.exIndex, +btn.dataset.setIndex));
    });

    container.querySelectorAll('.sw-btn-start').forEach(btn => {
      btn.addEventListener('click', Timer.swStart);
    });
    container.querySelectorAll('.sw-btn-pause').forEach(btn => {
      btn.addEventListener('click', Timer.swPause);
    });
    container.querySelectorAll('.sw-btn-reset').forEach(btn => {
      btn.addEventListener('click', Timer.swReset);
    });

    // Sync weight/reps inputs live
    container.querySelectorAll('.set-input').forEach(input => {
      input.addEventListener('change', e => {
        const { exIndex, setIndex, field } = e.target.dataset;
        if (!log || !log.exercises[exIndex]) return;
        if (!log.exercises[exIndex].sets[setIndex]) {
          log.exercises[exIndex].sets[setIndex] = {};
        }
        log.exercises[exIndex].sets[setIndex][field] = e.target.value;
        Storage.saveLog(log);
        GithubSync.pushAll().catch(() => {});
      });
    });

    container.querySelectorAll('.add-set-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const exIdx = +btn.dataset.exIndex;
        if (!log?.exercises[exIdx]) return;
        log.exercises[exIdx].targetSets++;
        Storage.saveLog(log);
        GithubSync.pushAll().catch(() => {});
        render();
      });
    });
  }

  function expandedHtml(ex, exIdx) {
    const rows = [];
    // For timed exercises, only the first undone set gets the live stopwatch.
    // Duplicate id="sw-display" in the DOM causes getElementById to always target Set 1.
    let activeSIdx = -1;
    if (ex.timed) {
      for (let i = 0; i < ex.targetSets; i++) {
        if (!ex.sets[i]?.done) { activeSIdx = i; break; }
      }
    }
    // activeSIdx === -1 means all sets done — no live stopwatch needed.

    for (let s = 0; s < ex.targetSets; s++) {
      const set = ex.sets[s] || {};
      const done = !!set.done;
      const prevLog = getPrevSet(ex.exId, s);

      if (ex.timed) {
        const prevTimedHint = prevLog?.seconds != null
          ? `<div class="set-prev-hint">last: ${Timer.formatSeconds(prevLog.seconds)}</div>`
          : '';
        if (done) {
          rows.push(`
            <div class="set-row set-done" data-set="${s}">
              <span class="set-label">Set ${s+1}</span>
              <div class="sw-wrap">
                <div class="sw-display">${Timer.formatSeconds(set.seconds ?? 0)}</div>
                ${prevTimedHint}
              </div>
              <button class="set-done-btn btn-sm btn-done"
                      data-ex-index="${exIdx}" data-set-index="${s}">✓</button>
              <button class="set-undo-btn btn-text" data-ex-index="${exIdx}" data-set-index="${s}">undo</button>
            </div>`);
        } else if (s === activeSIdx) {
          rows.push(`
            <div class="set-row" data-set="${s}">
              <span class="set-label">Set ${s+1}</span>
              <div class="sw-wrap">
                <div id="sw-display" class="sw-display">${Timer.formatMs(Timer.getSwElapsed())}</div>
                ${prevTimedHint}
              </div>
              <div class="sw-controls">
                <button class="sw-btn-start btn-sm">▶</button>
                <button class="sw-btn-pause btn-sm hidden">⏸</button>
                <button class="sw-btn-reset btn-sm">↺</button>
              </div>
              <button class="set-done-btn btn-sm btn-outline"
                      data-ex-index="${exIdx}" data-set-index="${s}">Done</button>
            </div>`);
        } else {
          rows.push(`
            <div class="set-row" data-set="${s}">
              <span class="set-label">Set ${s+1}</span>
              <div class="sw-wrap">
                <div class="sw-display sw-display-pending">–</div>
                ${prevTimedHint}
              </div>
              <button class="set-done-btn btn-sm btn-outline"
                      data-ex-index="${exIdx}" data-set-index="${s}">Done</button>
            </div>`);
        }
      } else {
        const unit = Storage.getSettings().weightUnit || 'lbs';
        const prevHint = prevLog
          ? `<div class="set-prev-hint">last: ${prevLog.weight ?? 0} ${unit} × ${prevLog.reps ?? 0} reps</div>`
          : '';
        rows.push(`
          <div class="set-row ${done ? 'set-done' : ''}" data-set="${s}">
            <span class="set-label">Set ${s+1}</span>
            <div class="set-inputs-wrap">
              <div class="set-inputs">
                <div class="set-input-group">
                  <label>${unit}</label>
                  <input class="set-input input-sm" type="text" inputmode="decimal"
                         placeholder="${prevLog?.weight ?? '0'}"
                         value="${set.weight ?? ''}"
                         data-ex-index="${exIdx}" data-set-index="${s}" data-field="weight">
                </div>
                <div class="set-input-group">
                  <label>reps</label>
                  <input class="set-input input-sm" type="text" inputmode="numeric"
                         placeholder="${prevLog?.reps ?? ex.targetReps}"
                         value="${set.reps ?? ''}"
                         data-ex-index="${exIdx}" data-set-index="${s}" data-field="reps">
                </div>
              </div>
              ${prevHint}
            </div>
            <button class="set-done-btn btn-sm ${done ? 'btn-done' : 'btn-outline'}"
                    data-ex-index="${exIdx}" data-set-index="${s}">
              ${done ? '✓' : 'Done'}
            </button>
            ${done ? `<button class="set-undo-btn btn-text" data-ex-index="${exIdx}" data-set-index="${s}">undo</button>` : ''}
          </div>`);
      }
    }

    return `
      <div class="wk-ex-body">
        <div class="wk-video-wrap" id="wk-video-wrap">
          <div class="wk-video-loading"><div class="spinner"></div></div>
        </div>
        ${rows.join('')}
        <button class="btn btn-ghost btn-sm add-set-btn" data-ex-index="${exIdx}">+ Add Set</button>
      </div>`;
  }

  function _ytWrap(videoId, exerciseName) {
    const thumb = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
    return `
      <div class="video-with-thumb">
        <img class="video-thumb-bg" src="${thumb}" alt="${escHtml(exerciseName)}" loading="lazy">
        <iframe
          class="wk-video-frame"
          src="https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&loop=1&playlist=${videoId}&controls=1&rel=0&modestbranding=1"
          allow="autoplay; encrypted-media"
          allowfullscreen
          title="${escHtml(exerciseName)}">
        </iframe>
      </div>`;
  }

  async function loadWorkoutVideo(exerciseName, exId = null) {
    const wrap = document.getElementById('wk-video-wrap');
    if (!wrap) return;

    // Custom media (user edit) — keyed by displayed name, always takes priority
    const custom = Storage.getCustomMediaFor(exerciseName);
    if (custom?.videoId) { wrap.innerHTML = _ytWrap(custom.videoId, exerciseName); return; }
    if (custom?.thumb)   { wrap.innerHTML = `<img class="wk-video-frame" src="${custom.thumb}" alt="${escHtml(exerciseName)}" loading="lazy">`; return; }

    // User-created custom exercise stores its own video/thumb on the exercise
    // object itself (wk_custom_exercises), not in wk_custom_media — check that too
    if (exId && String(exId).startsWith('custom_')) {
      const customEx = Storage.getCustomExercises().find(e => e.id === exId);
      if (customEx?.videoId) { wrap.innerHTML = _ytWrap(customEx.videoId, exerciseName); return; }
      if (customEx?.thumb)   { wrap.innerHTML = `<img class="wk-video-frame" src="${customEx.thumb}" alt="${escHtml(exerciseName)}" loading="lazy">`; return; }
    }

    // A pinned, hand-verified video wins over the community file, the GIF and any
    // live search. Checked on the row's own name, before the canonical-DB-name
    // swap below can rename it out of the pin map.
    const pinned = API.getPinnedVideoId(exerciseName);
    if (pinned) { if (!wrap.isConnected) return; wrap.innerHTML = _ytWrap(pinned, exerciseName); return; }

    // Resolve canonical DB name from exId so community/YouTube lookup matches the right exercise
    let lookupName = exerciseName;
    if (exId && !String(exId).startsWith('custom_')) {
      const dbEx = await API.getExercise(exId);
      if (dbEx) lookupName = dbEx.displayName;
    }

    // Community data (curated, cached after first fetch)
    const community = await API.getCommunityMeta(lookupName);
    if (!wrap.isConnected) return;
    if (community?.videoId)      { wrap.innerHTML = _ytWrap(community.videoId, exerciseName); return; }
    if (community?.thumbnailUrl) { wrap.innerHTML = `<img class="wk-video-frame" src="${community.thumbnailUrl}" alt="${escHtml(exerciseName)}" loading="lazy">`; return; }

    // GIF fallback — shows immediately while YouTube search runs
    const gifUrl = await API.getFitnessProgramerGif(lookupName);
    if (!wrap.isConnected) return;
    wrap.innerHTML = gifUrl
      ? `<img class="wk-video-frame" src="${gifUrl}" alt="${escHtml(exerciseName)}" loading="lazy">`
      : '<div class="wk-no-video">No video available</div>';

    // Race YouTube search vs 5 s timeout
    const _timedOut = Symbol();
    const videoId = await Promise.race([
      API.getYouTubeVideoId(lookupName),
      new Promise(res => setTimeout(() => res(_timedOut), 5000)),
    ]);
    if (!videoId || videoId === _timedOut) return;
    if (!wrap.isConnected) return;
    wrap.innerHTML = _ytWrap(videoId, exerciseName);
  }

  function progressRing(done, total) {
    const r = 18;
    const circ = 2 * Math.PI * r;
    const fill = total > 0 ? (done / total) * circ : 0;
    const color = done >= total ? 'var(--green)' : 'var(--accent)';
    return `
      <svg width="42" height="42" viewBox="0 0 42 42">
        <circle cx="21" cy="21" r="${r}" fill="none" stroke="var(--border)" stroke-width="3"/>
        <circle cx="21" cy="21" r="${r}" fill="none" stroke="${color}" stroke-width="3"
                stroke-dasharray="${fill} ${circ}" stroke-dashoffset="${circ / 4}"
                transform="rotate(-90 21 21)" style="transition:stroke-dasharray .3s"/>
        <text x="21" y="26" text-anchor="middle" fill="var(--text)" font-size="11" font-weight="700">
          ${done}/${total}
        </text>
      </svg>`;
  }

  // ── Set logging ───────────────────────────────────────────────────────────

  function logSet(exIdx, setIdx) {
    if (!log) return;
    const ex = log.exercises[exIdx];
    if (!ex) return;
    if (!ex.sets[setIdx]) ex.sets[setIdx] = {};

    // Pull values from inputs
    const weightInput = document.querySelector(
      `.set-input[data-ex-index="${exIdx}"][data-set-index="${setIdx}"][data-field="weight"]`);
    const repsInput = document.querySelector(
      `.set-input[data-ex-index="${exIdx}"][data-set-index="${setIdx}"][data-field="reps"]`);

    if (weightInput) ex.sets[setIdx].weight = +weightInput.value || +weightInput.placeholder || 0;
    if (repsInput)   ex.sets[setIdx].reps   = +repsInput.value   || +repsInput.placeholder   || ex.targetReps;
    if (ex.timed)    ex.sets[setIdx].seconds = Math.round(Timer.getSwElapsed() / 1000);

    ex.sets[setIdx].done = true;
    ex.sets[setIdx].timestamp = Date.now();
    Storage.saveLog(log);
    GithubSync.pushAll().catch(() => {});

    if (ex.timed) Timer.swReset();

    // Start rest countdown automatically (only if enabled in settings)
    if (Storage.getSettings().autoRest && ex.restSeconds > 0) {
      const done = ex.sets.filter(s => s?.done).length;
      if (done < ex.targetSets) Timer.startRest(ex.restSeconds);
    }

    render();
  }

  function undoSet(exIdx, setIdx) {
    if (!log) return;
    const ex = log.exercises[exIdx];
    if (ex?.sets[setIdx]) {
      ex.sets[setIdx].done = false;
      Storage.saveLog(log);
      GithubSync.pushAll().catch(() => {});
      render();
    }
  }

  // ── Previous log lookup ───────────────────────────────────────────────────

  function getPrevSet(exId, setIdx) {
    const curEx = log.exercises.find(e => e.exId === exId);
    const nameKey = curEx?.name?.toLowerCase() || null;
    // Gist sync merge appends remote logs out of order — sort newest-first explicitly
    const finished = Storage.getLogs()
      .filter(l => l.id !== log.id && l.finishedAt)
      .sort((a, b) => b.finishedAt - a.finishedAt);
    // Walk back to the most recent log containing this exercise, regardless of
    // routine — survives routine renames, re-imports, and skipped exercises.
    // Match by exId first; fall back to name for pre-migration logs.
    for (const l of finished) {
      const exLog = (exId ? l.exercises?.find(e => e.exId === exId) : null)
                 || (nameKey ? l.exercises?.find(e => e.name?.toLowerCase() === nameKey) : null);
      const doneSets = exLog?.sets?.filter(s => s?.done);
      if (!doneSets?.length) continue;
      return exLog.sets[setIdx]?.done
        ? exLog.sets[setIdx]
        : doneSets[Math.min(setIdx, doneSets.length - 1)];
    }
    return null;
  }

  // ── Finish + submit ───────────────────────────────────────────────────────

  function setupActions() {
    const btn = document.getElementById('btn-finish-workout');
    if (btn) {
      btn.replaceWith(btn.cloneNode(true)); // remove any prior listeners
      document.getElementById('btn-finish-workout').addEventListener('click', finishWorkout);
    }
  }

  async function finishWorkout() {
    if (!log) return;
    if (!confirm('Finish workout?')) return;

    log.finishedAt = Date.now();
    Storage.saveLog(log);
    GithubSync.pushAll().catch(() => {});

    showCompletionModal(log);
  }

  function showCompletionModal(finishedLog) {
    const durationMin = Math.round((finishedLog.finishedAt - finishedLog.startedAt) / 60000);
    const totalSets = finishedLog.exercises.reduce((n, ex) => n + ex.sets.filter(s => s?.done).length, 0);

    launchConfetti();

    const RATINGS = ['😴 Very Easy', '🙂 Easy', '💪 Moderate', '😤 Hard', '💀 Max Effort'];

    document.body.insertAdjacentHTML('beforeend', `
      <div class="completion-overlay" id="completion-modal">
        <div class="completion-card">
          <div class="completion-title">Bien joué! 🎉</div>
          <div class="completion-subtitle">Workout complete — great work!</div>
          <div class="completion-stats">
            <div class="completion-stat">
              <div class="completion-stat-val">${durationMin}</div>
              <div class="completion-stat-lbl">minutes</div>
            </div>
            <div class="completion-stat">
              <div class="completion-stat-val">${finishedLog.exercises.length}</div>
              <div class="completion-stat-lbl">exercises</div>
            </div>
            <div class="completion-stat">
              <div class="completion-stat-val">${totalSets}</div>
              <div class="completion-stat-lbl">sets done</div>
            </div>
          </div>
          <div class="rating-section">
            <div class="rating-label">How was the effort?</div>
            <div class="rating-emojis">
              <span>😴</span><span>🙂</span><span>💪</span><span>😤</span><span>💀</span>
            </div>
            <input type="range" class="rating-slider" id="completion-rating" min="1" max="5" value="3">
            <div class="rating-text" id="rating-text">${RATINGS[2]}</div>
          </div>
          <div class="notes-section">
            <label>Notes (optional)</label>
            <textarea class="notes-input" id="completion-notes" placeholder="How did it feel? Any PRs?"></textarea>
          </div>
          <button class="btn btn-primary full-w" id="completion-save">Save & Done</button>
        </div>
      </div>`);

    const slider = document.getElementById('completion-rating');
    const ratingText = document.getElementById('rating-text');
    slider.addEventListener('input', () => {
      ratingText.textContent = RATINGS[slider.value - 1];
    });

    document.getElementById('completion-save').addEventListener('click', async () => {
      finishedLog.rating = +slider.value;
      finishedLog.notes  = document.getElementById('completion-notes').value.trim();
      Storage.saveLog(finishedLog);
      GithubSync.pushLog(finishedLog);

      document.getElementById('completion-modal')?.remove();
      document.getElementById('confetti-wrap')?.remove();
      App.showView('log');
      Log.render();
      log = null;
    });
  }

  function launchConfetti() {
    const wrap = document.createElement('div');
    wrap.id = 'confetti-wrap';
    wrap.className = 'confetti-wrap';
    document.body.appendChild(wrap);

    const colors = ['#5b5ef4','#34c77b','#f4c25b','#f45b8d','#5bf4e8','#f4855b'];
    for (let i = 0; i < 90; i++) {
      const el = document.createElement('div');
      el.className = 'confetti-piece';
      el.style.cssText = [
        `left:${Math.random() * 100}%`,
        `background:${colors[Math.floor(Math.random() * colors.length)]}`,
        `animation-duration:${1.5 + Math.random() * 2}s`,
        `animation-delay:${Math.random() * 1.2}s`,
        `width:${6 + Math.random() * 8}px`,
        `height:${8 + Math.random() * 10}px`,
        `opacity:${0.7 + Math.random() * 0.3}`,
      ].join(';');
      wrap.appendChild(el);
    }
  }

  // ── Add exercise mid-workout ──────────────────────────────────────────────

  function addExercise(ex) {
    if (!log) return;
    const settings = Storage.getSettings();
    log.exercises.push({
      exId: ex.id,
      name: ex.displayName,
      targetSets: settings.defaultSets,
      targetReps: settings.defaultReps,
      restSeconds: settings.restSeconds,
      timed: false,
      sets: [],
    });
    Storage.saveLog(log);
    GithubSync.pushAll().catch(() => {});
    expanded = log.exercises.length - 1;
    render();
  }

  function isActive() { return !!log && !log.finishedAt; }

  // Force the expanded exercise's video to reload (e.g. after a media edit)
  function refreshVideo() {
    if (!isActive()) return;
    _lastVideoExIdx = null;
    _lastVideoName  = null;
    render();
  }

  return { start, resume, addExercise, isActive, refreshVideo };
})();
