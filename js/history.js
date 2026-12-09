// ═══════════════════════════════════════════════
// HISTORY
// ═══════════════════════════════════════════════
function searchHistory() {
  const planta = document.getElementById('fPlant').value;
  const sample = document.getElementById('fSample').value.trim();
  const desde  = document.getElementById('fFrom').value;
  const hasta  = document.getElementById('fTo').value;
  const result = document.getElementById('fResult').value;
  let hist = GH();
  if(planta) hist = hist.filter(h=>h.planta===planta);
  if(sample) hist = hist.filter(h=>String(h.sample).includes(sample));
  if(desde)  hist = hist.filter(h=>h.fecha>=desde);
  if(hasta)  hist = hist.filter(h=>h.fecha<=hasta);
  if(result==='Presumptive') hist = hist.filter(labIsPresumptive);
  else if(result) hist = hist.filter(h=>h.resultado===result);
  hist.sort((a,b)=>b.fecha.localeCompare(a.fecha)||b.id-a.id);
  // Same split as the Dashboard and Reports: routine tests + follow-up retests / vector samples.
  const _fu = hist.filter(h => h.retestNum || h.isRetest).length;
  document.getElementById('resultCount').textContent = (hist.length - _fu) + ' tests' + (_fu ? ' + ' + _fu + ' retest' + (_fu === 1 ? '' : 's') : '');
  const canEdit = (typeof canEditRecords === 'function') && canEditRecords();
  const _ffBtn = document.getElementById('btnFormFix'); if (_ffBtn) _ffBtn.style.display = canEdit ? '' : 'none';
  const tbody = document.getElementById('historyTable');
  clearHistSelection();
  if(!hist.length) {
    tbody.innerHTML = '<tr><td colspan="14" style="text-align:center;color:var(--gray-500);padding:40px">'+(GH().length===0?'No records yet. Generate and save a week first.':'No results for these filters.')+'</td></tr>';
    return;
  }
  tbody.innerHTML = hist.map(h => {
    const isPending = h.resultado==='Pending';
    const dash = '<span style="color:var(--gray-200)">–</span>';

    // Minimal, single-line action cell
    let action;
    if(h.resultado==='Negative') {
      action = '<span style="font-size:12px;color:var(--green);display:inline-flex;align-items:center;gap:5px"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>OK</span>';
    } else if(h.resultado==='Positive' && GH().some(r => r.originalId===h.id && r.retestNum && !isVectorRec(r))) {
      action = '<span style="font-size:11px;color:var(--gray-400);display:inline-flex;align-items:center;gap:5px"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>Retests done</span>';
    } else {
      action = '<button class="rt-btn accent ico" onclick="openFailModal('+h.id+')" title="Record the lab result"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg></button>';
    }
    const _nc = (typeof changesOf === 'function') ? changesOf(h).length : 0;
    const histBtn = _nc ? '<button class="rt-btn" onclick="openRecordChanges('+h.id+')" title="Change history ('+_nc+')" style="padding:6px 8px"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15 14"/></svg></button>' : '';
    const editBtn = canEdit ? '<button class="rt-btn" onclick="openAdminEdit('+h.id+')" title="Correct record" style="padding:6px 8px"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>' : '';
    const delBtn = canEdit ? '<button class="rt-btn" onclick="deleteHistoryTests(['+h.id+'])" title="Delete this test" style="padding:6px 8px;color:var(--red)"><svg class="ln ico-inline" width="12" height="12" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>' : '';

    return `<tr>
      <td style="text-align:center">${(isPending || canEdit)?`<input type="checkbox" class="hist-check" data-id="${h.id}" data-pending="${isPending?1:0}" onchange="updateHistBulkBar()">`:''}</td>
      <td style="font-size:12px;white-space:nowrap">${esc(h.fecha)}${(!h.retestNum && !h.isRetest) ? (() => {
        const g = (typeof collGapMinutes === 'function') ? collGapMinutes(h.prodStart, h.collTime) : null, late = g !== null && g < COLL_MIN_MINUTES;
        return '<div class="ct-cell' + (late ? ' late' : '') + '" onclick="openCollTime(\'' + esc(h.planta) + '\',\'' + esc(h.fecha) + '\')" title="' + (h.collTime ? 'Production start ' + esc(h.prodStart || '—') + ' · collected ' + esc(h.collTime) + (g !== null ? ' (' + fmtGap(g) + ' after start)' : '') : 'Set the collection time') + '">' +
          (h.collTime ? esc(h.collTime) + (g !== null ? ' · ' + fmtGap(g) : '') : '+ time') + '</div>';
      })() : ''}</td>
      <td><span class="badge badge-gray">${h.planta}</span></td>
      <td style="font-weight:700;font-size:14px">${h.sample}</td>
      <td style="text-align:center">${h.zone}</td>
      <td style="max-width:130px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(h.area)}">${esc(h.area)}</td>
      <td style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(h.location)}">${esc(h.location)}</td>
      <td class="center">${h.ecoli?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td class="center">${h.listeria?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td class="center">${h.salmonella?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td class="center">${h.saureus?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td>${labIsPresumptive(h) ? '<span class="badge badge-yellow" style="font-size:11px"><svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>Presumptive</span><div style="font-size:10px;color:var(--yellow);font-weight:600;margin-top:1px">'+esc(h.failedPathogensLabel||'')+'</div>' : `<span class="badge badge-${h.resultado==='Positive'?'red':h.resultado==='Negative'?'green':'yellow'}" style="font-size:11px">${h.resultado==='Positive'?'<svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>':h.resultado==='Negative'?'<svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>':'<svg class="ln ico-inline" width="13" height="13" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="12 8 12 12 14 14"/></svg>'}${esc(h.resultado)}</span>`}
          ${h.resultado==='Positive'&&h.failedPathogensLabel?'<div style="font-size:10px;color:var(--red);font-weight:600;margin-top:1px">'+esc(h.failedPathogensLabel)+'</div>':''}
          ${h.labNotes?'<div style="font-size:10px;color:var(--gray-400);margin-top:1px;max-width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="'+esc(h.labNotes)+'">'+esc(h.labNotes)+'</div>':''}</td>
      <td class="center">${h.retestNum?'<span class="badge badge-red" style="font-size:10px">'+esc(h.retestNum)+'</span>':dash}</td>
      <td><div style="display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:nowrap">${action}${histBtn}${editBtn}${delBtn}</div></td>
    </tr>`;
  }).join('');
}

// ── Bulk-confirm Negative from Test History ──────────────────────
function updateHistBulkBar() {
  const n = document.querySelectorAll('.hist-check:checked').length;
  const np = document.querySelectorAll('.hist-check[data-pending="1"]:checked').length;
  const bar = document.getElementById('histBulkBar');
  if (bar) bar.style.display = n > 0 ? 'flex' : 'none';
  const c = document.getElementById('histBulkCount');
  if (c) c.textContent = n + ' selected';
  // "Negative" only acts on pending tests; "Delete" is for administrators.
  const bn = document.getElementById('histBulkNeg'); if (bn) bn.style.display = np ? '' : 'none';
  const bd = document.getElementById('histBulkDel'); if (bd) bd.style.display = (typeof canEditRecords === 'function' && canEditRecords()) ? '' : 'none';
}
function toggleHistSelectAll(cb) {
  document.querySelectorAll('.hist-check').forEach(c => { c.checked = cb.checked; });
  updateHistBulkBar();
}
function clearHistSelection() {
  document.querySelectorAll('.hist-check:checked').forEach(c => { c.checked = false; });
  const sa = document.getElementById('histSelectAll'); if (sa) sa.checked = false;
  updateHistBulkBar();
}
function bulkMarkNegativeHistory() {
  const ids = [...document.querySelectorAll('.hist-check[data-pending="1"]:checked')].map(c => +c.dataset.id);   // never touches a recorded result
  if (!ids.length) return;
  if (!confirm('Mark ' + ids.length + ' test(s) as Negative?')) return;
  const n = _markRecordsNegative(ids);
  if (!n) return;
  searchHistory();
  if (typeof loadRetests === 'function') loadRetests();
  toast(n + ' test(s) marked Negative', 'success');
}

// ── Delete tests (administrators) ─────────────────────────────────
// SQF: nothing is erased without a trace. "Delete" VOIDS the test: it leaves
// every screen, report, form and count, and Firestore keeps it with who, when
// and why (the change log shows it too). The rules let only administrators do it.
function bulkDeleteHistory() {
  deleteHistoryTests([...document.querySelectorAll('.hist-check:checked')].map(c => +c.dataset.id));
}
async function deleteHistoryTests(ids) {
  if (!(typeof canEditRecords === 'function' && canEditRecords())) { toast('Administrators only', 'error'); return; }
  const hist = GH();
  const recs = (ids || []).map(id => hist.find(r => r.id === id)).filter(Boolean);
  if (!recs.length) return;
  // A test whose retests stay would leave them without their original.
  const orphans = recs.filter(r => hist.some(x => x.originalId === r.id && x.retestNum && !ids.includes(x.id)));
  if (orphans.length) {
    toast('Delete its retests first (or select them too): ' + orphans.map(r => r.planta + ' #' + r.sample + ' · ' + r.fecha).join(', '), 'error');
    return;
  }
  const lines = recs.slice(0, 8).map(r => r.fecha + '  ·  ' + r.planta + '  ·  #' + r.sample + (r.retestNum ? '  ·  ' + r.retestNum : '') + '  ·  ' + r.resultado);
  if (recs.length > 8) lines.push('… and ' + (recs.length - 8) + ' more');
  const why = prompt('Delete ' + recs.length + ' test' + (recs.length === 1 ? '' : 's') + '?\n\n' + lines.join('\n') +
    '\n\nThey leave the app, reports and forms. The record is kept for the audit trail.\nReason (required):', recs.length > 1 ? 'Duplicate' : '');
  if (why === null) return;
  const reason = why.trim().slice(0, 500);
  if (!reason) { toast('Write the reason to delete', 'error'); return; }
  const now = new Date().toISOString(), who = (typeof _fsWho === 'function' && _fsWho()) || (CU && CU.email) || '';
  const upd = recs.map(r => Object.assign({}, r, { voided: true, voidReason: reason, voidedBy: who, voidedAt: now }));
  try {
    for (let i = 0; i < upd.length; i += 400) await fsUpdateRecords(upd.slice(i, i + 400));   // all of a batch or none
  } catch (e) {
    console.error('[history] delete failed', e);
    toast('Not deleted: ' + String((e && (e.code || e.message)) || e).slice(0, 120), 'error');
    return;
  }
  recs.forEach((r, i) => { if (typeof logRecordChange === 'function') logRecordChange(r, 'void', recSnap(r), recSnap(upd[i]), reason); });
  const gone = new Set(recs.map(r => r.id));
  SH(GH().filter(r => !gone.has(r.id)));
  searchHistory();
  if (typeof loadRetests === 'function') loadRetests();
  if (typeof refreshDashboard === 'function') refreshDashboard();
  toast(recs.length + ' test' + (recs.length === 1 ? '' : 's') + ' deleted', 'success');
}

function clearFilters() {
  document.getElementById('fPlant').value = '';
  document.getElementById('fResult').value = 'Pending';   // default working view (lighter than All)
  ['fSample','fFrom','fTo'].forEach(id=>document.getElementById(id).value='');
  searchHistory();
}