// ═══════════════════════════════════════════════════════════════
// LAB SUBMISSIONS — audit log of every lab form the app produced.
// Each time a form is filled ("Generated") or sent ("Sent to lab"),
// the labform flow writes one row to the SharePoint `Submissions`
// list (who / when / status / building / sample / retest). This view
// reads that list (via syncPullSubmissions) and displays it.
// The list is the source of truth — cap_submissions is only a cache.
// ═══════════════════════════════════════════════════════════════

function loadSubmissions() {
  const all = getSubmissions();

  // ── Filters ──────────────────────────────────────────────────
  const fB = (document.getElementById('subBuilding') || {}).value || '';
  const fS = (document.getElementById('subStatus')   || {}).value || '';
  const fT = (document.getElementById('subType')     || {}).value || '';
  const q  = ((document.getElementById('subSearch')  || {}).value || '').trim().toLowerCase();

  let rows = all.slice().sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  if (fB) rows = rows.filter(r => r.building === fB);
  if (fS) rows = rows.filter(r => r.status === fS);
  if (fT) rows = rows.filter(r => r.type === fT);
  if (q)  rows = rows.filter(r =>
    String(r.sample).toLowerCase().includes(q) ||
    (r.fileName || '').toLowerCase().includes(q) ||
    (r.submittedByName || '').toLowerCase().includes(q) ||
    (r.submittedByEmail || '').toLowerCase().includes(q));

  // ── Counters ─────────────────────────────────────────────────
  const sent = all.filter(r => r.status === 'Sent to lab').length;
  const gen  = all.filter(r => r.status === 'Generated').length;
  setTxt('subCountTotal', all.length);
  setTxt('subCountSent',  sent);
  setTxt('subCountGen',   gen);

  // ── Table ────────────────────────────────────────────────────
  const tbody = document.getElementById('submissionsList');
  if (!tbody) return;
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--gray-500);padding:40px">' +
      '<svg class="ln ico-inline" width="15" height="15" viewBox="0 0 24 24"><path d="M22 2 11 13"/><path d="M22 2 15 22 11 13 2 9 22 2z"/></svg>' +
      (all.length ? 'No submissions match the filters' : 'No lab submissions yet') + '</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(r => {
    const st = r.status || '';
    const isSent = st === 'Sent to lab' || st === 'Sent to lab (queued)' || st === 'Scheduled';
    // Scheduled for later (click → cancel / change the time), in line for the flow
    // (forms go a minute apart), cancelled, or given up after 5 tries.
    const badge = st === 'Scheduled'
      ? '<button type="button" class="badge badge-yellow" style="border:0;cursor:pointer;font:inherit" onclick="openLabSched(\'' + esc(r._id || '') + '\')" title="Click to cancel it or change the time">' +
        '<svg class="ln ico-inline" width="11" height="11" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>' +
        'Scheduled' + (r.sendAt ? ' · ' + esc(_fmtSendAt(Date.parse(r.sendAt))) : '') + '</button>'
      : st === 'Cancelled'
      ? '<span class="badge badge-gray" style="text-decoration:line-through">Cancelled</span>'
      : /failed/i.test(st)
      ? '<span class="badge badge-red">' + esc(st) + '</span>'
      : /queued/i.test(st)
      ? '<span class="badge badge-yellow" title="Forms go to the laboratory one at a time, a minute apart. This one is waiting its turn.">In line' + (/sent/i.test(st) ? ' for the lab' : '') + '</span>'
      : isSent
      ? '<span class="badge badge-green"><svg class="ln ico-inline" width="11" height="11" viewBox="0 0 24 24"><path d="M22 2 11 13"/><path d="M22 2 15 22 11 13 2 9 22 2z"/></svg>Sent to lab</span>'
      : '<span class="badge badge-gray"><svg class="ln ico-inline" width="11" height="11" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>Generated</span>';
    // Vector-sampling forms are logged as type Retest with retestNum "V<n>".
    const isVec = /^V\d/i.test(String(r.retestNum || ''));
    const typeLabel = r.type === 'Retest'
      ? (isVec ? 'Vector #' + String(r.retestNum).replace(/\D/g, '') : 'Retest' + (r.retestNum ? ' #' + r.retestNum : ''))
      : 'Generator';
    const who = isSent
      ? (esc(r.submittedByName || r.submittedByEmail || '—'))
      : '<span style="color:var(--gray-400)">—</span>';
    return '<tr>' +
      '<td style="font-size:12px;white-space:nowrap">' + fmtSubDate(r.submittedAt) + '</td>' +
      '<td style="text-align:center"><span class="badge badge-gray">' + esc(r.building) + '</span></td>' +
      '<td style="font-weight:700">' + esc(String(r.sample || '—')) + '</td>' +
      '<td style="font-size:12px">' + typeLabel + '</td>' +
      '<td style="text-align:center">' + badge + '</td>' +
      '<td style="font-size:12px">' + who + '</td>' +
      '<td style="font-size:11px;color:var(--gray-500);max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' + esc(r.fileName || '') + '">' + esc(r.fileName || '—') + '</td>' +
      '</tr>';
  }).join('');
}

// Pretty date for the submittedAt ISO timestamp.
function fmtSubDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return esc(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
         ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

// ── Scheduled forms: cancel, change the time, or send now ──
let _labSchedId = '';
function openLabSched(id) {
  const r = getSubmissions().find(x => x._id === id);
  if (!r || r.status !== 'Scheduled') { toast('This form is not scheduled anymore', 'info'); return; }
  _labSchedId = id;
  const at = r.sendAt ? new Date(r.sendAt) : new Date(Date.now() + 86400000);
  document.getElementById('lsdInfo').innerHTML = '<strong>' + esc(r.fileName || '') + '</strong><br>' +
    (r.sendAt ? 'Goes to the laboratory ' + esc(_fmtSendAt(at.getTime())) : '') +
    (r.pickupDate ? '<br>Pickup ' + esc(_mdy(r.pickupDate)) : '') + (r.emailSubject ? '<br><span style="color:var(--gray-500)">' + esc(r.emailSubject) + '</span>' : '');
  document.getElementById('lsdDate').value = todayLocal(at);
  document.getElementById('lsdTime').value = String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0');
  document.getElementById('labSchedModal').classList.add('open');
}
async function labSchedAction(action) {
  const body = { subId: _labSchedId };
  if (action === 'cancel') {
    if (!confirm('Cancel this send? The form stays archived, but it will not be e-mailed to the laboratory.')) return;
    body.action = 'cancel';
  } else if (action === 'now') {
    if (!confirm('Send this form to the laboratory now? This will email them.')) return;
    body.action = 'reschedule'; body.sendAt = Date.now();
  } else {
    const t = new Date(document.getElementById('lsdDate').value + 'T' + (document.getElementById('lsdTime').value || '07:00'));
    if (isNaN(t) || t.getTime() < Date.now() + 2 * 60000) { toast('Pick a time at least a few minutes from now', 'error'); return; }
    body.action = 'reschedule'; body.sendAt = t.getTime();
  }
  try {
    await _spPost('labSchedule', body);
    document.getElementById('labSchedModal').classList.remove('open');
    toast(action === 'cancel' ? 'Send cancelled' : action === 'now' ? 'It goes to the laboratory in about a minute' : 'New time: ' + _fmtSendAt(body.sendAt), 'success');
    refreshSubmissions();
  } catch (e) {
    console.warn('[labSchedule]', e);
    toast((e && e.message) || 'Could not change the scheduled send', 'error');
  }
}

function setTxt(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }

// Pull the latest submissions from SharePoint, then re-render.
function refreshSubmissions() {
  syncSafe(() => syncPullSubmissions().then(loadSubmissions), 'pull submissions');
}
