// ═══════════════════════════════════════════════
// GENERATOR
// ═══════════════════════════════════════════════
async function generateTests() {
  const planta   = document.getElementById('genPlant').value;
  if(!planta) { toast('Select a plant','error'); return; }
  // Generating again throws away the tests on screen: never silently when unsaved.
  if (_genUnsaved && TESTS.length && _genPlantShown === planta &&
      !confirm('The tests on screen are not saved. Discard them and generate new ones?')) return;
  // SOP 2.4.H: the sampling times come first (production start + collection).
  if (!timesReady()) { requireTimes(); return; }
  const _gap = collGapMinutes(document.getElementById('genProdStart').value, document.getElementById('genCollTime').value);
  if (_gap < COLL_MIN_MINUTES && !confirm('Collection is ' + fmtGap(_gap) + ' after production start — SOP 2.4.H requires at least 3 hours. Generate anyway?')) { requireTimes(); return; }

  // Drop any previously shown tests IMMEDIATELY (so a different building's tests
  // can't be saved by mistake) and show the loading bar until the new data is ready.
  TESTS = []; OVRS = []; RTITEMS = []; setGenUnsaved(false); _genPlantShown = '';
  document.getElementById('genTableBody').innerHTML = '';
  document.getElementById('genTableCard').style.display = 'none';
  ['btnPDF','btnSave','btnLabFill','btnLabSend','btnMap'].forEach(id => { const b=document.getElementById(id); if(b) b.disabled=true; });
  if (typeof hideSwabAgain === 'function') hideSwabAgain();
  if (typeof preloadSwabForm === 'function') preloadSwabForm(planta);   // so "Export PDF" downloads right on the click
  genShowLoading(planta);
  try {

  // Pull the latest Records from SharePoint FIRST, so the 4-week
  // anti-repetition sees every user's data — not just this device's cache.
  if(SYNC_ENABLED) {
    try {
      toast('Syncing…','info');
      // Records is required (anti-repetition). The catalog rarely changes and
      // is already pulled at login, so only refetch it if the cache is empty.
      const jobs = [syncPullRecords()];
      if(!getMasterPoints().length) jobs.push(syncPullMasterPoints());
      await Promise.all(jobs);
    } catch(e) {
      console.warn('[sync] pull before generate failed:', e);
      toast('Could not reach the database — using local data','error');
    }
  }

  // Sites under positive follow-up (retests pending / not scheduled) are not
  // rotated into routine sampling — they are being retested.
  const followUp = typeof sitesInFollowUp === 'function' ? sitesInFollowUp(planta) : new Set();
  const pool     = getActiveMaster(planta).filter(p => !followUp.has(String(p.sample)));
  const hist     = GH();
  const plantH   = hist.filter(h => h.planta===planta && !h.retestNum);

  // ── Get ISO week string (YYYY-Www) for a date ──────────────────────
  const isoWeek = dateStr => {
    const d = new Date(dateStr+'T12:00:00');
    const thu = new Date(d); thu.setDate(d.getDate() - ((d.getDay()+6)%7) + 3);
    const wk  = Math.ceil(((thu - new Date(thu.getFullYear(),0,1))/864e5 + 1)/7);
    return thu.getFullYear()+'-W'+String(wk).padStart(2,'0');
  };

  // ── Build map: sample → set of weeks it was tested ─────────────────
  const sampleWeeks = {};
  plantH.forEach(h => {
    const wk = isoWeek(h.fecha);
    if(!sampleWeeks[h.sample]) sampleWeeks[h.sample] = new Set();
    sampleWeeks[h.sample].add(wk);
  });

  // ── Current week ───────────────────────────────────────────────────
  const selectedDate = document.getElementById('genDate').value || todayLocal();
  const currentWeek  = isoWeek(selectedDate);

  // Weeks to exclude: last 4 calendar weeks before current week
  const allWeeks = [...new Set(plantH.map(h => isoWeek(h.fecha)))]
                   .filter(w => w < currentWeek).sort().reverse();
  const excludeWeeks = new Set(allWeeks.slice(0,4));

  // Samples used in any of those 4 weeks → excluded from pool
  const recentExcluded = new Set();
  Object.entries(sampleWeeks).forEach(([sample, weeks]) => {
    if([...weeks].some(w => excludeWeeks.has(w)))
      recentExcluded.add(parseInt(sample));
  });

  const totalExcluded = recentExcluded.size;
  const totalPool     = pool.length;
  const available     = pool.filter(p => !recentExcluded.has(p.sample));
  const availPct      = totalPool>0 ? Math.round(available.length/totalPool*100) : 100;

  // ── Zone pools (fresh first, fallback to last-week-only exclusion) ──
  const freshByZone = [2,3,4].map(z =>
    pool.filter(p => p.zone===z && !recentExcluded.has(p.sample))
  );

  // Fallback for a zone: exclude only the most recent week
  const lastWeekSamples = new Set();
  if(allWeeks.length>0) {
    const lastWk = allWeeks[0];
    plantH.filter(h => isoWeek(h.fecha)===lastWk).forEach(h => lastWeekSamples.add(h.sample));
  }
  const fallbackByZone = [2,3,4].map(z =>
    pool.filter(p => p.zone===z && !lastWeekSamples.has(p.sample))
  );
  const fullByZone = [2,3,4].map(z => pool.filter(p => p.zone===z));

  // Use freshest available pool per zone
  const zf = freshByZone.map((arr,i) =>
    arr.length>=2 ? arr : fallbackByZone[i].length>=1 ? fallbackByZone[i] : fullByZone[i]
  );

  // ── Building-specific plans ────────────────────────────────────────
  // Zone quotas per SOP 2.4.H: 1935 = 2 Z2 + 5 Z3 + 1 Z4 (8 samples);
  // 1931E / 1931W = 2 Z2 + 4 Z3 + 1 Z4 (7 samples). Random sites within each zone.
  // Zones 2 & 3 are "double" (primary + one secondary pathogen); zone 4 is
  // "single" (primary only). 1945 uses the line-first rotation below.
  const BUILDING_PLANS = {
    '1935':  { primary:'listeria', zones:{2:2, 3:5, 4:1}, secondaries:{ecoli:3, salmonella:1, saureus:1} },
    '1931E': { primary:'ecoli',    zones:{2:2, 3:4, 4:1}, secondaries:{listeria:3, salmonella:1, saureus:1} },
    '1931W': { primary:'ecoli',    zones:{2:2, 3:4, 4:1}, secondaries:{listeria:3, salmonella:1, saureus:1} },
  };
  const plan = BUILDING_PLANS[planta];

  // ── Pick samples ───────────────────────────────────────────────────
  const sel  = []; const used = new Set();
  const pick = (arr, n) => {
    const s = [...arr].sort(() => Math.random()-.5);
    for(const item of s) {
      if(n<=0) break;
      if(!used.has(item.sample)) { sel.push({...item}); used.add(item.sample); n--; }
    }
  };
  // Pick n samples from one zone, preferring fresh → fallback → full.
  const pickZone = (zi, n) => {
    const before = sel.length;
    pick(freshByZone[zi], n);
    if(sel.length - before < n) pick(fallbackByZone[zi], n - (sel.length - before));
    if(sel.length - before < n) pick(fullByZone[zi], n - (sel.length - before));
  };

  if(plan) {
    // Fixed per-zone counts (e.g. 3 zone 2 · 2 zone 3 · 2 zone 4)
    pickZone(0, plan.zones[2]);
    pickZone(1, plan.zones[3]);
    pickZone(2, plan.zones[4]);
  } else {
    // ── 1945: line-first rotation (SOP 2.4.H) ──────────────────────────
    // Two production lines per week: one gets 5 tests (2 Zone 2 + 3 Zone 3),
    // the other 4 (2 Zone 2 + 2 Zone 3), plus 1 Zone 4 = 10. Lines rotate so
    // every line is covered over the cycle and each gets its Zone 2 swabs.
    const EXCL = new Set(['N/A', '8', '']);              // '8' is a mislabel in 1945
    const lzp = (L, z) => pool.filter(p => String(p.line) === L && p.zone === z);
    // Rotation set = production lines/areas with enough Zone 2 & Zone 3 points.
    const rotLines = [...new Set(pool.map(p => String(p.line)))]
      .filter(L => !EXCL.has(L) && lzp(L, 2).length >= 2 && lzp(L, 3).length >= 2);
    // Pick the 2 least-recently-sampled lines (never-sampled first).
    const lineLastWeek = {};
    plantH.forEach(h => { const L = String(h.line); if (EXCL.has(L)) return;
      const w = isoWeek(h.fecha); if (!lineLastWeek[L] || w > lineLastWeek[L]) lineLastWeek[L] = w; });
    const two = rotLines
      .map(L => ({ L, last: lineLastWeek[L] || '0000-W00' }))
      .sort((a, b) => a.last < b.last ? -1 : a.last > b.last ? 1 : Math.random() - .5)
      .slice(0, 2).map(o => o.L);
    // The line with more available Zone 3 takes the 5 tests (it needs 3 Zone 3).
    let la = two[0], lb = two[1];
    if (lb && lzp(lb, 3).length > lzp(la, 3).length) { const t = la; la = lb; lb = t; }
    // Pick n points of a zone from one line: fresh (anti-repetition) first, then fill.
    const pickLine = (L, z, n) => {
      const before = sel.length;
      pick(lzp(L, z).filter(p => !recentExcluded.has(p.sample)), n);
      if (sel.length - before < n) pick(lzp(L, z), n - (sel.length - before));
    };
    if (la) { pickLine(la, 2, 2); pickLine(la, 3, 3); }   // 5 tests
    if (lb) { pickLine(lb, 2, 2); pickLine(lb, 3, 2); }   // 4 tests
    // 1 Zone 4 from the distant-area pool (offices, restrooms, N/A Zone 4, etc.).
    const b4 = sel.length; pick(freshByZone[2], 1);
    if (sel.length - b4 < 1) pick(fullByZone[2], 1);
    // Backup fill to reach 10 if a line/zone ran short.
    if (sel.length < 10) pick(available.filter(p => !used.has(p.sample)), 10 - sel.length);
    if (sel.length < 10) pick(pool.filter(p => !used.has(p.sample)), 10 - sel.length);
  }

  // ── Assign pathogens ───────────────────────────────────────────────
  if(plan) {
    // Every sample tests the primary. Zone 2 & 3 samples ("doubles") also
    // test one secondary; distribute the counts (3/1/1) at random across them.
    const secQueue = [];
    Object.entries(plan.secondaries).forEach(([pat, count]) => {
      for(let i=0;i<count;i++) secQueue.push(pat);
    });
    secQueue.sort(() => Math.random()-.5);
    TESTS = sel.map(s => {
      const flags = {ecoli:0, listeria:0, salmonella:0, saureus:0};
      flags[plan.primary] = 1;
      if((s.zone===2 || s.zone===3) && secQueue.length) flags[secQueue.shift()] = 1;
      return {...s, ...flags, modified:false};
    });
  } else {
    // 1945 pathogens (SOP 2.4.H): every site tests L. mono; plus 3 E. coli,
    // 1 Salmonella, 1 S. aureus distributed across distinct random sites.
    TESTS = sel.map(s => ({ ...s, ecoli: 0, listeria: 1, salmonella: 0, saureus: 0, modified: false }));
    const extras = ['ecoli', 'ecoli', 'ecoli', 'salmonella', 'saureus'];
    const idxs = [...TESTS.keys()].sort(() => Math.random() - .5);
    extras.forEach((pat, k) => { if (idxs[k] !== undefined) TESTS[idxs[k]][pat] = 1; });
  }

  OVRS=[]; RTITEMS=[];
  renderTests();
  document.getElementById('genTableCard').style.display='block';
  document.getElementById('quickAddBar').style.display='flex';
  document.getElementById('overrideCard').style.display='none';
  document.getElementById('retestSection').style.display='none';
  // Fresh tests → enable the action buttons and clear any previous "done" (green) state.
  ['btnPDF','btnSave','btnLabFill','btnLabSend','btnMap'].forEach(id => {
    const b = document.getElementById(id); if (b) { b.disabled = false; b.classList.remove('done'); }
  });
  setGenUnsaved(true);   // these tests are not in the history until saved
  _genPlantShown = planta;

  const lbl = {'1945':'1945','1935':'1935','1931E':'1931 East','1931W':'1931 West'}[planta]||planta;
  document.getElementById('genTableTitle').textContent = 'Generated Tests — Plant '+lbl+
    ' | Week '+currentWeek;

  // Info toast
  const excluded4wks = excludeWeeks.size;
  const totalPathTests = TESTS.reduce((n,t)=>n + (t.ecoli?1:0)+(t.listeria?1:0)+(t.salmonella?1:0)+(t.saureus?1:0), 0);
  toast(
    sel.length+' samples · '+totalPathTests+' tests · '+
    totalExcluded+' samples excluded ('+excluded4wks+' wks) · '+
    availPct+'% of available pool'+
    (followUp.size ? ' · '+followUp.size+' site'+(followUp.size===1?'':'s')+' in positive follow-up skipped' : ''),
    'success'
  );
  } finally { genHideLoading(); }
}

// ── Loading bar + building-change guard ──────────────────────────
function genShowLoading(planta) {
  const lbl = {'1945':'1945','1935':'1935','1931E':'1931 East','1931W':'1931 West'}[planta] || planta;
  const t = document.getElementById('genLoadingLabel'); if (t) t.textContent = 'Loading Plant ' + lbl;
  const el = document.getElementById('genLoading'); if (el) el.style.display = 'block';
}
function genHideLoading() { const el = document.getElementById('genLoading'); if (el) el.style.display = 'none'; }
function clearGenView() {
  TESTS = []; OVRS = []; RTITEMS = []; setGenUnsaved(false); _genPlantShown = '';
  if (typeof hideSwabAgain === 'function') hideSwabAgain();
  const b = document.getElementById('genTableBody'); if (b) b.innerHTML = '';
  const c = document.getElementById('genTableCard'); if (c) c.style.display = 'none';
  ['btnPDF','btnSave','btnLabFill','btnLabSend','btnMap'].forEach(id => { const x=document.getElementById(id); if(x) x.disabled=true; });
  genHideLoading();
}
// Changing the building drops the stale tests and auto-loads the new one.
// Unsaved tests on screen → the building goes back and the user decides first
// (Dec 11: a building's tests were lost by switching to the next one).
function onPlantChange() {
  const sel = document.getElementById('genPlant');
  if (_genUnsaved && TESTS.length && _genPlantShown && sel.value !== _genPlantShown) {
    const next = sel.value;
    sel.value = _genPlantShown;
    _genPendingNav = { plant: next };
    showUnsavedModal('The ' + _genPlantShown + ' tests are <strong>not saved</strong> to the history. Save them before switching to ' + (next || 'another building') + '?', 'Switch without saving');
    return;
  }
  _applyPlantChange();
}
function _applyPlantChange() {
  if (document.getElementById('genPlant').value) generateTests();
  else clearGenView();
}

function renderTests() {
  document.getElementById('genTableBody').innerHTML = TESTS.map((t,i) => `
    <tr class="${t.modified?'modified':''}">
      <td style="color:var(--gray-400);font-size:11px;font-weight:600;text-align:center">${i+1}</td>
      <td style="white-space:nowrap"><input type="text" value="${esc(t.sample)}" style="width:65px;font-weight:700" onchange="chg(${i},'sample',this.value,this)"><button class="gen-hist" onclick="genPointHistory(${i})" title="Sampling history of this point" aria-label="Sampling history"><svg class="ln" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></button>${genPinBtn(t)}
          ${t.modified?'<span class="ob"><svg class="ln" width="11" height="11" viewBox="0 0 24 24" style="vertical-align:-1px"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></span>':''}</td>
      <td><select onchange="chg(${i},'zone',this.value,this)" style="width:65px">
          <option ${t.zone==2?'selected':''}>2</option>
          <option ${t.zone==3?'selected':''}>3</option>
          <option ${t.zone==4?'selected':''}>4</option></select></td>
      <td><input type="text" value="${esc(t.area)}" style="width:100%" onchange="chg(${i},'area',this.value,this)"></td>
      <td><input type="text" value="${esc(t.line||'')}" style="width:55px" onchange="chg(${i},'line',this.value,this)"></td>
      <td><input type="text" value="${esc(t.location)}" style="width:100%" onchange="chg(${i},'location',this.value,this)"></td>
      <td class="pat-cell" onclick="togPat(${i},0)">${t.ecoli?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td class="pat-cell" onclick="togPat(${i},1)">${t.listeria?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td class="pat-cell" onclick="togPat(${i},2)">${t.salmonella?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td class="pat-cell" onclick="togPat(${i},3)">${t.saureus?'<span class="pat-dot"></span>':'<span class="pat-none"></span>'}</td>
      <td style="text-align:center"><button class="gen-del" onclick="rmTest(${i})" title="Remove this test"><svg class="ln" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button></td>
    </tr>`).join('');
}

function chg(idx, field, val, el) {
  const t = TESTS[idx];
  if(String(t[field]) === String(val)) return;
  PENDO = {idx, field, oldVal:t[field], newVal:val, el};
  document.getElementById('ovField').textContent  = field;
  document.getElementById('ovSample').textContent = t.sample;
  document.getElementById('ovReason').value = '';
  document.getElementById('overrideModal').classList.add('open');
}

function cancelOverride() {
  if(PENDO && PENDO.el) PENDO.el.value = PENDO.oldVal;
  PENDO = null;
  document.getElementById('overrideModal').classList.remove('open');
}

function confirmOverride() {
  const reason = document.getElementById('ovReason').value.trim();
  if(!reason) { toast('A reason is required','error'); return; }
  const {idx,field,oldVal,newVal} = PENDO;
  // sample & zone are integer columns in SharePoint — keep them numbers so the
  // recordsWrite flow schema accepts them (a string sample → HTTP 400, no save).
  if(field==='zone' || field==='sample') {
    const n = parseInt(newVal, 10);
    if(!Number.isFinite(n)) { toast(field+' must be a number','error'); return; }
    TESTS[idx][field] = n;
  }
  else if(['ecoli','listeria','salmonella','saureus'].includes(field)) TESTS[idx][field] = newVal==='X'?1:0;
  else TESTS[idx][field] = newVal;
  TESTS[idx].modified = true;
  OVRS.push({sample:TESTS[idx].sample,field,oldVal,newVal,reason,by:CU.displayName,time:new Date().toLocaleTimeString()});
  renderTests();
  document.getElementById('overrideLog').innerHTML = OVRS.map(o => `<tr><td style="font-weight:600">${esc(o.sample)}</td><td>${esc(o.field)}</td><td style="color:var(--red)">${esc(o.oldVal)}</td><td style="color:var(--green)">${esc(o.newVal)}</td><td>${esc(o.reason)}</td><td>${esc(o.by)}</td><td style="color:var(--gray-500)">${esc(o.time)}</td></tr>`).join('');
  document.getElementById('overrideCard').style.display = 'block';
  document.getElementById('overrideModal').classList.remove('open');
  PENDO = null;
  toast('Change logged','success');
}

function togPat(idx,pi) {
  const fields = ['ecoli','listeria','salmonella','saureus'];
  const f = fields[pi];
  const ov = TESTS[idx][f] ? 'X' : '–';
  const nv = TESTS[idx][f] ? '–' : 'X';
  PENDO = {idx, field:f, oldVal:ov, newVal:nv, el:null};
  document.getElementById('ovField').textContent  = f + ' (pathogen)';
  document.getElementById('ovSample').textContent = TESTS[idx].sample;
  document.getElementById('ovReason').value = '';
  document.getElementById('overrideModal').classList.add('open');
}

function rmTest(idx) {
  if(!confirm('Delete this point?')) return;
  TESTS.splice(idx,1); renderTests();
}

// QUICK ADD
function previewSample(val) {
  const planta = document.getElementById('genPlant').value;
  const num = parseInt(val);
  const prev = document.getElementById('quickAddPreview');
  if(!num || !planta) { prev.textContent=''; return; }
  const found = getActiveMaster(planta).find(p => p.sample===num);
  if(found) {
    const inUse = TESTS.some(t => t.sample===num);
    prev.style.color = inUse ? 'var(--yellow)' : 'var(--green)';
    prev.textContent = inUse ? 'Already in form — '+esc(found.area) : esc(found.area)+' · Zone '+found.zone+' · '+esc(found.location);
  } else if(val.length>=2) {
    prev.style.color='var(--red)';
    prev.textContent='Not found in this plant';
  } else prev.textContent='';
}

function quickAddSample() {
  const planta = document.getElementById('genPlant').value;
  if(!planta) { toast('Select a plant first','error'); return; }
  const num = parseInt(document.getElementById('quickSampleInput').value.trim());
  if(!num) { toast('Type a valid number','error'); return; }
  const found = getActiveMaster(planta).find(p => p.sample===num);
  if(!found) { toast('Sample #'+num+' does not exist in '+planta,'error'); return; }
  if(TESTS.some(t => t.sample===num)) { toast('Sample #'+num+' is already in the form','error'); return; }
  QAC = found; QPATS = {ecoli:0,listeria:1,salmonella:0,saureus:0};
  updateQP();
  document.getElementById('quickPatInfo').innerHTML = '<strong>Sample #'+found.sample+'</strong> — Zone '+found.zone+' · Line '+found.line+'<br><strong>Area:</strong> '+esc(found.area)+'<br><strong>Location:</strong> '+esc(found.location);
  document.getElementById('quickPatModal').classList.add('open');
}

function closeQPModal() { document.getElementById('quickPatModal').classList.remove('open'); QAC=null; }

function toggleQP(p) {
  if(p==='listeria') { toast('Listeria is required','info'); return; }
  QPATS[p] = QPATS[p] ? 0 : 1; updateQP();
}

function updateQP() {
  const map = {ecoli:'E. Coli',listeria:'Listeria ✓',salmonella:'Salmonella',saureus:'S. Aureus'};
  Object.keys(QPATS).forEach(p => {
    const el = document.getElementById('qp-'+p);
    if(el) { el.className='pat-toggle '+(QPATS[p]?'on':'off'); el.textContent=map[p]; }
  });
}

function confirmQuickAdd() {
  if(!QAC) return;
  TESTS.push({...QAC,...QPATS,modified:false});
  renderTests(); closeQPModal();
  document.getElementById('quickSampleInput').value='';
  document.getElementById('quickAddPreview').textContent='';
  toast('✅ Sample #'+QAC.sample+' agregado','success');
}

// SAVE WEEK
// Toggle the "unsaved tests" flag + its warning banner on the generator page.
function setGenUnsaved(v) {
  _genUnsaved = !!v;
  const b = document.getElementById('genUnsavedBanner');
  if (b) b.style.display = v ? 'flex' : 'none';
}

function saveWeek(opts) {
  opts = opts || {};
  if(!TESTS.length) { toast('No tests to save','error'); return false; }
  if(!opts.skipConfirm && !confirm('Save this week to the history?')) return false;
  const planta = document.getElementById('genPlant').value;
  const fecha  = document.getElementById('genDate').value || todayLocal();
  const by     = document.getElementById('genCollectedBy').value;
  const prodStart = (document.getElementById('genProdStart') || {}).value || '';
  const collTime  = (document.getElementById('genCollTime') || {}).value || '';
  const gap = collGapMinutes(prodStart, collTime);
  if (gap !== null && gap < COLL_MIN_MINUTES) {
    const msg = 'Collection is ' + fmtGap(gap) + ' after production start — SOP 2.4.H requires at least 3 hours.';
    if (opts.skipConfirm) toast(msg, 'error'); else if (!confirm(msg + ' Save anyway?')) return false;
  }
  const hist   = GH(); const weeks = GW();
  let nextId   = hist.length>0 ? Math.max(...hist.map(h=>h.id))+1 : 1;
  const recs   = TESTS.map(t => Object.assign({id:nextId++,fecha,planta,by,sample:t.sample,zone:t.zone,area:t.area,line:t.line,location:t.location,ecoli:t.ecoli,listeria:t.listeria,salmonella:t.salmonella,saureus:t.saureus,resultado:'Pending',retestNum:'',labNotes:''},
    prodStart ? { prodStart } : {}, collTime ? { collTime } : {}));
  SH([...hist,...recs]);
  SW([...weeks,{planta,fecha,by,count:TESTS.length,savedAt:new Date().toISOString()}]);
  // Mirror the new week to SharePoint (non-blocking; local save already done).
  // Site substitutions made in the generator (each one asked for a reason) → change history.
  (OVRS || []).forEach(o => { const r = recs.find(x => String(x.sample) === String(o.sample)); if (r) logRecordChange(r, 'override', null, null, o.reason, { changes: [{ field: o.field, from: String(o.oldVal), to: String(o.newVal) }], recordDate: fecha }); });
  syncSafe(() => syncPushRecords(recs), 'push new week');
  toast('✅ '+recs.length+' records saved','success');
  document.getElementById('btnSave')?.classList.add('done');
  setGenUnsaved(false);
  refreshDashboard(); searchHistory();
  return true;
}

// Map pin next to each generated test: green = placed on the plan, gray = not yet.
function genPinBtn(t) {
  const plant = (document.getElementById('genPlant') || {}).value || '';
  const mp = getMasterPoints().find(p => p.plant === plant && Number(p.sample) === Number(t.sample));
  if (!mp) return '';
  const on = mp.mapX != null;
  return '<button class="gen-hist gen-pin' + (on ? ' on' : '') + '" onclick="openPlaceOnMap(\'' + plant + '\',' + Number(t.sample) + ')" title="' +
    (on ? 'On the map' + (mp.mapAreaName ? ': ' + esc(mp.mapAreaName) : '') : 'Not on the map yet — click to place it') + '" aria-label="Map location"><svg class="ln" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg></button>';
}


// ── Collection time vs production start (SOP 2.4.H) ──────────────
const COLL_MIN_MINUTES = 180;   // "no sooner than 3–4 hours after production has started"
function collGapMinutes(prodStart, collTime) {
  const m = t => { const x = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return x ? +x[1] * 60 + +x[2] : null; };
  const a = m(prodStart), b = m(collTime);
  return a === null || b === null ? null : b - a;
}
const fmtGap = g => (g < 0 ? '-' : '') + Math.floor(Math.abs(g) / 60) + ' h ' + String(Math.abs(g) % 60).padStart(2, '0') + ' min';

// Complete (or correct) the times later from Records: every routine sample of that building + date.
let COLLT = null;
function openCollTime(planta, fecha) {
  const recs = GH().filter(h => h.planta === planta && h.fecha === fecha && !h.retestNum && !h.isRetest);
  if (!recs.length) return;
  COLLT = { planta, fecha };
  document.getElementById('collTimeInfo').innerHTML = '<strong>' + esc(planta) + '</strong> · ' + esc(fecha) + ' · ' + recs.length + ' routine sample' + (recs.length === 1 ? '' : 's');
  document.getElementById('ctProdStart').value = recs.find(h => h.prodStart) ? recs.find(h => h.prodStart).prodStart : '';
  document.getElementById('ctCollTime').value = recs.find(h => h.collTime) ? recs.find(h => h.collTime).collTime : '';
  document.getElementById('collTimeModal').classList.add('open');
}
function closeCollTime() { document.getElementById('collTimeModal').classList.remove('open'); COLLT = null; }
function saveCollTime() {
  if (!COLLT) return;
  const prodStart = document.getElementById('ctProdStart').value || '', collTime = document.getElementById('ctCollTime').value || '';
  const gap = collGapMinutes(prodStart, collTime);
  if (gap !== null && gap < COLL_MIN_MINUTES && !confirm('Collection is ' + fmtGap(gap) + ' after production start — SOP 2.4.H requires at least 3 hours. Save anyway?')) return;
  const hist = GH(), changed = [];
  hist.forEach(h => {
    if (h.planta !== COLLT.planta || h.fecha !== COLLT.fecha || h.retestNum || h.isRetest) return;
    if ((h.prodStart || '') === prodStart && (h.collTime || '') === collTime) return;
    if (!changed.length) COLLT.before = recSnap(h);
    h.prodStart = prodStart; h.collTime = collTime; changed.push(h);
  });
  if (changed.length) {
    SH(hist); changed.forEach(r => syncSafe(() => syncUpdateRecord(r), 'collection time'));
    // one change-history entry for the building + date (not one per sample)
    logRecordChange({ id: 0, planta: COLLT.planta, fecha: COLLT.fecha, sample: 0 }, 'collTime', COLLT.before, recSnap(changed[0]), '', { samples: changed.map(r => r.sample) });
  }
  closeCollTime();
  if (typeof searchHistory === 'function') searchHistory();
  toast(changed.length ? 'Collection time saved for ' + changed.length + ' sample' + (changed.length === 1 ? '' : 's') : 'No changes', changed.length ? 'success' : 'info');
}

// ── Sampling-times panel (clock in the generator toolbar) ─────────
function toggleTimesPop(ev) {
  if (ev) ev.stopPropagation();
  const pop = document.getElementById('timesPop'), open = !pop.classList.contains('open');
  if (open) {
    document.getElementById('gtStart').value = document.getElementById('genProdStart').value;
    document.getElementById('gtColl').value = document.getElementById('genCollTime').value;
    timesChanged();
  }
  pop.classList.toggle('open', open);
  document.getElementById('btnTimes').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) setTimeout(() => document.getElementById(document.getElementById('gtStart').value ? 'gtColl' : 'gtStart').focus(), 30);
}
let GT_PENDING = false;   // a generation is waiting for the times
const timesReady = () => !!(document.getElementById('genProdStart').value && document.getElementById('genCollTime').value);
// Guide the user: pulse the clock, open its panel and say what is missing.
function requireTimes() {
  GT_PENDING = true;
  const btn = document.getElementById('btnTimes'); if (!btn) return;
  btn.classList.remove('gt-shake'); void btn.offsetWidth; btn.classList.add('gt-shake');
  btn.addEventListener('animationend', () => btn.classList.remove('gt-shake'), { once: true });
  const pop = document.getElementById('timesPop');
  if (!pop.classList.contains('open')) toggleTimesPop();
  timesChanged();
}
// "Save": keep the times and close. If a generation was waiting, point at Generate Tests (the user clicks it).
function timesDone() {
  closeTimesPop();
  if (GT_PENDING && timesReady()) {
    GT_PENDING = false;
    const g = document.getElementById('btnGenerate');
    if (g) { g.classList.remove('gen-next'); void g.offsetWidth; g.classList.add('gen-next'); setTimeout(() => g.classList.remove('gen-next'), 2600); }
  }
}
// A new sampling day needs its own times.
function onGenDateChange() { if (document.getElementById('gtStart')) clearTimes(); else { document.getElementById('genProdStart').value = ''; document.getElementById('genCollTime').value = ''; timesChanged(); } }
function closeTimesPop() {
  const pop = document.getElementById('timesPop'); if (!pop) return;
  pop.classList.remove('open'); document.getElementById('btnTimes').setAttribute('aria-expanded', 'false');
}
function setTimeNow(id) {
  const d = new Date(); document.getElementById(id).value = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  timesChanged();
}
function clearTimes() { document.getElementById('gtStart').value = ''; document.getElementById('gtColl').value = ''; timesChanged(); }
// Keeps the hidden fields (read by saveWeek / the PDF), the meter and the clock icon in step.
function timesChanged() {
  const s = document.getElementById('gtStart'), c = document.getElementById('gtColl');
  if (s && c) { document.getElementById('genProdStart').value = s.value; document.getElementById('genCollTime').value = c.value; }
  const ps = document.getElementById('genProdStart').value, ct = document.getElementById('genCollTime').value;
  const g = collGapMinutes(ps, ct), late = g !== null && g < COLL_MIN_MINUTES;
  const btn = document.getElementById('btnTimes');
  const ready = !!(ps && ct);
  const hint = document.getElementById('gtHint'); if (hint) hint.classList.toggle('show', !ready);
  const need = document.getElementById('gtNeedMsg'); if (need) need.classList.toggle('show', !ready && GT_PENDING);
  if (btn) {
    btn.classList.toggle('gt-need', !ready);
    btn.classList.toggle('gt-set', !!(ps || ct)); btn.classList.toggle('gt-ok', g !== null && !late); btn.classList.toggle('gt-late', late);
    btn.title = !ps && !ct ? 'Sampling times — not set' : 'Production start ' + (ps || '—') + ' · collection ' + (ct || '—') + (g !== null ? ' (' + fmtGap(g) + ')' : '');
  }
  const mark = document.getElementById('gtMark'), st = document.getElementById('gtStatus');
  if (!mark || !st) return;
  if (g === null) { mark.style.display = 'none'; st.className = 'gt-status'; st.textContent = ps || ct ? 'Set both times to check the SOP window' : 'Set both times to check the SOP window'; return; }
  mark.style.display = ''; mark.style.left = Math.max(0, Math.min(100, g / 360 * 100)) + '%';
  mark.className = 'gt-mark' + (late ? ' late' : '');
  st.className = 'gt-status ' + (late ? 'late' : 'ok');
  st.textContent = g < 0 ? 'Collection is before production start — check the times'
    : late ? fmtGap(g) + ' after start — under the 3 h the SOP requires' : fmtGap(g) + ' after start — within the SOP window';
}
document.addEventListener('click', e => { const pop = document.getElementById('timesPop'); if (pop && pop.classList.contains('open') && !e.target.closest('.gt-wrap')) closeTimesPop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTimesPop(); });
document.addEventListener('DOMContentLoaded', () => { if (document.getElementById('btnTimes')) timesChanged(); });
