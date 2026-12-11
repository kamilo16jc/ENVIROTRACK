// ═══════════════════════════════════════════════
// Printed forms are flat: white, grays and black text only —
// the Caputo logo is the one exception and keeps its colors.
// ═══════════════════════════════════════════════
function pdfLogo() { return LOGO; }

// ═══════════════════════════════════════════════
// PDF — MAIN WEEKLY FORM
// ═══════════════════════════════════════════════
function pdfHeader(doc,planta,sqf,W,margin) {
  try{doc.addImage(pdfLogo(),'JPEG',margin,5,34,17);}catch(e){}
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(0,0,0);
  doc.text('SQF # '+sqf+': '+planta+' Sample Collection Form',W/2,10,{align:'center'});
  doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(0,0,0);
  doc.text('1945 N 15th Ave, Melrose Park, IL, 60160',W/2,15,{align:'center'});
  doc.setFontSize(7.5);
  doc.text('Version: 6',W-margin,8,{align:'right'});
  doc.text('Revision: 08/30/24',W-margin,12,{align:'right'});
  doc.text('Supersedes: 09/07/23',W-margin,16,{align:'right'});
  doc.setDrawColor(0,0,0); doc.setLineWidth(0.3); doc.line(margin,24,W-margin,24);
}

function pdfMainTable(doc,rows,startY,W,margin) {
  doc.autoTable({
    head:[['Sample #','Zone','Area','Line','Location','E. Coli','Listeria','Salmonella','S. Aureus']],
    body:rows, startY, margin:{left:margin,right:margin},
    styles:{font:'helvetica',fontSize:7.5,cellPadding:2,textColor:[0,0,0],lineColor:[0,0,0],lineWidth:0.2},headStyles:{fillColor:[255,255,255],textColor:[0,0,0],fontStyle:'bold',halign:'center',fontSize:7.5,lineColor:[0,0,0],lineWidth:0.2},
    columnStyles:{0:{halign:'center',cellWidth:18},1:{halign:'center',cellWidth:12},2:{cellWidth:50,halign:'left'},3:{halign:'center',cellWidth:22},4:{cellWidth:87,halign:'left'},5:{halign:'center',cellWidth:17},6:{halign:'center',cellWidth:17},7:{halign:'center',cellWidth:19},8:{halign:'center',cellWidth:17}},
    // Lab results in the pathogen columns ("Presumptive", "<10", counts) — smaller so they fit one line
    didParseCell:c=>{ if(c.section==='body'&&c.column.index>=5&&c.cell.raw&&c.cell.raw!=='X'){ c.cell.styles.fontSize=6.6; c.cell.styles.cellPadding=1.2; c.cell.styles.valign='middle';
      if(c.cell.raw!=='Negative'&&!/^</.test(c.cell.raw)) c.cell.styles.fontStyle='bold'; } }
  });
}

function pdfDocControl(doc,startY,margin) {
  doc.autoTable({
    head:[['Document Control','','']],
    body:[['Version','Date','Action Taken'],...DOC_CONTROL.map(r=>[String(r[0]),r[1],r[2]])],
    startY, margin:{left:margin,right:margin},
    styles:{fontSize:6.8,cellPadding:1.8,textColor:[0,0,0],lineColor:[0,0,0],lineWidth:0.2},headStyles:{fillColor:[255,255,255],textColor:[0,0,0],fontStyle:'bold',halign:'center',fontSize:6.8},
    columnStyles:{0:{cellWidth:22,halign:'center'},1:{cellWidth:30,halign:'center'},2:{halign:'left'}}
  });
}

function pdfFooter(doc,W,margin) {
  const y = doc.lastAutoTable.finalY+6;
  doc.setFont('helvetica','bold'); doc.setFontSize(7.5); doc.setTextColor(0,0,0);
  doc.text('Approved By:',margin+2,y); doc.setLineWidth(0.2);
  doc.line(margin+28,y,margin+90,y);
  doc.text('Date:',margin+2,y+5); doc.line(margin+16,y+5,margin+90,y+5);
  doc.text('Confidential',W-margin,y+5,{align:'right'});
}

// Sample Collection Form designed in Taller PDF, one per building (private/swabForms:
// { "<plant>": <taller-pdf/v1 template> }). Kept in Firestore, not in the public repo,
// because the approved forms carry signatures. The template owns its document data
// (version, revision, supersedes, document control) in its sampleData.
// Buildings whose approved form is a template: never print the old hand-coded
// version for them (it is out of date) — retry, then tell the user.
const SWAB_FORM_PLANTS = ['1945', '1935', '1931E', '1931W'];
async function swabFormTemplate(planta) {
  if (typeof PdfTemplate === 'undefined' || typeof storePrivate !== 'function') return null;
  for (let i = 0; i < 4; i++) {          // right after opening the app the data layer may not be ready yet
    try {
      const d = await storePrivate('swabForms');
      const all = d ? (typeof d.json === 'string' ? JSON.parse(d.json) : d) : null;
      if (all && all[planta]) return all[planta];
      if (all && !SWAB_FORM_PLANTS.includes(planta)) return null;
    } catch (e) { console.warn('[pdf] swab form template', e); }
    if (typeof _privCache !== 'undefined') delete _privCache.swabForms;   // forms updated while the app was open → read them again
    if (i < 3) await new Promise(r => setTimeout(r, i ? 1200 : 0));
  }
  return null;
}

// Download right on the click: a download that comes seconds after the click
// (form read from the database + images loaded) is treated by Chrome as an
// "automatic download" and can be blocked silently. So, as soon as the tests
// are generated, the building's form and its images are loaded ahead.
const _swabImgs = {};        // logo / signatures of the forms, loaded once
const _swabTplReady = {};    // building → form already loaded
function preloadSwabForm(planta) {
  if (!planta) return;
  swabFormTemplate(planta).then(tpl => {
    if (!tpl) return;
    _swabTplReady[planta] = tpl;
    return swabFormDoc(tpl, planta, todayLocal(), '', '', '', []);   // warms the image cache
  }).catch(e => console.warn('[pdf] preload swab form', e));
}

// "Download again": the exported PDF stays in memory; a click on the button
// downloads it right inside the click, which the browser never blocks.
let LAST_SWAB_PDF = null;    // { name, blob }
function _swabExported(doc, pdfName) {
  doc.save(pdfName + '.pdf');
  try { LAST_SWAB_PDF = { name: pdfName + '.pdf', blob: doc.output('blob') }; } catch (e) { LAST_SWAB_PDF = null; }
  const n = document.getElementById('genPdfAgain'), t = document.getElementById('genPdfAgainTxt');
  if (n && LAST_SWAB_PDF) { if (t) t.textContent = pdfName + '.pdf exported. Not in your Downloads?'; n.style.display = 'flex'; }
  syncSafe(() => savePdfToSharePoint(pdfName, doc), 'save generator pdf');
  toast('✅ PDF exported','success');
  document.getElementById('btnPDF')?.classList.add('done');
}
function downloadSwabAgain() {
  if (!LAST_SWAB_PDF) return;
  const url = URL.createObjectURL(LAST_SWAB_PDF.blob);
  const a = document.createElement('a'); a.href = url; a.download = LAST_SWAB_PDF.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function hideSwabAgain() {
  LAST_SWAB_PDF = null;
  const n = document.getElementById('genPdfAgain'); if (n) n.style.display = 'none';
}

// The Sample Collection Form: the building's template + the week's tests (X on the tested pathogens).
function swabFormDoc(tpl, planta, fecha, by, prodStart, collTime, tests) {
  const meta = tpl.sampleData || {};
  return PdfTemplate.render(tpl, {
    plant: planta, sqf: SQF_NUMS[planta]||'2.4.H', version: meta.version || '', revision: meta.revision || '', supersedes: meta.supersedes || '',
    docControl: Array.isArray(meta.docControl) ? meta.docControl : [],
    date: fecha ? new Date(fecha+'T12:00:00').toLocaleDateString('en-US') : '',
    collectedBy: by, prodStart: prodStart || '', collTime: collTime || '',
    tests: tests.map(t => ({ sample: String(t.sample), zone: String(t.zone), area: t.area || '', line: String(t.line || 'N/A'), location: t.location || '',
      ecoli: t.ecoli ? 'X' : '', listeria: t.listeria ? 'X' : '', salmonella: t.salmonella ? 'X' : '', saureus: t.saureus ? 'X' : '' }))
  }, { images: _swabImgs }).then(doc => {
    Object.keys(_swabImgs).forEach(k => { if (_swabImgs[k] && _swabImgs[k].error) delete _swabImgs[k]; });   // a failed image is tried again next time
    return doc;
  });
}

async function exportPDF() {
  if(!TESTS.length) { toast('Generate tests first','error'); return; }
  const planta = document.getElementById('genPlant').value;
  const fecha  = document.getElementById('genDate').value;
  const by     = document.getElementById('genCollectedBy').value;
  const sqf    = SQF_NUMS[planta]||'2.4.H';
  const tpl = _swabTplReady[planta] || await swabFormTemplate(planta);   // already loaded when the tests were generated
  if (!tpl && SWAB_FORM_PLANTS.includes(planta)) { toast('Could not load the ' + planta + ' form — check the connection and try again', 'error'); return; }
  if (tpl) {
    try {
      const doc = await swabFormDoc(tpl, planta, fecha, by, (document.getElementById('genProdStart') || {}).value, (document.getElementById('genCollTime') || {}).value, TESTS);
      if (doc.templateWarnings && doc.templateWarnings.length) console.warn('[pdf] template', doc.templateWarnings);
      _swabExported(doc, namePdfGenerator(planta, fecha));
      return;
    } catch (e) { console.warn('[pdf] template render failed', e); toast('Could not create the PDF — try again', 'error'); return; }
  }
  const {jsPDF} = window.jspdf;
  const doc = new jsPDF({orientation:'landscape',unit:'mm',format:'letter'});
  const W=279.4, margin=10;
  pdfHeader(doc,planta,sqf,W,margin);
  const dateStr = fecha ? new Date(fecha+'T12:00:00').toLocaleDateString('en-US') : '';
  doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(0,0,0);
  doc.text(planta+' Sample Collection Form',W/2,29,{align:'center'});
  doc.setFont('helvetica','normal'); doc.setFontSize(8);
  doc.text('Date Sampled: '+dateStr+' ('+planta+')',margin+2,34);
  const rows = TESTS.map(t=>[String(t.sample),String(t.zone),t.area,String(t.line||'N/A'),t.location,t.ecoli?'X':'',t.listeria?'X':'',t.salmonella?'X':'',t.saureus?'X':'']);
  pdfMainTable(doc,rows,37,W,margin);
  const fy = doc.lastAutoTable.finalY+5;
  doc.setFont('helvetica','bold'); doc.setFontSize(8); doc.setTextColor(0,0,0);
  doc.text('Samples Collected By/Date:',margin+2,fy);
  doc.setFont('helvetica','normal');
  doc.text('  '+by+' / '+dateStr, margin+2+doc.getTextWidth('Samples Collected By/Date:'),fy);
  // SOP 2.4.H: collection no sooner than 3–4 h after production starts
  const ps = (document.getElementById('genProdStart') || {}).value || '', ct = (document.getElementById('genCollTime') || {}).value || '';
  const tx = W - margin - 120;
  const lbl = (label, value, x) => {
    doc.setFont('helvetica','bold'); doc.text(label, x, fy); const w = doc.getTextWidth(label + ' ');   // width in the bold font
    doc.setFont('helvetica','normal'); doc.text(value || '________', x + w, fy);
  };
  lbl('Production start:', ps, tx); lbl('Collection time:', ct, tx + 58);
  pdfDocControl(doc,fy+6,margin);
  pdfFooter(doc,W,margin);
  const pdfName = namePdfGenerator(planta, fecha);
  doc.save(pdfName + '.pdf');
  syncSafe(() => savePdfToSharePoint(pdfName, doc), 'save generator pdf');
  toast('✅ PDF exported','success');
  document.getElementById('btnPDF')?.classList.add('done');
}

// ═══════════════════════════════════════════════
// PDF — RETEST FORM
// ═══════════════════════════════════════════════
function exportRetestPDF(id) {
  const h = GH().find(r => r.id===id);
  if(!h) return;
  // Result confirmed by the lab: the form only comes from Completed Forms, with the watermark.
  if (h.resultado === 'Negative' || h.resultado === 'Positive') { toast('Result confirmed — download this form from Completed Forms', 'info'); return; }
  const { doc, rn, kind } = buildRetestDoc(h);
  const pdfName = namePdfRetest(h.planta, h.fecha, h.sample, rn, kind);
  doc.save(pdfName + '.pdf');
  if (typeof markRetestPdf === 'function') { markRetestPdf(h); if (typeof loadRetests === 'function') loadRetests(); }
  syncSafe(() => savePdfToSharePoint(pdfName, doc), 'save retest pdf');
  toast('✅ '+kind+' #'+rn+' PDF exported for Sample #'+(h.sample||h.location),'success');
}

// opts.plain: the form as it was collected — X on the tested pathogens, no lab results.
function buildRetestDoc(h, opts) {
  const hist = GH();

  // Get the original positive record
  const orig = h.originalId ? hist.find(r => r.id===h.originalId) : null;

  // Retest / vector number from the record itself ("Retest #2" / "Vector #2" → 2)
  const rn = parseInt(String(h.retestNum || '').replace(/\D/g, ''), 10) || 1;
  const kind = (typeof labKindOf === 'function') ? labKindOf(h) : 'Retest';   // 'Retest' | 'Vector'

  // Key dates and info
  const retestDate  = new Date(h.fecha+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric'});
  const origDate    = orig ? new Date(orig.fecha+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric'}) : h.fecha;
  const posRec      = orig || h;
  const failedBact  = (typeof labPositiveText === 'function' && labPositiveText(posRec)) || posRec.failedPathogensLabel || '—';
  const sqf         = SQF_NUMS[h.planta]||'2.4.H';

  const {jsPDF} = window.jspdf;
  const doc = new jsPDF({orientation:'landscape',unit:'mm',format:'letter'});
  const W=279.4, M=10;

  // ── Header ────────────────────────────────────────────────────────────
  pdfHeader(doc, h.planta, sqf, W, M);

  // ── Sub-header: Retest title ──────────────────────────────────────────
  const y = 32.5;
  doc.setDrawColor(190,190,190); doc.setLineWidth(0.3);
  doc.line(M,y+20,W-M,y+20);

  // Retest / vector number — plain text
  doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(0,0,0);
  doc.text(kind.toUpperCase()+' #'+rn, M, y+8);

  // Title
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(0,0,0);
  doc.text('Environmental Monitoring — '+(kind==='Vector'?'Vector Sampling':'Retest')+' Collection Form', M+40, y+8);

  // Original positive info row
  doc.setFont('helvetica','normal'); doc.setFontSize(7.5); doc.setTextColor(110,110,110);
  doc.text('Original positive:', M+40, y+14.5);
  doc.setFont('helvetica','bold'); doc.setTextColor(0,0,0);
  doc.text(origDate+'  |  Failed: '+failedBact, M+40+doc.getTextWidth('Original positive: '), y+14.5);

  // Retest date (right side)
  doc.setFont('helvetica','normal'); doc.setTextColor(110,110,110);
  doc.text(kind+' date:', W-M-90, y+8);
  doc.setFont('helvetica','bold'); doc.setTextColor(0,0,0);
  doc.text(retestDate, W-M-90+doc.getTextWidth(kind+' date: '), y+8);
  doc.setFont('helvetica','normal'); doc.setTextColor(110,110,110);
  doc.text('Collected by:', W-M-90, y+14.5);
  doc.setFont('helvetica','bold'); doc.setTextColor(0,0,0);
  doc.text('_______________________', W-M-90+doc.getTextWidth('Collected by: '), y+14.5);

  // ── Table ─────────────────────────────────────────────────────────────
  // Tested pathogens show "X" until the lab result is recorded, then the result itself.
  const res  = !(opts && opts.plain) && (typeof labResultsForPrint === 'function') ? labResultsForPrint(h) : null;
  const cell = k => res && res[k] ? labCellText(k, res[k]) : (h[k] ? 'X' : '');
  const rows = [[String(h.sample),String(h.zone),h.area,String(h.line||'N/A'),h.location,
    cell('ecoli'), cell('listeria'), cell('salmonella'), cell('saureus')]];
  pdfMainTable(doc, rows, 57, W, M);
  if (res) {
    doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(110,110,110);
    doc.text((h.resultado === 'Pending' ? 'Presumptive result - awaiting the lab confirmation.' : 'Lab result: ' + h.resultado + '.') + ' E. coli / S. aureus in CFU/sponge (<10 = none detected).', M + 2, doc.lastAutoTable.finalY + 4);
  }

  // ── Doc control + footer ──────────────────────────────────────────────
  const tableEnd = doc.lastAutoTable.finalY + 4;
  pdfDocControl(doc, tableEnd+4, M);
  pdfFooter(doc, W, M);
  return { doc, rn, kind };
}

// ═══════════════════════════════════════════════
// PDF — HISTORY EXPORT
// ═══════════════════════════════════════════════
function exportHistoryPDF() {
  const f = id => (document.getElementById(id) || {}).value || '';
  const p = f('fPlant'), smp = f('fSample').trim(), d = f('fFrom'), u = f('fTo'), r = f('fResult');
  const hist = GH().filter(h =>
    (!p || h.planta === p) && (!smp || String(h.sample).includes(smp)) &&
    (!d || h.fecha >= d) && (!u || h.fecha <= u) && (!r || h.resultado === r))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || String(a.planta).localeCompare(String(b.planta)) || (a.sample || 0) - (b.sample || 0));
  if (!hist.length) { toast('No data to export', 'error'); return; }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const W = 279.4, PH = doc.internal.pageSize.getHeight(), M = 10;
  const INK = [0, 0, 0], MUT = [110, 110, 110], LINE = [200, 200, 200], HEAD = [242, 242, 242];
  const fmt = iso => { const x = new Date(iso + 'T12:00:00'); return isNaN(x) ? (iso || '') : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
  const now = new Date();
  const stamp = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' + now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const who = (typeof CU !== 'undefined' && CU && (CU.displayName || CU.email)) || '';

  // ── Header ──
  try { doc.addImage(pdfLogo(), 'JPEG', M, 7, 30, 15); } catch (e) {}
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...INK);
  doc.text('Environmental Test History', M + 36, 14);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUT);
  doc.text('Caputo Foods - Environmental Monitoring Program (SQF 2.4.H)', M + 36, 19.5);
  doc.setFontSize(8);
  doc.text('Generated ' + stamp, W - M, 13, { align: 'right' });
  if (who) doc.text('by ' + who, W - M, 17.5, { align: 'right' });
  doc.setDrawColor(...INK); doc.setLineWidth(0.3); doc.line(M, 25, W - M, 25);

  // ── Filters + summary ──
  const period = d || u ? (d ? fmt(d) : 'Start') + ' - ' + (u ? fmt(u) : 'Today') : 'All dates';
  const filters = [['Building', p || 'All'], ['Sample', smp || 'All'], ['Period', period], ['Result', r || 'All']];
  let x = M;
  doc.setFontSize(8);
  filters.forEach(([k, v]) => {
    doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUT); doc.text(k + ':', x, 31);
    const kw = doc.getTextWidth(k + ': ');
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text(v, x + kw, 31);
    x += kw + doc.getTextWidth(v) + 9;
  });
  // Same split as the Dashboard and Reports: routine tests, retests apart.
  const routine = hist.filter(h => !h.retestNum && !h.isRetest);
  const cnt = k => routine.filter(h => h.resultado === k).length;
  const stats = [['Tests', routine.length], ['Retests', hist.length - routine.length], ['Negative', cnt('Negative')], ['Positive', cnt('Positive')], ['Pending', cnt('Pending')]];
  const bw = 23, bx0 = W - M - stats.length * (bw + 3) + 3;
  stats.forEach(([k, v], i) => {
    const bx = bx0 + i * (bw + 3);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.rect(bx, 28, bw, 11);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...INK); doc.text(String(v), bx + 3, 34);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(...MUT); doc.text(k.toUpperCase(), bx + 3, 37.5);
  });

  // ── Table ──
  const MARK = '\u0001';   // pathogen tested → drawn as a filled dot
  // retestNum may be "Retest #2", "Vector #1" or just "2"
  const typeOf = h => { const rn = String(h.retestNum || '').trim();
    if (!rn) return h.isRetest ? 'Retest' : 'Routine';
    return /^\d+$/.test(rn) ? 'Retest #' + rn : rn; };
  doc.autoTable({
    startY: 43, margin: { left: M, right: M, top: 14, bottom: 14 },
    head: [['Date', 'Bldg', 'Sample', 'Zone', 'Area', 'Line', 'Location', 'E. coli', 'Listeria', 'Salm.', 'S. aureus', 'Result', 'Type']],
    body: hist.map(h => {
      // Per-test lab result when recorded; a dot = tested, result pending.
      const res = (typeof labResultsForPrint === 'function') ? labResultsForPrint(h) : null;
      const cell = k => res && res[k] ? labCellText(k, res[k]) : (h[k] ? MARK : '');
      return [fmt(h.fecha), h.planta, h.sample ? '#' + h.sample : '—', h.zone || '—', h.area || '', h.line || '',
        h.location || '', cell('ecoli'), cell('listeria'), cell('salmonella'), cell('saureus'),
        h.resultado || 'Pending', typeOf(h)];
    }),
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 7.6, cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }, textColor: INK, lineColor: LINE, lineWidth: 0.2, valign: 'middle', overflow: 'linebreak' },
    headStyles: { fillColor: HEAD, textColor: INK, fontStyle: 'bold', fontSize: 7.4, valign: 'middle' },
    alternateRowStyles: { fillColor: [250, 250, 250] },
    columnStyles: {
      0: { cellWidth: 22 }, 1: { cellWidth: 14, halign: 'center' }, 2: { cellWidth: 15, halign: 'center', fontStyle: 'bold' },
      3: { cellWidth: 11, halign: 'center' }, 4: { cellWidth: 30 }, 5: { cellWidth: 20 }, 6: { cellWidth: 'auto' },
      7: { cellWidth: 16, halign: 'center' }, 8: { cellWidth: 17, halign: 'center' }, 9: { cellWidth: 17, halign: 'center' }, 10: { cellWidth: 17, halign: 'center' },
      11: { cellWidth: 19, halign: 'center' }, 12: { cellWidth: 21, halign: 'center' }
    },
    didParseCell: c => {
      if (c.section === 'head' && c.column.index >= 1 && c.column.index !== 4 && c.column.index !== 5 && c.column.index !== 6) c.cell.styles.halign = 'center';
      if (c.section !== 'body') return;
      if (c.cell.raw === MARK) c.cell.text = [''];
      if (c.column.index >= 7 && c.column.index <= 10 && c.cell.raw && c.cell.raw !== MARK) {
        c.cell.styles.fontSize = 6.8; c.cell.styles.cellPadding = { top: 2, bottom: 2, left: 1, right: 1 };
        if (c.cell.raw === 'Negative' || /^</.test(c.cell.raw)) c.cell.styles.textColor = MUT; else c.cell.styles.fontStyle = 'bold';
      }
      if (c.column.index === 11 && c.cell.raw === 'Positive') c.cell.styles.fontStyle = 'bold';
      if (c.column.index === 11 && c.cell.raw === 'Pending') c.cell.styles.textColor = MUT;
      if (c.column.index === 12 && c.cell.raw === 'Routine') c.cell.styles.textColor = MUT;
    },
    didDrawCell: c => {
      if (c.section === 'body' && c.cell.raw === MARK) {
        doc.setFillColor(...INK); doc.circle(c.cell.x + c.cell.width / 2, c.cell.y + c.cell.height / 2, 1.1, 'F');
      }
    }
  });

  // ── Legend under the table ──
  let ly = doc.lastAutoTable.finalY + 5;
  if (ly > PH - 14) { doc.addPage(); ly = 18; }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MUT);
  doc.text('E. coli / S. aureus: count in CFU/sponge (<10 = none detected). Listeria / Salmonella: Negative or Positive. Presumptive = awaiting the lab confirmation. Dot = tested, result pending.', M, ly);

  // ── Footer on every page ──
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.2); doc.line(M, PH - 9, W - M, PH - 9);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MUT);
    doc.text('Caputo Foods - Environmental Test History - Confidential', M, PH - 5);
    doc.text('Page ' + i + ' of ' + pages, W - M, PH - 5, { align: 'right' });
  }

  doc.save('Test History ' + todayLocal() + '.pdf');
  toast('PDF exported — ' + hist.length + ' record' + (hist.length === 1 ? '' : 's'), 'success');
}
