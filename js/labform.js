// ═══════════════════════════════════════════════════════════════
// LAB FORM — builds lab-submission rows (ONE ROW PER PATHOGEN) and
// the exact file names. The rows are sent to a flow that fills the
// LAB_TEMPLATE (Office Script) and saves it to SharePoint.
// ═══════════════════════════════════════════════════════════════

const LAB_PATS = ['ecoli', 'listeria', 'salmonella', 'saureus'];

// Building name as it must appear on the lab form / file names.
// The East building is "1931E" in the app but "1931" on the lab form.
function labBuilding(dept) { return dept === '1931E' ? '1931' : dept; }

// Normal (generator) lab form → one row per tested pathogen, per sample.
function labRowsNormal(tests) {
  const rows = [];
  tests.forEach(t => LAB_PATS.forEach(p => {
    if (t[p]) rows.push({ zone: t.zone, site: String(t.sample), pathogen: p });
  }));
  return rows;
}

// Retest / vector lab form → one row per FAILED pathogen; site = "<sample> (Retest N)"
// or "<sample|location> (Vector N)". kind defaults to 'Retest'.
function labRowsRetest(rec, retestNum, kind) {
  const failed = (Array.isArray(rec.failedPathogens) && rec.failedPathogens.length)
    ? rec.failedPathogens
    : LAB_PATS.filter(p => rec[p]);
  const where = rec.sample ? String(rec.sample) : (rec.location || 'Vector site');
  return failed.map(p => ({
    zone: rec.zone,
    site: where + ' (' + (kind || 'Retest') + ' ' + retestNum + ')',
    pathogen: p
  }));
}
// 'Vector' for vector-sampling records, 'Retest' otherwise.
function labKindOf(rec) { return (typeof isVectorRec === 'function' && isVectorRec(rec)) ? 'Vector' : 'Retest'; }

// ── File names ────────────────────────────────────────────────
function _p2(n) { return String(n).padStart(2, '0'); }
function _mmddyyyy(date) {
  const d = new Date(date + 'T12:00:00');
  return _p2(d.getMonth() + 1) + _p2(d.getDate()) + d.getFullYear();
}
function _stamp(dt) {
  dt = dt || new Date();
  return dt.getFullYear() + '-' + _p2(dt.getMonth() + 1) + '-' + _p2(dt.getDate()) +
         ' ' + _p2(dt.getHours()) + '-' + _p2(dt.getMinutes());
}

// Submission_1945_05202026
function nameSubmission(dept, date)   { return 'Submission_' + labBuilding(dept) + '_' + _mmddyyyy(date); }
// Swabs_1945_05152026
function namePdfGenerator(dept, date) { return 'Swabs_' + labBuilding(dept) + '_' + _mmddyyyy(date); }
// Retest PDF name: "Retest #N - <bldg> (sample #) - YYYY-MM-DD HH-MM".
// Same date format as the submission form (so the file-organizing automation
// parses the month and files it), carries the retest number + sample for
// pairing/uniqueness. (date param unused — stamp generated like the form.)
function namePdfRetest(dept, date, sample, retestNum, kind) {
  return (kind || 'Retest') + ' #' + retestNum + ' - ' + labBuilding(dept) +
         ' (sample ' + sample + ') - ' + _stamp(new Date());
}
// Submission Form Retest #1 - 1945 (sample 423) - 2026-07-08 17-05
// (vector samples: "Submission Form Vector #1 - …")
function nameSubmissionRetest(retestNum, dept, sample, kind) {
  return 'Submission Form ' + (kind || 'Retest') + ' #' + retestNum + ' - ' + labBuilding(dept) +
         ' (sample ' + sample + ') - ' + _stamp(new Date());
}

// ── Payloads sent to the fill/save flow ───────────────────────
function labPayloadNormal(dept, date, tests) {
  return {
    type: 'normal', building: labBuilding(dept), collectionDate: date,
    fileName: nameSubmission(dept, date), rows: labRowsNormal(tests)
  };
}
function labPayloadRetest(rec, retestNum, kind) {
  return {
    type: 'retest', building: labBuilding(rec.planta), collectionDate: rec.fecha,
    fileName: nameSubmissionRetest(retestNum, rec.planta, rec.sample, kind),
    rows: labRowsRetest(rec, retestNum, kind)
  };
}

// ── The e-mail to the lab: subject, pickup day, send time ─────
// The server builds the e-mail body (functions/labemail.js) right before it goes;
// the app only picks the subject, the pickup day and when to send.
function _mdy(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.slice(5, 7) + '/' + d.slice(8, 10) + '/' + d.slice(0, 4) : ''; }
function _addDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return todayLocal(d); }
function _plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
// Same default subject as the server (functions/labemail.js defaultSubject).
function labEmailSubject(p, kind, round, pickup) {
  const samples = [...new Set(p.rows.map(r => r.site))];
  const pick = pickup ? ' · Pickup ' + _mdy(pickup) : '';
  if (kind) {
    const first = String(samples[0] || '').replace(/\s*\([^)]*\)\s*$/, '');
    return kind + ' #' + round + ' · Caputo Cheese Bldg ' + p.building + ' · Sample ' + first + ' · ' + _mdy(p.collectionDate) + pick;
  }
  return 'Sample submission · Caputo Cheese Bldg ' + p.building + ' · ' + _mdy(p.collectionDate) + ' · ' +
    _plural(samples.length, 'sample', 'samples') + ' / ' + _plural(p.rows.length, 'test', 'tests') + pick;
}

// Send dialog. o = { title, info (html), subjectFor(pickup) | null when several forms }.
// Resolves { subject, pickupDate, sendAt (ms, 0 = now) } or null (cancelled).
function labSendDialog(o) {
  const $ = id => document.getElementById(id);
  const m = $('labSendModal');
  if (!m) return Promise.resolve(confirm(o.title + '?') ? { subject: '', pickupDate: '', sendAt: 0 } : null);
  $('lsTitle').textContent = o.title;
  $('lsInfo').innerHTML = o.info || '';
  const multi = !o.subjectFor;
  $('lsSubjectWrap').style.display = multi ? 'none' : '';
  $('lsMultiNote').style.display = multi ? '' : 'none';
  $('lsPickup').value = _addDays(1);
  $('lsWhen').value = 'now';
  $('lsDate').value = _addDays(1);
  $('lsTime').value = '07:00';
  let edited = false;
  const subj = $('lsSubject');
  const fillSubject = () => { if (!multi && !edited) subj.value = o.subjectFor($('lsPickup').value); };
  const showWhen = () => {
    const later = $('lsWhen').value === 'later';
    $('lsLaterWrap').style.display = later ? 'flex' : 'none';
    $('lsLaterNote').style.display = later ? '' : 'none';
    $('lsOk').textContent = later ? 'Schedule' : 'Send';
  };
  fillSubject(); showWhen();
  subj.oninput = () => { edited = true; };
  $('lsPickup').onchange = fillSubject;
  $('lsWhen').onchange = showWhen;
  m.classList.add('open');
  return new Promise(resolve => {
    const done = v => { m.classList.remove('open'); $('lsOk').onclick = $('lsCancel').onclick = null; resolve(v); };
    $('lsCancel').onclick = () => done(null);
    $('lsOk').onclick = () => {
      let sendAt = 0;
      if ($('lsWhen').value === 'later') {
        const t = new Date($('lsDate').value + 'T' + ($('lsTime').value || '07:00'));
        if (isNaN(t) || t.getTime() < Date.now() + 2 * 60000) { toast('Pick a time at least a few minutes from now', 'error'); return; }
        if (t.getTime() > Date.now() + 30 * 86400000) { toast('Pick a time within the next 30 days', 'error'); return; }
        sendAt = t.getTime();
      }
      done({ subject: multi ? '' : subj.value.trim(), pickupDate: $('lsPickup').value || '', sendAt });
    };
  });
}
function _fmtSendAt(ms) {
  return new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
// Details only the e-mail uses (collection time, who collected, the original positive).
function labEmailInfoNormal(tests) {
  const first = k => (tests.find(t => t[k]) || {})[k] || '';
  const el = id => (document.getElementById(id) || {}).value || '';
  return { collectedTime: first('collTime') || el('genCollTime'), collectedBy: first('by') || el('genCollectedBy') };
}
function labEmailInfoRetest(rec) {
  const orig = rec.originalId != null ? GH().find(h => h.id === rec.originalId) : null;
  return { collectedTime: rec.collTime || '', collectedBy: rec.by || '',
    originalDate: orig ? orig.fecha : '', originalResult: orig && typeof labPositiveText === 'function' ? labPositiveText(orig) : '' };
}
function _labMailFields(mail, info) {
  return mail ? { emailSubject: mail.subject || '', pickupDate: mail.pickupDate || '', sendAt: mail.sendAt || 0, emailInfo: info } : {};
}
function _labDoneMsg(res, sendToLab, what) {
  if (res && res.scheduled) return 'Scheduled: the ' + what + ' goes to the laboratory ' + _fmtSendAt(res.sendAt) + '. You can close the app.';
  if (res && res.queued) return _labQueuedMsg(res, sendToLab);
  const W = what.charAt(0).toUpperCase() + what.slice(1);
  return W + (sendToLab ? ' sent to the laboratory' : ' filled and archived');
}

// ── Who can "Send to Lab" (email is tied to Julian's config) ──
// Who may email the lab: private/appConfig.labSenders (not in the public repo).
function canSendToLab(email) { const l = (typeof appConfig === 'function' ? appConfig().labSenders : null) || []; return l.map(x => String(x).toLowerCase()).includes((email || '').toLowerCase()); }

// ── Submit the normal (generator) lab form ────────────────────
// sendToLab=false → only fill + archive (FOLDER PROVISIONAL).
// sendToLab=true  → also drop a copy in PENDING AUTOMATION (fires the email).
// ── Duplicate guard ─────────────────────────────────────────────
// One lab form at a time (a second click while the first is on its way used to
// run the flow twice), and a warning when the same form was already filled or
// sent (from the Submissions log, shared by every device).
let _labBusy = false;
function _labBusyMsg() { toast('A lab form is already being processed — wait a moment', 'info'); }
function _subWho(s)  { return s.submittedByName || s.submittedByEmail || 'someone'; }
function _subWhen(s) {
  const d = new Date(s.submittedAt);
  return isNaN(d) ? (s.submittedAt || 'earlier') : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function _labPrior(match) {
  return ((typeof getSubmissions === 'function') ? getSubmissions() : []).filter(match)
    .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
}
// true = go ahead. Filled before and now sending = the normal path (no warning).
function _labRepeatOK(prior, sendToLab, what) {
  if (!prior.length) return true;
  const sched = prior.find(s => s.status === 'Scheduled');
  if (sched) return confirm(what + ' is already SCHEDULED to go to the lab' + (sched.sendAt ? ' on ' + _fmtSendAt(Date.parse(sched.sendAt)) : '') + ' (by ' + _subWho(sched) + ').\n\n' +
    'You can cancel it or change its time in Lab Submissions. Continue anyway?');
  const sent = prior.find(s => /sent/i.test(s.status || ''));
  if (sent) return confirm(what + ' was already SENT to the lab on ' + _subWhen(sent) + ' by ' + _subWho(sent) + '.\n\n' +
    (sendToLab ? 'Sending it again emails the laboratory a second time.' : 'Filling it again creates a duplicate file.') + ' Continue anyway?');
  if (!sendToLab) return confirm(what + ' was already filled on ' + _subWhen(prior[0]) + ' by ' + _subWho(prior[0]) + '.\n\nFill it again? This creates a duplicate file.');
  return true;
}

async function submitLabForm(sendToLab) {
  if (!TESTS || !TESTS.length) { toast('Generate tests first', 'error'); return; }
  const planta = document.getElementById('genPlant').value;
  const fecha  = document.getElementById('genDate').value || todayLocal();
  return submitLabFormFor(planta, fecha, TESTS, sendToLab, document.getElementById(sendToLab ? 'btnLabSend' : 'btnLabFill'));
}
async function submitLabFormFor(planta, fecha, tests, sendToLab, btn) {
  if (_labBusy) { _labBusyMsg(); return; }
  _labBusy = true;
  try { await _submitLabForm(planta, fecha, tests, sendToLab, btn); } finally { _labBusy = false; }
}
async function _submitLabForm(planta, fecha, tests, sendToLab, btn) {
  const p = labPayloadNormal(planta, fecha, tests);
  if (!p.rows.length) { toast('The tests have no pathogens selected', 'error'); return; }
  const prior = _labPrior(s => s.type !== 'Retest' && s.fileName === p.fileName);
  if (!_labRepeatOK(prior, sendToLab, 'The ' + p.building + ' lab form of ' + fecha)) return;
  let mail = null;
  if (sendToLab) {
    const nS = new Set(p.rows.map(r => r.site)).size;
    mail = await labSendDialog({ title: 'Send to laboratory',
      info: '<strong>Building ' + esc(p.building) + '</strong> · collected ' + esc(_mdy(p.collectionDate)) + ' · ' + _plural(nS, 'sample', 'samples') + ' · ' + _plural(p.rows.length, 'test', 'tests'),
      subjectFor: pk => labEmailSubject(p, '', '', pk) });
    if (!mail) return;
  }

  // Fill the lab template client-side (ExcelJS) → the flow only saves + emails it
  // (no throttled Office Scripts). Falls back to rowsJson if the fill fails.
  let contentBase64 = '';
  try { contentBase64 = await buildLabFormB64(p.building, p.collectionDate, p.rows); }
  catch (e) { console.warn('[labform] client fill failed, sending rows only:', e); }
  const body = Object.assign(
    { fileName: p.fileName, building: p.building, collectionDate: p.collectionDate,
      rowsJson: JSON.stringify(p.rows), contentBase64: contentBase64, sendToLab: !!sendToLab },
    submissionMeta('Generator', String(tests.map(t => t.sample).join(', ')), '', sendToLab),
    _labMailFields(mail, labEmailInfoNormal(tests))
  );
  try {
    if (btn) btn.disabled = true;   // icon-only: dim while busy, keep the icon
    toast(mail && mail.sendAt ? 'Scheduling…' : sendToLab ? 'Sending to lab…' : 'Filling lab form…', 'info');
    const res = await _spPost('labform', body);
    if (res && res.duplicate) { toast('This form was just submitted — it was not sent again', 'info'); return; }
    toast(_labDoneMsg(res, sendToLab, 'lab form'), 'success');
    if (btn) btn.classList.add('done');   // turn the icon green
    if (typeof refreshSubmissions === 'function') refreshSubmissions();
  } catch (e) {
    console.error('[labform] submit failed:', e);
    toast('Could not generate the lab form', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ── Save a generated PDF (jsPDF doc) to SharePoint (FOLDER PROVISIONAL) ──
async function savePdfToSharePoint(fileName, doc) {
  const b64 = doc.output('datauristring').split('base64,')[1];
  await _spPost('savepdf', { fileName: fileName, contentBase64: b64 });
}

// ── Submit the RETEST lab form (from the Retests view) ────────
async function submitRetestLabForm(retestId, sendToLab, opts) {
  opts = opts || {};
  if (opts.bulk) return _submitRetestLabForm(retestId, sendToLab, opts);   // the bulk send holds the lock
  if (_labBusy) { _labBusyMsg(); return; }
  _labBusy = true;
  try { return await _submitRetestLabForm(retestId, sendToLab, opts); } finally { _labBusy = false; }
}
async function _submitRetestLabForm(retestId, sendToLab, opts) {
  const rec = GH().find(r => r.id === retestId);
  if (!rec) { toast('Retest not found', 'error'); return; }
  const rn = (String(rec.retestNum).match(/\d+/) || ['1'])[0]; // "Retest #2" → "2"
  const kind = labKindOf(rec);                                  // 'Retest' | 'Vector'
  const p = labPayloadRetest(rec, rn, kind);
  if (!p.rows.length) { if (!opts.silent) toast('This ' + kind.toLowerCase() + ' has no pathogen to test', 'error'); return; }
  // Same physical retest = same building + sample + retest # + retest date (the file name carries the time).
  const rnKey = kind === 'Vector' ? 'V' + rn : rn;
  const prior = _labPrior(s => s.type === 'Retest' && String(s.sample) === String(rec.sample) && String(s.retestNum) === rnKey &&
    (!s.building || s.building === p.building) && s.collectionDate === p.collectionDate);
  const flag = (typeof getLabStatusFlag === 'function') ? getLabStatusFlag(rec) : '';
  if (!prior.length && flag) prior.push({ status: flag === 'sent' ? 'Sent to lab' : 'Generated', submittedAt: '' });
  if (!opts.skipConfirm && !_labRepeatOK(prior, sendToLab, kind + ' #' + rn + ' of sample ' + (rec.sample || rec.location))) return;
  let mail = opts.mail || null;
  if (sendToLab && !mail) {
    mail = await labSendDialog({ title: 'Send ' + kind.toLowerCase() + ' to laboratory',
      info: '<strong>' + esc(kind + ' #' + rn) + '</strong> · Building ' + esc(p.building) + ' · sample ' + esc(String(rec.sample || rec.location)) +
        ' · ' + _plural(p.rows.length, 'test', 'tests'),
      subjectFor: pk => labEmailSubject(p, kind, rn, pk) });
    if (!mail) return;
  }
  let contentBase64 = '';
  try { contentBase64 = await buildLabFormB64(p.building, p.collectionDate, p.rows); }
  catch (e) { console.warn('[labform] retest client fill failed, sending rows only:', e); }
  const body = Object.assign(
    { fileName: p.fileName, building: p.building, collectionDate: p.collectionDate,
      rowsJson: JSON.stringify(p.rows), contentBase64: contentBase64, sendToLab: !!sendToLab },
    submissionMeta('Retest', String(rec.sample), kind === 'Vector' ? 'V' + rn : rn, sendToLab),
    _labMailFields(sendToLab ? mail : null, labEmailInfoRetest(rec))
  );
  // Show the in-flight spinner on the row (single sends; bulk runs silent).
  if (!opts.silent) {
    if (typeof _retestSending !== 'undefined') _retestSending.add(retestId);
    if (typeof loadRetests === 'function') loadRetests();
  }
  try {
    if (!opts.silent) toast(sendToLab ? 'Sending retest to lab…' : 'Filling retest form…', 'info');
    const res = await _spPost('labform', body);
    if (res && res.duplicate) {
      if (typeof _retestSending !== 'undefined') _retestSending.delete(retestId);
      if (!opts.silent) { if (typeof loadRetests === 'function') loadRetests(); toast('This form was just submitted — it was not sent again', 'info'); }
      return;
    }
    // Mark sent/filled in the DURABLE store (survives Records pulls → no green
    // flicker). Only set AFTER the request completes = confirmed it fired.
    if (typeof setLabStatusFlag === 'function' && !(res && res.scheduled)) setLabStatusFlag(rec, sendToLab ? 'sent' : 'filled');
    if (typeof _retestSending !== 'undefined') _retestSending.delete(retestId);
    if (!opts.silent) {
      if (typeof loadRetests === 'function') loadRetests();
      toast(_labDoneMsg(res, sendToLab, kind.toLowerCase() + ' form'), 'success');
    }
    if (typeof refreshSubmissions === 'function') refreshSubmissions();
  } catch (e) {
    console.error('[labform] retest submit failed:', e);
    if (typeof _retestSending !== 'undefined') _retestSending.delete(retestId);
    if (!opts.silent) { if (typeof loadRetests === 'function') loadRetests(); toast('Could not generate the retest lab form', 'error'); }
    else throw e;
  }
}

// The server sends lab forms a minute apart (functions/labqueue.js): when another
// one left less than a minute ago, this one waits in line and goes by itself.
function _labQueuedMsg(res, sendToLab) {
  const min = Math.max(1, Math.round((res.waitSec || 60) / 60));
  return (sendToLab ? 'In line: it goes to the laboratory' : 'In line: it is filled and archived') +
         ' in about ' + min + ' min' + (res.position > 1 ? ' (' + res.position + ' forms waiting)' : '') + '. You can close the app.';
}

// Submission metadata added to the labform payload. The spProxy function logs
// the submission in Firestore (who comes from the sign-in, not from here)
// before the flow runs; the flow writes the SharePoint copy. Whether it was
// sent or only generated. "Sent to lab" is recorded when the user clicked Send (the form is
// staged in PENDING AUTOMATION); "Generated" when it was only filled/archived.
function submissionMeta(type, sample, retestNum, sendToLab) {
  return {
    submittedByEmail: (typeof CU !== 'undefined' && CU && CU.email) || '',
    submittedByName:  (typeof CU !== 'undefined' && CU && CU.displayName) || '',
    submittedAt:      new Date().toISOString(),
    status:           sendToLab ? 'Sent to lab' : 'Generated',
    type:             type,
    sample:           sample,
    retestNum:        retestNum || ''
  };
}

// Node export (for the migration/test harness); ignored in the browser.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { labBuilding, labRowsNormal, labRowsRetest, nameSubmission,
    namePdfGenerator, namePdfRetest, nameSubmissionRetest, labPayloadNormal, labPayloadRetest };
}
