// ═══════════════════════════════════════════════════════════════
// LAB E-MAIL — subject + HTML body of the e-mail that carries a lab form.
// Built on the server right before the form goes to the flow (so the greeting
// matches the hour it is really sent, also for scheduled forms). The flow saves
// it next to the form as "<file>.xlsx.json" and the lab-submission flow uses it.
//   · Outlook truncates every data: URI at 4096 characters → the logo is in strips
//     (labemail-logos.js), each under that.
//   · Everything that matters for layout is in inline styles (some editors drop
//     width/align attributes).
//   · Names, phone numbers and addresses come from Firestore private/labEmail,
//     never from this public repo.
// ═══════════════════════════════════════════════════════════════
const LOGOS = require("./labemail-logos");

const PAT = { ecoli: "E. coli", listeria: "Listeria", salmonella: "Salmonella", saureus: "S. aureus" };
const PAT_ORDER = ["ecoli", "listeria", "salmonella", "saureus"];
const TZ = "America/Chicago";
const FONT = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const INK = "#1a1f24", MUT = "#6b7378", LINE = "#e7eaec", TEAL = "#0f5f63", BODY = "#3a4249";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dateObj = (s) => new Date(s + "T12:00:00Z");
const mdy = (s) => isDate(s) ? s.slice(5, 7) + "/" + s.slice(8, 10) + "/" + s.slice(0, 4) : "";
const longDate = (s, weekday) => isDate(s)
  ? dateObj(s).toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }, weekday ? { weekday: "long", month: "long" } : {}))
  : "";
const time12 = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return "";
  const h = +m[1], ap = h < 12 ? "AM" : "PM";
  return ((h % 12) || 12) + ":" + m[2] + " " + ap;
};
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);

// "Retest" | "Vector" | "" (routine form), from what the page sent.
function kindOf(b) {
  if (b.type !== "Retest") return "";
  return /^V/i.test(String(b.retestNum || "")) ? "Vector" : "Retest";
}
const roundOf = (b) => String(b.retestNum || "").replace(/\D/g, "") || "1";

// One line per sample, in the order of the form: { sample, note, zone, pats:Set }.
function samplesOf(rows) {
  const out = [], by = new Map();
  (rows || []).forEach((r) => {
    const site = String(r.site == null ? "" : r.site);
    let s = by.get(site);
    if (!s) {
      const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(site);   // "208 (Retest 1)" → 208 + Retest 1
      s = { sample: m ? m[1] : site, note: m ? m[2] : "", zone: r.zone, pats: new Set() };
      by.set(site, s); out.push(s);
    }
    if (PAT[r.pathogen]) s.pats.add(r.pathogen);
  });
  return out;
}

// Default subject — the page builds the same one (js/labform.js labEmailSubject).
function defaultSubject(b, rows) {
  const kind = kindOf(b), samples = samplesOf(rows), bldg = String(b.building || "");
  const pick = isDate(b.pickupDate) ? " · Pickup " + mdy(b.pickupDate) : "";
  if (kind) {
    return kind + " #" + roundOf(b) + " · Caputo Cheese Bldg " + bldg + " · Sample " +
      (samples[0] ? samples[0].sample : String(b.sample || "")) + " · " + mdy(b.collectionDate) + pick;
  }
  return "Sample submission · Caputo Cheese Bldg " + bldg + " · " + mdy(b.collectionDate) + " · " +
    plural(samples.length, "sample", "samples") + " / " + plural((rows || []).length, "test", "tests") + pick;
}

function greeting(now) {
  const h = +new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }).format(now);
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// b = the labform body (after the server checked it); cfg = private/labEmail; now = send time.
function buildLabEmail(b, cfg, now) {
  cfg = cfg || {};
  now = now || new Date();
  let rows = [];
  try { rows = JSON.parse(b.rowsJson || "[]"); } catch (e) { rows = []; }
  const info = b.emailInfo || {};
  const kind = kindOf(b), round = roundOf(b), samples = samplesOf(rows);
  const bldg = String(b.building || "");
  const sig = ((cfg.signatures || {})[String(b.submittedByEmail || "").toLowerCase()]) || {};
  const senderName = sig.name || b.submittedByName || "";
  const subject = String(b.emailSubject || "").trim() || defaultSubject(b, rows);

  const fact = (k, v, sub, raw) => '<td width="33%" valign="top" style="width:33%;vertical-align:top;padding:0 10px 0 0">' +
    '<div style="font-size:11px;color:' + MUT + ';letter-spacing:.4px">' + esc(k) + "</div>" +
    '<div style="font-size:15px;padding-top:3px;color:' + INK + '">' + (raw ? v : esc(v || "—")) + "</div>" +
    (sub ? '<div style="font-size:13px;color:' + MUT + ';padding-top:1px">' + esc(sub) + "</div>" : "") + "</td>";
  const gap = '<tr><td colspan="3" style="height:14px;line-height:14px;font-size:0">&nbsp;</td></tr>';

  const collected = longDate(b.collectionDate) + (time12(info.collectedTime) ? " · " + time12(info.collectedTime) : "");
  const zones = {};
  samples.forEach((s) => { if (s.zone !== "" && s.zone != null) zones[s.zone] = (zones[s.zone] || 0) + 1; });
  const zoneTxt = Object.keys(zones).sort().map((z) => esc("Z" + z + " · " + zones[z])).join("&nbsp;&nbsp;&nbsp;") || "—";
  const facility = ((cfg.facilities || {})[bldg]) || "";
  const program = kind === "Vector" ? "Vector sampling #" + round : kind === "Retest" ? "Corrective retest #" + round : "Routine monitoring";

  const row1 = fact("COLLECTED", collected) + fact("PICKUP", isDate(b.pickupDate) ? longDate(b.pickupDate) : "—") + fact("BY", info.collectedBy || senderName);
  const row2 = fact("FACILITY", "Caputo Cheese · Bldg " + bldg, facility) + fact("PROGRAM", program) +
    (kind ? fact("ORIGINAL POSITIVE", isDate(info.originalDate) ? longDate(info.originalDate) : "—", info.originalResult || "")
          : fact("ZONES", zoneTxt, "", true));

  // Samples table: one line per sample, a dot under each test asked for.
  const dot = '<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:' + TEAL + '"></span>';
  const cell = (inner, extra) => '<td align="center" style="text-align:center;padding:8px 0;border-top:1px solid ' + LINE + (extra || "") + '">' + inner + "</td>";
  const head = '<tr><td width="32%" style="width:32%;padding:0 0 8px;font-size:11px;color:' + MUT + ';letter-spacing:.4px">SAMPLE</td>' +
    PAT_ORDER.map((p) => '<td align="center" width="17%" style="width:17%;text-align:center;padding:0 0 8px;font-size:11px;color:' + MUT + ';letter-spacing:.4px">' + PAT[p] + "</td>").join("") + "</tr>";
  const body = samples.map((s) => '<tr><td style="padding:8px 0;border-top:1px solid ' + LINE + ';font-size:14px;color:' + INK + '"><strong>' + esc(s.sample) + "</strong>" +
    (s.zone !== "" && s.zone != null ? ' <span style="color:' + MUT + ';font-size:12px">&nbsp;Z' + esc(s.zone) + "</span>" : "") +
    (s.note ? ' <span style="color:' + MUT + ';font-size:12px">&nbsp;· ' + esc(s.note) + "</span>" : "") + "</td>" +
    PAT_ORDER.map((p) => cell(s.pats.has(p) ? dot : "")).join("") + "</tr>").join("");
  const last = samples.length > 1
    ? '<tr><td style="padding:10px 0 0;border-top:1px solid ' + LINE + ';font-size:13px;color:' + MUT + '">Total</td>' +
      PAT_ORDER.map((p) => '<td align="center" style="text-align:center;padding:10px 0 0;border-top:1px solid ' + LINE + ';font-size:13px;font-weight:600;color:' + INK + '">' +
        samples.filter((s) => s.pats.has(p)).length + "</td>").join("") + "</tr>"
    : '<tr>' + ["", "", "", "", ""].map(() => '<td style="border-top:1px solid ' + LINE + ';font-size:0;line-height:0;height:1px">&nbsp;</td>').join("") + "</tr>";

  const intro = kind
    ? "Please find attached a " + kind.toLowerCase() + " submission form. The details are below."
    : "Please find attached the environmental sample submission form. The details are below.";
  const pickLine = isDate(b.pickupDate) ? " The samples will be ready for pickup on " + longDate(b.pickupDate, true) + "." : "";

  const strips = LOGOS.CAP_STRIPS.map((s, i) => '<img src="data:image/png;base64,' + s.b64 + '" width="' + LOGOS.CAP_W + '" height="' + s.h + '" alt="' + (i ? "" : "CAPUTO") +
    '" style="display:block;border:0;margin:0;padding:0;width:' + LOGOS.CAP_W + "px;height:" + s.h + 'px;font-size:0;line-height:0">').join("");
  const signature = '<div style="font-weight:700;color:' + INK + '">' + esc(senderName) + "</div>" +
    (sig.title ? '<div style="font-weight:700;color:' + INK + '">' + esc(sig.title) + "</div>" : "") +
    '<div style="padding:10px 0 8px;line-height:0;font-size:0">' + strips + "</div>" +
    (cfg.website ? '<a href="https://' + esc(cfg.website) + '" style="color:#1155cc;text-decoration:underline">' + esc(cfg.website) + "</a><br>" : "") +
    (sig.mobile ? '<span style="color:#7a7f83">m: ' + esc(sig.mobile) + "</span><br>" : "") +
    (cfg.office ? '<span style="color:#7a7f83">' + esc(cfg.office) + "</span>" : "");
  const attached = esc(String(b.fileName || "") + ".xlsx");
  const title = kind ? kind + " #" + round + " — Building " + bldg : "Building " + bldg;
  const subTitle = kind
    ? plural(samples.length, "sample", "samples") + " · " + plural(rows.length, "test", "tests")
    : plural(samples.length, "environmental sponge", "environmental sponges") + " · " + plural(rows.length, "test", "tests");

  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:#f4f5f6;font-family:' + FONT + ";color:" + INK + '">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#f4f5f6"><tr><td align="center" style="text-align:center;padding:32px 12px">' +
    '<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;margin:0 auto;text-align:left;background:#ffffff;font-family:' + FONT + '">' +
    '<tr><td style="padding:36px 40px 0;font-size:15px;line-height:1.65;color:' + BODY + '">' + greeting(now) + ",<br>" + esc(intro + pickLine) + "</td></tr>" +
    '<tr><td style="padding:28px 40px 0"><div style="font-size:12px;letter-spacing:1.6px;color:' + TEAL + ';font-weight:600">' + (kind ? kind.toUpperCase() + " SUBMISSION" : "SAMPLE SUBMISSION") + "</div>" +
    '<div style="font-size:26px;font-weight:600;padding-top:8px;color:' + INK + '">' + esc(title) + "</div>" +
    '<div style="font-size:15px;color:' + MUT + ';padding-top:4px">' + esc(subTitle) + "</div></td></tr>" +
    '<tr><td style="padding:28px 40px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid ' + LINE + ";border-bottom:1px solid " + LINE + '"><tr><td style="padding:16px 0">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%"><tr>' + row1 + "</tr>" + gap + "<tr>" + row2 + "</tr></table></td></tr></table></td></tr>" +
    '<tr><td style="padding:28px 40px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%">' + head + body + last + "</table></td></tr>" +
    '<tr><td style="padding:30px 40px 0;font-size:14px;line-height:1.7;color:' + BODY + '">Thank you,</td></tr>' +
    '<tr><td style="padding:18px 40px 0;font-size:14px;line-height:1.55">' + signature + "</td></tr>" +
    '<tr><td style="padding:30px 40px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%"><tr>' +
    '<td valign="bottom" style="vertical-align:bottom;font-size:11px;color:#a3a9ad">Attached: ' + attached + "</td>" +
    '<td valign="bottom" align="right" width="' + LOGOS.ENV.w + '" style="vertical-align:bottom;text-align:right;width:' + LOGOS.ENV.w + 'px"><img src="data:image/png;base64,' + LOGOS.ENV.b64 +
    '" width="' + LOGOS.ENV.w + '" height="' + LOGOS.ENV.h + '" alt="Envirotrack" style="display:block;border:0;width:' + LOGOS.ENV.w + "px;height:" + LOGOS.ENV.h + 'px;font-family:Arial,sans-serif;font-size:10px;color:#b5babd"></td></tr></table></td></tr>' +
    "</table></td></tr></table></body></html>";
  return { subject: subject.slice(0, 250), html };
}

module.exports = { buildLabEmail, defaultSubject, samplesOf };
