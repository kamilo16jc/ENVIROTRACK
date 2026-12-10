// todayLocal() lives in storage.js (loaded first) — used across the app.

// ═══════════════════════════════════════════════
// FAIL MODAL
// ═══════════════════════════════════════════════
function openFailModal(id) {
  const h = GH().find(r=>r.id===id);
  if(!h) return;
  if (h.resultado && h.resultado !== 'Pending' && !canChangeResult()) { toast('This test already has a recorded result — only a Manager or Administrator can change it', 'error'); return; }
  FAILID=id; FAILRES=null;
  const tested = labTestsOf(h).map(k => LAB_TESTS[k].label).join(', ');
  document.getElementById('failInfo').innerHTML =
    '<strong>'+(h.sample ? 'Sample #'+esc(h.sample) : esc(h.location||'Site'))+'</strong> · '+esc(h.planta)+(h.retestNum ? ' · '+esc(h.retestNum) : '')+
    '<br>'+esc(h.area||'')+(h.location ? ' — '+esc(h.location) : '')+' · Zone '+esc(h.zone||'—')+' · Collected '+esc(h.fecha)+
    '<br>Tests ordered: <strong>'+esc(tested)+'</strong>';
  // Pre-fill with what is already on record (editing a result), else blank —
  // only the tests this record actually ordered.
  const prev = getLabResults(h) || {};
  LABRES = {}; labTestsOf(h).forEach(k => { if (prev[k]) LABRES[k] = JSON.parse(JSON.stringify(prev[k])); });
  document.getElementById('labResultRows').innerHTML = labModalRows(h);
  document.getElementById('failNotes').value = labParse(h.labNotes).notes;
  document.getElementById('failModal').classList.add('open');
  labRefresh();
}

// Changing a result already recorded (Negative / Positive): Manager / Administrator only (the rules enforce it too).
function canChangeResult() { return !!(typeof CU !== 'undefined' && CU && (CU.role === 'Manager' || (typeof isAdmin === 'function' && isAdmin(CU.email, CU.role)))); }

function closeFailModal() { document.getElementById('failModal').classList.remove('open'); FAILID=null; FAILRES=null; LABRES={}; }

function confirmResult() {
  if(!FAILID||!FAILRES) return;
  const hist=GH(), idx=hist.findIndex(r=>r.id===FAILID);
  if(idx<0) return;

  if(!labComplete(hist[idx])) { toast('Enter a result for every test','error'); return; }
  // Changing a result that was already recorded leaves a trace (who, when, why).
  const _before = recSnap(hist[idx]), _wasFinal = hist[idx].resultado && hist[idx].resultado !== 'Pending';
  let _why = '';
  if (_wasFinal) { _why = (prompt('This test already has a recorded result (' + hist[idx].resultado + '). Reason for changing it:') || '').trim(); if (!_why) { toast('A reason is required to change a recorded result', 'error'); return; } }
  applyLabResults(hist[idx], LABRES, document.getElementById('failNotes').value);
  if (_wasFinal) logRecordChange(hist[idx], 'result', _before, recSnap(hist[idx]), _why, { always: true });

  if(FAILRES==='Presumptive') {
    SH(hist);
    syncSafe(() => syncUpdateRecord(hist[idx]), 'update result');
    closeFailModal();
    searchHistory(); loadRetests(); refreshDashboard();
    toast((hist[idx].sample ? 'Sample #'+hist[idx].sample : 'Site')+' PRESUMPTIVE: '+hist[idx].failedPathogensLabel.replace(/ \(presumptive\)/g,'')+' — monitored until the lab confirms', 'info');
    return;
  }

  if(FAILRES==='Positive') {
    // A positive test — original OR a retest — escalates: it spawns its own
    // fresh round of 3 retests, unless it already spawned one.
    const alreadySpawned = hist.some(h => h.originalId === hist[idx].id && h.retestNum && !isVectorRec(h));
    if(!alreadySpawned) {
      SH(hist);
      syncSafe(() => syncUpdateRecord(hist[idx]), 'update result');
      closeFailModal();
      searchHistory(); loadRetests(); refreshDashboard();
      toast((isVectorRec(hist[idx]) ? hist[idx].retestNum+' site' : 'Sample #'+hist[idx].sample)+' POSITIVE ('+hist[idx].failedPathogensLabel+') — Schedule the 3 retests at this site', 'error');
      openRetestDateModal(hist[idx].id);
      return;
    }
  }

  SH(hist);
  syncSafe(() => syncUpdateRecord(hist[idx]), 'update result');
  closeFailModal();

  // If this is a retest that came back Negative, check whether all 3 are done
  if (FAILRES === 'Negative' && hist[idx].retestNum && hist[idx].originalId) {
    const origId     = hist[idx].originalId;
    // Closure = 3 negatives at the ORIGINAL site; vector samples never count.
    const allRetests = GH().filter(r => r.originalId === origId && r.retestNum && !isVectorRec(r));
    const allDone    = allRetests.length === 3 && allRetests.every(r => r.resultado === 'Negative');
    if (allDone) {
      searchHistory(); loadRetests(); refreshDashboard();
      toast('✅ Sample #'+hist[idx].sample+' — All 3 retests negative. Case fully closed.', 'success');
      return;
    }
  }

  searchHistory(); loadRetests(); refreshDashboard();
  const msg = FAILRES==='Positive'
    ? '❌ Sample #'+hist[idx].sample+' POSITIVE: '+hist[idx].failedPathogensLabel
    : '✅ Negative result recorded';
  toast(msg, FAILRES==='Positive'?'error':'success');
}

// ═══════════════════════════════════════════════
// RETESTS
// ═══════════════════════════════════════════════
// ── Durable lab-form status — keyed by the retest record's UNIQUE id ──
// NOT sample+retest#: that collides across rounds (round 2's "Retest #1" would
// inherit round 1's "sent" status). The record id is stable and survives the
// Records pull that overwrites cap_h.
const LAB_STATUS_KEY = 'cap_labsent';
function _labKey(rec) { return String(rec.id); }
function _labStore() { try { return JSON.parse(localStorage.getItem(LAB_STATUS_KEY) || '{}'); } catch (e) { return {}; } }
function setLabStatusFlag(rec, status) {
  const st = _labStore(); st[_labKey(rec)] = Object.assign({}, st[_labKey(rec)], { status: status, at: new Date().toISOString() });
  localStorage.setItem(LAB_STATUS_KEY, JSON.stringify(st)); if (typeof storeSaved === 'function') storeSaved(LAB_STATUS_KEY);
}
// The retest PDF was downloaded (shared across devices like the lab status).
function markRetestPdf(rec) {
  const st = _labStore(); st[_labKey(rec)] = Object.assign({}, st[_labKey(rec)], { pdfAt: new Date().toISOString(), pdfBy: (typeof CU !== 'undefined' && CU && CU.email) || '' });
  localStorage.setItem(LAB_STATUS_KEY, JSON.stringify(st)); if (typeof storeSaved === 'function') storeSaved(LAB_STATUS_KEY);
}
function retestPdfDone(rec) { const e = _labStore()[_labKey(rec)]; return !!(e && e.pdfAt); }
function getLabStatusFlag(rec) { const e = _labStore()[_labKey(rec)]; return e ? e.status : ''; }

// One-time migration: old flags were keyed building|sample|retest#. Move each to
// the OLDEST (lowest-id) matching retest — i.e. the earliest round — so a round
// that was already sent keeps its status while later rounds start clean.
function migrateLabStatusKeys() {
  if (localStorage.getItem('cap_labsent_mig') === '1') return;
  const hist = GH(); if (!hist.length) return;
  const st = _labStore(); let changed = false;
  const bldgOf = h => (typeof labBuilding === 'function') ? labBuilding(h.planta) : h.planta;
  Object.keys(st).forEach(key => {
    if (key.indexOf('|') < 0) return;                       // already id-based
    const parts = key.split('|'); const sample = parts[1], rn = parts[2], bldg = parts[0];
    const matches = hist.filter(h => h.retestNum &&
      String(h.sample) === String(sample) &&
      String(h.retestNum).replace(/[^0-9]/g, '') === rn && bldgOf(h) === bldg);
    if (matches.length) {
      const oldest = matches.reduce((a, b) => (a.id <= b.id ? a : b));
      if (!st[oldest.id]) st[oldest.id] = st[key];
    }
    delete st[key]; changed = true;
  });
  if (changed) { localStorage.setItem(LAB_STATUS_KEY, JSON.stringify(st)); if (typeof storeSaved === 'function') storeSaved(LAB_STATUS_KEY); }
  localStorage.setItem('cap_labsent_mig', '1');
}

// Retests currently being sent/filled (in-memory) → show a spinner on the row.
const _retestSending = new Set();

// Lab-form status for a retest: 'sent', 'filled', or 'none'. The durable per-id
// flag is authoritative. The Submissions log is only trusted when there's NO
// round ambiguity (a single retest with this sample+retest#) — otherwise an
// earlier round's submission would contaminate a newer round.
function retestLabStatus(rt) {
  const flag = getLabStatusFlag(rt);
  if (flag === 'sent') return 'sent';
  if (flag === 'filled') return 'filled';
  const rn   = String(rt.retestNum || '').replace(/[^0-9]/g, '');
  const bldg = (typeof labBuilding === 'function') ? labBuilding(rt.planta) : rt.planta;
  // Rounds of the same sample share sample+retest#, so also match the submission
  // on the retest DATE (collectionDate). Each round has different dates, so this
  // pins the submission to the exact physical retest — no cross-round contamination.
  const single = GH().filter(h => h.retestNum &&
    String(h.sample) === String(rt.sample) &&
    String(h.retestNum).replace(/[^0-9]/g, '') === rn &&
    ((typeof labBuilding === 'function') ? labBuilding(h.planta) : h.planta) === bldg).length <= 1;
  const subs = (typeof getSubmissions === 'function') ? getSubmissions() : [];
  const match = subs.find(s => s.type === 'Retest' &&
    String(s.sample) === String(rt.sample) &&
    String(s.retestNum) === rn &&
    (!s.building || s.building === bldg) &&
    (s.collectionDate ? s.collectionDate === rt.fecha : single));  // date pins the round; legacy (no date) only if unambiguous
  if (match && match.status === 'Scheduled') return 'scheduled';
  if (match && /sent/i.test(match.status)) return 'sent';
  if (match && match.status === 'Generated') return 'filled';
  return 'none';
}

function loadRetests() {
  migrateLabStatusKeys();               // one-time: old sample+retest# flags → per-id
  const hist     = GH();
  const resolved = GRV();
  const rids     = new Set(resolved.map(r => r.originalId));
  // Roots that already spawned retests (derived straight from Records). Used as
  // a safety net so a positive whose resolved anchor is missing does NOT
  // resurface as "Generate retests" and let the user create duplicate rounds.
  const rootsWithRetests = new Set(
    hist.filter(h => h.retestNum && h.originalId && !isVectorRec(h)).map(h => h.originalId)
  );

  // Original positives without retests generated yet
  // Any positive needs its own round of 3 retests: the original test, a
  // positive VECTOR site (a new positive location) and a positive retest
  // (escalation). Only from the SQF program start, so history from before
  // go-live (incl. imported lab reports) never resurfaces as an open case.
  const progStart = typeof SQF_PROGRAM_START !== 'undefined' ? SQF_PROGRAM_START : '';
  const pos = hist.filter(h =>
    h.resultado === 'Positive' && h.fecha >= progStart &&
    !rids.has(h.id) && !rootsWithRetests.has(h.id) && !siteRetestedAfter(h, hist)
  );

  // A round (retests sharing a root) is ACTIVE while it still has PENDING
  // retests AND none of its retests failed. A failed retest escalates to a
  // brand-new round, so its old round is no longer active.
  // Anchor list = the resolved "closedOnGenerate" entries, PLUS synthetic
  // anchors rebuilt from Records for any root that has retest children but lost
  // its resolved entry (e.g. a sync push that never landed). This keeps the
  // pending retests — and their Lab/Send buttons — visible from Records alone.
  const resolvedRootIds = new Set(resolved.map(r => r.originalId));
  const syntheticGroups = [...rootsWithRetests]
    .filter(id => !resolvedRootIds.has(id))
    .map(id => {
      const o = hist.find(h => h.id === id) || {};
      return {
        originalId: id, sample: o.sample, planta: o.planta,
        area: o.area || '', location: o.location || '',
        originalDate: o.fecha || '',
        notes: o.failedPathogensLabel ? 'Positive: ' + o.failedPathogensLabel : '',
        closedOnGenerate: true
      };
    });
  const closedGroups = [...resolved.filter(r => r.closedOnGenerate), ...syntheticGroups];
  const activeGroups = closedGroups.filter(r => {
    const myRetests = hist.filter(h => h.originalId === r.originalId && h.retestNum);
    // Active while it still has ANY pending retest — even if one already failed
    // (escalated). This keeps an escalated round's still-pending retests visible
    // as its OWN card, alongside the new round it spawned (they no longer
    // overwrite each other, and each keeps its own dates/sent status).
    return myRetests.length > 0 && myRetests.some(h => h.resultado === 'Pending');
  });

  // Presumptive results awaiting the lab's confirmation (monitored)
  const presumptive = hist.filter(labIsPresumptive);
  const totalActive = pos.length + activeGroups.length + presumptive.length;
  document.getElementById('retestActiveCount').textContent = totalActive;

  const listEl = document.getElementById('retestsList');
  if (totalActive === 0) {
    listEl.innerHTML = '<div class="rt-empty"><svg class="ln ico-inline" width="15" height="15" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg> No active retests</div>';
  } else {
    const cards = [];
    const canSend = canSendToLab(CU && CU.email);
    const today = todayLocal();
    const allPhotos = (typeof getPhotos === 'function') ? getPhotos() : [];

    // One retest / vector row (shared by both card types)
    const rowOf = rt => {
      const res = rt.resultado;
      const isVec = isVectorRec(rt);
      const isDone = res === 'Negative';
      const isPending = res === 'Pending';
      const nPhotos = allPhotos.filter(p => String(p.retestId) === String(rt.id)).length;
      const lab = retestLabStatus(rt);
      const pdfDone = retestPdfDone(rt), formDone = lab === 'sent' || lab === 'filled';
      // Three process dots: Lab form (filled or sent) → Result recorded → Passed.
      // Each turns green only once that step is complete.
      const _dot = (done, label) => '<span class="rt-step' + (done ? ' done' : '') + '" title="' + label + '"></span>';
      const resBadge = _dot(formDone, lab === 'sent' ? 'Lab form sent to the lab' : lab === 'filled' ? 'Lab form filled' : 'Lab form not done yet');
      const dueBadge = _dot(!isPending, 'Result recorded');
      const labBadge = _dot(res === 'Negative', 'Passed · retest complete');
      const check = isPending
        ? `<input type="checkbox" class="rt-check" data-id="${rt.id}" onchange="updateRetestBulkBar()" title="Select to bulk-confirm Negative">`
        : '<span style="width:16px;flex:none"></span>';
      return `<div class="rt-retest">
        ${check}
        <span class="rt-rn">${esc(rt.retestNum)}${isVec ? `<span class="rt-vec-site">${rt.sample ? '#' + rt.sample : esc(rt.location || '')} · Z${rt.zone || '?'}</span>` : ''}</span>
        ${isPending
          ? `<span class="rt-date rt-date-edit" onclick="openRescheduleModal(${rt.id})" title="Reschedule — change this retest's date"><svg class="ln" width="12" height="12" viewBox="0 0 24 24" style="vertical-align:-1px;margin-right:3px"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${rt.fecha}</span>`
          : `<span class="rt-date">${rt.fecha}</span>`}
        <span class="rt-status">${resBadge}${dueBadge}${labBadge}</span>
        <span class="rt-spacer"></span>
        <div class="rt-actions">
          ${isPending
            ? `<button class="rt-btn ico${pdfDone ? ' done' : ''}" onclick="exportRetestPDF(${rt.id})" title="${pdfDone ? 'Retest PDF downloaded — download again' : 'Download retest PDF'}"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></button>`
            : `<button class="rt-btn ico" onclick="openCompletedRetest(${rt.id})" title="Result confirmed — download this form from Completed Forms"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></button>`}
          <button class="rt-btn ico${nPhotos?' send done':''}" onclick="openPhotoModal(${rt.id},'${esc(rt.retestNum)} · Sample ${rt.sample}')" title="Evidence photos${nPhotos?' ('+nPhotos+')':''}"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>${nPhotos?'<span class="rt-count">'+nPhotos+'</span>':''}</button>
          ${_retestSending.has(rt.id)
            ? '<span style="display:inline-flex;align-items:center;gap:7px;font-size:11px;font-weight:600;color:var(--gray-500);padding:0 6px"><span class="rt-spin"></span>Sending…</span>'
            : `<button class="rt-btn ico${formDone ? ' done' : ''}" onclick="submitRetestLabForm(${rt.id},false)" title="${formDone ? 'Lab form ' + (lab === 'sent' ? 'sent' : 'filled') + ' — fill again' : 'Fill the lab form (no email)'}"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg></button>
          ${canSend?`<button class="rt-btn send ico ${lab==='sent'||lab==='scheduled'?'done':''}" onclick="submitRetestLabForm(${rt.id},true)" title="${lab==='sent'?'Sent to lab':lab==='scheduled'?'Scheduled for the lab (see Lab Submissions)':'Send to lab'}"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>`:''}
          ${!isDone?`<button class="rt-btn accent ico" onclick="openFailModal(${rt.id})" title="Record the lab result"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></button>`:''}`}
        </div>
      </div>`;
    };
    // Group P: presumptive results — monitored until the lab confirms
    presumptive.forEach(p => {
      cards.push(`<div class="rt-case">
        <div class="rt-case-head">
          <div>
            <span class="rt-sample">${p.sample ? 'Sample ' + p.sample : esc(p.location || 'Site')}</span><span class="rt-bldg">${esc(p.planta)}</span>
            <div class="rt-sub">${p.retestNum ? esc(p.retestNum) + ' · ' : ''}${esc(p.area||'')}${p.location?' · '+esc(p.location):''} · Collected ${p.fecha} · ${esc(p.failedPathogensLabel || 'Presumptive')}</div>
          </div>
          <span class="rt-tag" style="color:var(--yellow);background:var(--yellow-light)">Presumptive</span>
        </div>
        <div class="rt-retest">
          <span class="rt-rn" style="color:var(--gray-500);font-weight:500">Awaiting lab confirmation</span>
          <span class="rt-spacer"></span>
          <div class="rt-actions">
            <button class="rt-btn accent" onclick="openFailModal(${p.id})"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>Record confirmation</button>
          </div>
        </div>
      </div>`);
    });

    // Group A: positives that still need their retests scheduled
    pos.forEach(orig => {
      const pats = orig.failedPathogensLabel || [orig.ecoli?'E.Coli':'',orig.listeria?'Listeria':'',orig.salmonella?'Salmonella':'',orig.saureus?'S.Aureus':''].filter(Boolean).join(', ');
      const isVecSite = isVectorRec(orig);
      const vectors = hist.filter(h => h.originalId === orig.id && isVectorRec(h));
      cards.push(`<div class="rt-case">
        <div class="rt-case-head">
          <div>
            <span class="rt-sample">${orig.sample ? 'Sample ' + orig.sample : esc(orig.location || 'Vector site')}</span><span class="rt-bldg">${esc(orig.planta)}</span>
            <div class="rt-sub">${orig.retestNum ? esc(orig.retestNum) + (isVecSite ? ' site' : ' positive') + ' · ' : ''}${esc(orig.area||'')}${orig.location?' · '+esc(orig.location):''} · Positive ${orig.fecha}${pats?' · '+esc(pats):''}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px"><span class="rt-tag warn">Needs retests</span>${caseToolsHtml(orig.id, orig.planta, orig.sample)}</div>
        </div>
        <div class="rt-retest">
          <span class="rt-rn" style="color:var(--gray-500);font-weight:500">Retests not scheduled yet</span>
          <span class="rt-spacer"></span>
          <div class="rt-actions">
            <button class="rt-btn accent" onclick="openRetestDateModal(${orig.id})"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>Schedule retests</button>
          </div>
        </div>
        ${vectors.length ? '<div class="rt-vec-head">Vector sampling — source investigation (' + vectors.length + '/' + VECTOR_MAX + ')</div>' + vectors.map(rowOf).join('') : ''}
      </div>`);
    });

    // Group B: active retests (original already closed) — one card per case
    activeGroups.forEach(g => {
      const caseRecs = hist.filter(h => h.originalId === g.originalId && h.retestNum);
      if (!caseRecs.length) return;
      const _rn = h => parseInt(String(h.retestNum).replace(/\D/g, ''), 10) || 0;
      const retests = caseRecs.filter(h => !isVectorRec(h)).sort((a,b) => a.retestNum.localeCompare(b.retestNum));
      const vectors = caseRecs.filter(isVectorRec).sort((a,b) => _rn(a) - _rn(b));
      const orig = hist.find(h => h.id === g.originalId) || {};
      const pats = orig.failedPathogensLabel ||
        (g.notes || '').replace(/^Positive:\s*/, '').replace(/\.\s*3 retests.*/i, '').trim();

      const rowsHtml = retests.map(rowOf).join('') +
        (vectors.length ? '<div class="rt-vec-head">Vector sampling — source investigation (' + vectors.length + '/' + VECTOR_MAX + ')</div>' + vectors.map(rowOf).join('') : '');

      const pendingUnsent = caseRecs.filter(rt => rt.resultado === 'Pending' && retestLabStatus(rt) !== 'sent').length;
      const anyOverdue = caseRecs.some(rt => rt.resultado === 'Pending' && rt.fecha < today);
      const caseTag = anyOverdue
        ? '<span class="rt-tag" style="color:#fff;background:var(--red)">Overdue</span>'
        : '<span class="rt-tag warn">In follow-up</span>';
      const sendAllBtn = (canSend && pendingUnsent)
        ? `<button class="rt-btn send" onclick="sendAllCaseForms(${g.originalId})" title="Send all pending forms for this case"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>Send all (${pendingUnsent})</button>`
        : '';
      cards.push(`<div class="rt-case">
        <div class="rt-case-head">
          <div>
            <span class="rt-sample">Sample ${g.sample}</span><span class="rt-bldg">${esc(g.planta)}</span>
            <div class="rt-sub">${esc(g.area||'')}${g.location?' · '+esc(g.location):''} · Positive ${g.originalDate}${pats?' · '+esc(pats):''}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px">${caseTag}${caseToolsHtml(g.originalId, g.planta, g.sample)}${sendAllBtn}</div>
        </div>
        ${rowsHtml}
      </div>`);
    });

    listEl.innerHTML = cards.join('');
  }

  // Resolved / closed rounds: show any closed round that is no longer active,
  // labeling the outcome — all-negative (success) or escalated (a retest
  // failed, so a fresh round was generated from it).
  const roundState = r => {
    if (!r.closedOnGenerate) return { show:true, escalated:false };
    const my = hist.filter(h => h.originalId === r.originalId && h.retestNum);
    const hasPending   = my.some(h => h.resultado === 'Pending');
    const hasEscalated = my.some(h => h.resultado === 'Positive' && !isVectorRec(h));   // a positive vector opens its own case; it doesn't fail this round
    // Resolved only once NO retest is pending — consistent with activeGroups, so
    // a round is either active (has pending) or resolved (none), never both.
    return { show: !hasPending, escalated: hasEscalated };
  };
  const resolvedToShow = resolved.filter(r => roundState(r).show);
  const rTbody = document.getElementById('retestResolved');
  rTbody.innerHTML = resolvedToShow.length === 0
    ? '<tr><td colspan="8" style="text-align:center;color:var(--gray-500);padding:32px">No resolved retests</td></tr>'
    : [...resolvedToShow].reverse().map(r => {
        const esc_ = roundState(r).escalated;
        const outcome = esc_
          ? '<span style="color:var(--red);font-weight:600"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>Failed — new round generated</span>'
          : '<span style="color:var(--green);font-weight:600"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>'+(r.closedOnGenerate?'Retests all negative':'Negative / OK')+'</span>';
        return `<tr>
        <td style="font-weight:700">${esc(r.sample)}</td>
        <td><span class="badge badge-gray">${esc(r.planta)}</span></td>
        <td>${esc(r.area)}</td>
        <td style="font-size:12px">${esc(r.originalDate)}</td>
        <td style="font-size:12px">${esc(r.resolvedDate)}</td>
        <td style="text-align:center"><span class="badge ${esc_?'badge-red':'badge-green'}">${esc(r.retestNum||'—')}</span></td>
        <td>${outcome}</td>
        <td style="font-size:12px;color:var(--gray-500)">${r.notes||'—'}</td>
      </tr>`;
      }).join('');
}

// ── Bulk actions on the Retests view ─────────────────────────────
function updateRetestBulkBar() {
  const n = document.querySelectorAll('.rt-check:checked').length;
  const bar = document.getElementById('retestBulkBar');
  if (bar) bar.style.display = n > 0 ? 'flex' : 'none';
  const c = document.getElementById('retestBulkCount');
  if (c) c.textContent = n + ' selected';
}
function clearRetestSelection() {
  document.querySelectorAll('.rt-check:checked').forEach(c => { c.checked = false; });
  updateRetestBulkBar();
}
// Shared core: set the given record ids to Negative (today), sync each.
// Returns how many actually changed. Used by both Retests and Test History.
function _markRecordsNegative(ids) {
  const hist = GH(); const today = todayLocal(); const changed = [];
  let skipped = 0;
  ids.forEach(id => {
    const r = hist.find(x => x.id === id);
    // Not yet collected (future date) or presumptive (needs the per-test entry) → skip.
    if (r && r.resultado !== 'Negative' && (r.fecha > today || (typeof labIsPresumptive === 'function' && labIsPresumptive(r)))) { skipped++; return; }
    if (r && r.resultado !== 'Negative') {
      // Negative for every ordered test: "Negative" for pathogen screens,
      // "<10 CFU/sponge" for the E. coli / S. aureus counts.
      const _b = recSnap(r);
      applyLabResults(r, labDefaultNegative(r));
      r.resultDate = today;
      logRecordChange(r, 'bulkNegative', _b, recSnap(r), '');
      changed.push(r);
    }
  });
  if (skipped) toast(skipped + ' skipped — not collected yet or presumptive (enter those one by one)', 'info');
  if (!changed.length) return 0;
  SH(hist);
  changed.forEach(r => syncSafe(() => syncUpdateRecord(r), 'bulk negative'));
  if (typeof refreshDashboard === 'function') refreshDashboard();
  return changed.length;
}
// Mark every checked (pending) retest as Negative in one go.
function bulkMarkNegative() {
  const ids = [...document.querySelectorAll('.rt-check:checked')].map(c => +c.dataset.id);
  if (!ids.length) return;
  if (!confirm('Mark ' + ids.length + ' retest(s) as Negative?')) return;
  const n = _markRecordsNegative(ids);
  if (!n) return;
  clearRetestSelection();
  loadRetests();
  if (typeof searchHistory === 'function') searchHistory();
  toast(n + ' retest(s) marked Negative', 'success');
}
// Send every pending, not-yet-sent retest form of a case to the lab at once.
async function sendAllCaseForms(originalId) {
  const pend = GH().filter(r => r.originalId === originalId && r.retestNum &&
    r.resultado === 'Pending' && !['sent', 'scheduled'].includes(retestLabStatus(r)));
  if (!pend.length) { toast('No pending forms to send for this case', 'info'); return; }
  if (typeof _labBusy !== 'undefined' && _labBusy) { _labBusyMsg(); return; }
  const mail = await labSendDialog({ title: 'Send ' + pend.length + ' retest form(s) to the laboratory',
    info: 'Sample ' + esc(String(pend[0].sample || pend[0].location || '')) + ' · ' + pend.length + ' form(s), one e-mail each' });
  if (!mail) return;
  let ok = 0;
  _labBusy = true;   // one send at a time: no second click / other form while this runs
  try {
    for (const r of pend) {
      try { await submitRetestLabForm(r.id, true, { skipConfirm: true, silent: true, bulk: true, mail }); ok++; }
      catch (e) { console.error('[sendAll] failed for', r.id, e); }
    }
  } finally { _labBusy = false; }
  loadRetests();
  toast(ok + ' of ' + pend.length + ' form(s) ' + (mail.sendAt ? 'scheduled for ' + _fmtSendAt(mail.sendAt) : 'sent to the lab'), ok === pend.length ? 'success' : 'error');
}

// ── Retest evidence photos (QR → phone capture → SharePoint) ─────
let _photoRetestId = '', _photoLabel = '';
function openPhotoModal(retestId, label) {
  _photoRetestId = String(retestId);
  _photoLabel = label || ('Retest ' + retestId);
  document.getElementById('phTitle').textContent = _photoLabel;
  renderPhotoGrid();
  document.getElementById('photoModal').classList.add('open');
  buildPhotoQR();
  if (typeof syncPullPhotos === 'function')     // freshen in the background
    syncSafe(() => syncPullPhotos().then(renderPhotoGrid), 'pull photos');
}
function closePhotoModal() { document.getElementById('photoModal').classList.remove('open'); }
function showPhotoQR() {
  const b = document.getElementById('phQRBlock'); if (b) b.style.display = 'flex';
  const a = document.getElementById('phAddMore'); if (a) a.style.display = 'none';
}
// Photo timestamps come back from SharePoint as "MM/DD/YYYY HH:mm:ss" in UTC (no
// tz marker), so parse them as UTC and render in the viewer's local time.
function fmtPhotoDate(v) {
  if (!v) return '';
  let d;
  const m = String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +(m[6] || 0)));
  else d = new Date(v);
  if (isNaN(d)) return esc(String(v));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
         ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}
const _photoDataCache = {};   // fileName -> data URI (fetched via the flow)
function _photoB64(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  return r.content || r['$content'] || (r.body && r.body['$content']) || '';
}
// Load a photo THROUGH the flow (runs on the owner's connection) so it shows for
// everyone regardless of their SharePoint session/permissions. Falls back to the
// direct URL only if the content flow isn't wired yet.
async function loadPhotoInto(img, photo) {
  if (_photoDataCache[photo.fileName]) { img.src = _photoDataCache[photo.fileName]; return; }
  try {
    const r = await _spPost('photoContent', { fileName: photo.fileName });
    const b64 = _photoB64(r);
    if (b64) { const uri = 'data:image/jpeg;base64,' + b64; _photoDataCache[photo.fileName] = uri; img.src = uri; return; }
  } catch (e) { /* flow not ready → fall back below */ }
  if (photo.fileUrl) img.src = photo.fileUrl;
}
function renderPhotoGrid() {
  const grid = document.getElementById('phGrid'); if (!grid) return;
  const photos = ((typeof getPhotos === 'function') ? getPhotos() : []).filter(p => String(p.retestId) === _photoRetestId);
  const qrBlock = document.getElementById('phQRBlock');
  const addMore = document.getElementById('phAddMore');
  if (!photos.length) {
    grid.innerHTML = '<div style="grid-column:1/-1;color:var(--gray-400);font-size:13px;padding:16px 0">No photos yet — scan the QR to add one.</div>';
    // No photos → show the QR to capture the first one, hide the "add another" row.
    if (qrBlock) qrBlock.style.display = 'flex';
    if (addMore) addMore.style.display = 'none';
    return;
  }
  // Photos already attached → hide the QR, offer a compact "add another / refresh" row.
  if (qrBlock) qrBlock.style.display = 'none';
  if (addMore) addMore.style.display = 'flex';
  grid.innerHTML = photos.map((p, i) =>
    '<div title="' + esc(p.label || p.fileName) + '" onclick="openPhotoLightbox(' + i + ')" style="cursor:zoom-in;border:1px solid var(--gray-200);border-radius:8px;overflow:hidden;background:var(--gray-100)">' +
    '<img data-idx="' + i + '" alt="photo" style="width:100%;height:96px;object-fit:cover;display:block;background:var(--gray-100)">' +
    '<span style="display:block;font-size:10px;color:var(--gray-500);padding:4px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(fmtPhotoDate(p.uploadedAt)) + '</span></div>'
  ).join('');
  _photoGridPhotos = photos;
  [...grid.querySelectorAll('img[data-idx]')].forEach(img => loadPhotoInto(img, photos[+img.dataset.idx]));
}
let _photoGridPhotos = [];
function openPhotoLightbox(i) {
  const p = _photoGridPhotos[i]; if (!p) return;
  const lb = document.getElementById('photoLightbox'); const img = document.getElementById('plbImg');
  img.src = _photoDataCache[p.fileName] || p.fileUrl || '';
  document.getElementById('plbCap').textContent = (p.label || p.fileName) + (p.uploadedAt ? ' · ' + fmtPhotoDate(p.uploadedAt) : '');
  lb.classList.add('open');
}
function closePhotoLightbox() { document.getElementById('photoLightbox').classList.remove('open'); }

// ── Reschedule a retest (change its scheduled date) ───────────────
let RESCHED_ID = null;
function openRescheduleModal(id) {
  const _rr = document.getElementById('rescheduleReason'); if (_rr) _rr.value = '';
  const rec = GH().find(r => r.id === id);
  if (!rec) return;
  RESCHED_ID = id;
  document.getElementById('rescheduleInfo').innerHTML =
    '<strong>' + esc(rec.retestNum || 'Retest') + '</strong> · Sample ' + rec.sample + ' — ' + esc(rec.planta) +
    '<br><span style="color:var(--gray-500)">Current date:</span> <strong>' + rec.fecha + '</strong>';
  const inp = document.getElementById('rescheduleDate');
  inp.value = rec.fecha;
  document.getElementById('rescheduleModal').classList.add('open');
  setTimeout(() => inp.focus(), 50);
}
function closeRescheduleModal() {
  document.getElementById('rescheduleModal').classList.remove('open');
  RESCHED_ID = null;
}
function confirmReschedule() {
  if (RESCHED_ID == null) return;
  const newDate = document.getElementById('rescheduleDate').value;
  if (!newDate) { toast('Choose a date', 'error'); return; }
  const hist = GH(), rec = hist.find(r => r.id === RESCHED_ID);
  if (!rec) { closeRescheduleModal(); return; }
  if (newDate === rec.fecha) { closeRescheduleModal(); return; }
  const why = ((document.getElementById('rescheduleReason') || {}).value || '').trim();
  if (!why) { toast('Enter the reason for moving the retest', 'error'); return; }
  const old = rec.fecha, _before = recSnap(rec);
  rec.fecha = newDate;
  SH(hist);
  logRecordChange(rec, 'reschedule', _before, recSnap(rec), why, { recordDate: old });
  // Mirror to SharePoint (the recordsUpdate flow must map `fecha`→Date, else the
  // next pull would revert it — same pattern as resultDate).
  syncSafe(() => syncUpdateRecord(rec), 'reschedule retest');
  closeRescheduleModal();
  loadRetests();
  if (typeof searchHistory === 'function') searchHistory();
  if (typeof refreshDashboard === 'function') refreshDashboard();
  toast('Retest moved from ' + old + ' to ' + newDate, 'success');
}
function buildPhotoQR() {
  const box = document.getElementById('phQR'); if (!box) return;
  box.innerHTML = 'Loading QR…';
  // Mint a fresh short-lived token for THIS retest → the QR expires (~15 min) and
  // only a signed-in user can produce one. capture.html sends it with the upload.
  Promise.all([
    (typeof getPhotoUploadUrl === 'function') ? getPhotoUploadUrl() : Promise.resolve(''),
    _spPost('photoToken', { retestId: _photoRetestId }).then(r => (r && r.token) || '').catch(() => '')
  ]).then(([url, token]) => {
    if (!url || !token) { box.innerHTML = '<span style="padding:10px;text-align:center">Upload unavailable</span>'; return; }
    const base = location.origin + location.pathname.replace(/[^/]*$/, '');   // app folder (…/ENVIROTRACK/)
    const capture = base + 'capture.html?url=' + encodeURIComponent(url) +
      '&ref=' + encodeURIComponent(_photoRetestId) + '&label=' + encodeURIComponent(_photoLabel) +
      '&token=' + encodeURIComponent(token);
    box.innerHTML = '';
    try { new QRCode(box, { text: capture, width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M }); }
    catch (e) { box.innerHTML = '<span style="padding:10px">QR library not loaded</span>'; }
  }).catch(() => { box.innerHTML = '<span style="padding:10px">Could not load QR</span>'; });
}
function refreshRetestPhotos() {
  if (typeof syncPullPhotos !== 'function') return;
  syncSafe(() => syncPullPhotos().then(() => {
    renderPhotoGrid();
    if (typeof loadRetests === 'function') loadRetests();
    if (typeof toast === 'function') toast('Photos refreshed', 'success');
  }), 'pull photos');
}

function openRetestOkModal(id) {
  const hist=GH(), h=hist.find(r=>r.id===id);
  if(!h) return;
  OKID=id;
  const retests=hist.filter(r=>r.sample==h.sample&&r.planta===h.planta&&r.retestNum);
  const last=retests[retests.length-1];
  document.getElementById('retestOkInfo').innerHTML='<strong>Sample #'+h.sample+'</strong> — '+esc(h.planta)+'<br><strong>Area:</strong> '+esc(h.area)+'<br><strong>Positive date:</strong> '+h.fecha+'<br><strong>Last retest:</strong> '+(last?last.retestNum+' ('+last.fecha+')':'—');
  document.getElementById('retestOkNotes').value='';
  document.getElementById('retestOkModal').classList.add('open');
}

function closeRetestOkModal() { document.getElementById('retestOkModal').classList.remove('open'); OKID=null; }

function confirmRetestOk() {
  if(!OKID) return;
  const hist=GH(), h=hist.find(r=>r.id===OKID);
  if(!h) return;
  const notes=document.getElementById('retestOkNotes').value.trim();
  const resolved=GRV();
  const retests=hist.filter(r=>r.sample==h.sample&&r.planta===h.planta&&r.retestNum);
  const last=retests[retests.length-1];
  const resolvedEntry={originalId:h.id,sample:h.sample,planta:h.planta,area:h.area,location:h.location,originalDate:h.fecha,resolvedDate:todayLocal(),retestNum:last?last.retestNum:'—',notes};
  resolved.push(resolvedEntry);
  SRV(resolved);
  syncSafe(() => syncPushResolved([resolvedEntry]), 'push resolved ok');
  closeRetestOkModal();
  loadRetests(); refreshDashboard();
  toast('Sample #'+h.sample+' resolved','success');
}

// ═══════════════════════════════════════════════
// RETEST DATE MODAL
// ═══════════════════════════════════════════════
let RDID = null; // retest date target original ID

function getNextWeekday(date) {
  // If date is Saturday (6) → move to Monday (+2)
  // If date is Sunday (0) → move to Monday (+1)
  const d = new Date(date);
  const day = d.getDay();
  if(day === 6) d.setDate(d.getDate() + 2);
  if(day === 0) d.setDate(d.getDate() + 1);
  return d;
}

function addWorkday(date, days) {
  // Add N working days (skip weekends)
  const d = new Date(date);
  let added = 0;
  while(added < days) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if(day !== 0 && day !== 6) added++;
  }
  return d;
}

function openRetestDateModal(origId) {
  const hist = GH();
  const h = hist.find(r => r.id === origId);
  if(!h) return;
  RDID = origId;

  document.getElementById('retestDateInfo').innerHTML =
    '<strong>Sample #'+esc(h.sample)+'</strong> — '+esc(h.planta)+
    '<br><strong>Area:</strong> '+esc(h.area)+
    '<br><strong>Positive result:</strong> '+esc(h.fecha);

  // Default start date: next weekday from today
  const defaultStart = getNextWeekday(new Date());
  // If today is Mon-Wed, suggest tomorrow; Thu/Fri suggest Monday
  const today = new Date();
  const todayDay = today.getDay();
  let suggestedStart;
  if(todayDay >= 4) { // Thursday or Friday
    // Next Monday
    suggestedStart = new Date(today);
    suggestedStart.setDate(today.getDate() + (8 - todayDay));
  } else {
    // Next weekday
    suggestedStart = addWorkday(today, 1);
  }

  const dateInput = document.getElementById('retestStartDate');
  dateInput.value = todayLocal(suggestedStart);
  updateRetestPreview();
  document.getElementById('retestDateModal').classList.add('open');
  dateInput.addEventListener('input', updateRetestPreview);
}

function updateRetestPreview() {
  const val = document.getElementById('retestStartDate').value;
  if(!val) { document.getElementById('retestPreview').textContent = ''; return; }
  const start = new Date(val + 'T12:00:00');
  const day = start.getDay();
  let warning = '';
  if(day === 0 || day === 6) {
    warning = 'The selected date is a weekend. It will move automatically to Monday.';
  }
  const d1 = getNextWeekday(start);
  const d2 = addWorkday(d1, 1);
  const d3 = addWorkday(d2, 1);
  const fmt = d => d.toLocaleDateString('en-US', {weekday:'short', month:'short', day:'numeric'});
  document.getElementById('retestPreview').innerHTML =
    (warning ? '<p style="color:var(--yellow);font-weight:600;margin-bottom:6px">'+warning+'</p>' : '') +
    '<svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><strong>Retest #1:</strong> '+fmt(d1)+'<br>' +
    '<svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><strong>Retest #2:</strong> '+fmt(d2)+'<br>' +
    '<svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><strong>Retest #3:</strong> '+fmt(d3);
}

function closeRetestDateModal() {
  document.getElementById('retestDateModal').classList.remove('open');
  RDID = null;
  const dateInput = document.getElementById('retestStartDate');
  dateInput.removeEventListener('input', updateRetestPreview);
}

function confirmRetestDates() {
  const val = document.getElementById('retestStartDate').value;
  if(!val) { toast('Select a start date', 'error'); return; }

  const hist = GH();
  const origIdx = hist.findIndex(r => r.id === RDID);
  if(origIdx < 0) return;
  const orig = hist[origIdx];
  // One round at a time: never schedule a second round on top of pending retests.
  if (hist.some(h => h.originalId === orig.id && h.retestNum && !isVectorRec(h) && h.resultado === 'Pending')) {
    toast('This positive already has retests pending', 'error'); closeRetestDateModal(); return;
  }

  // Calculate 3 consecutive workdays
  const start = new Date(val + 'T12:00:00');
  const d1 = getNextWeekday(start);
  const d2 = addWorkday(d1, 1);
  const d3 = addWorkday(d2, 1);
  const dates = [d1, d2, d3];

  // Retest ONLY the pathogen(s) that actually failed — not every pathogen
  // that was originally tested. Falls back to the original flags if no
  // specific failure was recorded (legacy data).
  const failed = Array.isArray(orig.failedPathogens) ? orig.failedPathogens : [];
  const onlyFailed = failed.length ? {
    ecoli:      failed.includes('ecoli')      ? 1 : 0,
    listeria:   failed.includes('listeria')   ? 1 : 0,
    salmonella: failed.includes('salmonella') ? 1 : 0,
    saureus:    failed.includes('saureus')    ? 1 : 0
  } : {};

  let nextId = Math.max(...hist.map(h => h.id)) + 1;
  const newRetests = dates.map((d, i) => ({
      ...orig,
      ...onlyFailed,
      id: nextId++,
      fecha: todayLocal(d),
      resultado: 'Pending',
      retestNum: 'Retest #'+(i+1),
      location: orig.location,
      labNotes: '',
      isRetest: true,
      originalId: orig.id,
      scheduled: true,
      // fresh pending tests — clear any failure data inherited from the parent
      failedPathogens: undefined,
      failedPathogensLabel: undefined,
      labResults: undefined,
      resultDate: undefined
  }));
  hist.push(...newRetests);
  SH(hist);
  syncSafe(() => syncPushRecords(newRetests), 'push retests');

  // Close the original IMMEDIATELY — retests are independent cases
  const resolved = GRV();
  if (!resolved.some(r => r.originalId === orig.id)) {
    const resolvedEntry = {
      originalId:       orig.id,
      sample:           orig.sample,
      planta:           orig.planta,
      area:             orig.area,
      location:         orig.location,
      originalDate:    orig.fecha,
      resolvedDate:     todayLocal(),
      retestNum:        '—',
      notes:            'Positive: '+(orig.failedPathogensLabel||'—')+'. 3 retests scheduled.',
      closedOnGenerate: true
    };
    resolved.push(resolvedEntry);
    SRV(resolved);
    syncSafe(() => syncPushResolved([resolvedEntry]), 'push resolved');
  }

  closeRetestDateModal();
  loadRetests(); searchHistory(); refreshDashboard();
  toast('✅ 3 retests scheduled for Sample #'+orig.sample+' — Original case closed.', 'success');
}