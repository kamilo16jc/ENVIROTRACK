// ═══════════════════════════════════════════════════════════════
// Lab forms go to the flow ONE AT A TIME, at least a minute apart.
// On 2026-11-18 four forms sent ~40 s apart reached the flow, but only two
// came out of it as e-mails. So the server spaces them out:
//   · nothing waiting and the last form left a minute ago or more → it goes now;
//   · otherwise it waits in Firestore labQueue/{id} and labQueueRun (every
//     minute) sends the oldest one — the page can be closed meanwhile.
// A form the flow refuses is tried again 2 minutes later, up to 5 times; then
// it stays "failed" (with its content) and the Submissions log says so.
// Scheduled forms ("send tomorrow at 7:00") wait here as status "scheduled"
// until their time (sendAt); they do not hold up the forms sent now. The
// e-mail (subject + body) is built by prepare() right before the form goes,
// so the greeting matches the hour it is really sent.
// labQueue and labQueueState are closed to the pages (catch-all rule).
// ═══════════════════════════════════════════════════════════════
const { onSchedule } = require("firebase-functions/v2/scheduler");

module.exports = ({ db, FieldValue, REGION, flowUrl, prepare }) => {
  const GAP_MS = Math.max(1, Number(process.env.LAB_SEND_GAP_SEC || 65)) * 1000;   // a minute + margin
  // The scheduler does not tick exactly every 60.0 s: a run that comes a few seconds early
  // waits them out (so forms are never closer than the gap) instead of skipping a whole minute.
  const EARLY_MS = Math.min(15000, GAP_MS / 2);
  const LEASE_MS = 3 * 60 * 1000, MAX_TRIES = 5;
  const RETRY_MS = Math.max(1, Number(process.env.LAB_RETRY_SEC || 120)) * 1000;
  const stateRef = () => db().collection("labQueueState").doc("state");
  const queue = () => db().collection("labQueue");
  const waitingQuery = () => queue().where("status", "in", ["queued", "sending", "scheduled"]).limit(200);
  // A scheduled form only counts once its time has come.
  const active = (d, now) => d.status !== "scheduled" || (d.nextTry || 0) <= now;

  async function postFlow(op, body) {
    if (prepare) body = await prepare(op, body);
    const url = flowUrl(op);
    if (!url) throw new Error("Flow URL not configured for " + op);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error("Flow returned HTTP " + r.status);
    return text;
  }

  // Send now, or put it in line. entry = { op, payload (JSON string), fileName, subId, lockId, by, sendToLab }.
  // sendAt (ms) in the future → it waits as "scheduled" until then.
  async function sendNowOrQueue(entry, sendAt) {
    const now = Date.now();
    if (sendAt && sendAt > now + 60000) {
      const ref = queue().doc();
      await ref.set(Object.assign({}, entry, { status: "scheduled", attempts: 0, createdAt: now, nextTry: sendAt, sendAt }));
      return { now: false, scheduled: true, id: ref.id, sendAt };
    }
    return db().runTransaction(async (tx) => {
      const st = await tx.get(stateRef());
      const last = (st.exists && st.data().lastSentAt) || 0;
      const waiting = (await tx.get(waitingQuery())).docs.filter(d => active(d.data(), now));
      if (!waiting.length && now - last >= GAP_MS) {
        tx.set(stateRef(), { lastSentAt: now }, { merge: true });
        return { now: true };
      }
      const ref = queue().doc();
      tx.set(ref, Object.assign({}, entry, { status: "queued", attempts: 0, createdAt: now, nextTry: now }));
      const ahead = waiting.length;
      const waitMs = Math.max(0, last + GAP_MS - now) + ahead * GAP_MS + 30000;
      return { now: false, id: ref.id, position: ahead + 1, waitSec: Math.ceil(waitMs / 1000) };
    });
  }

  // One form per run: the oldest one that is due.
  async function runOnce() {
    const now = Date.now();
    let hold = 0;
    const job = await db().runTransaction(async (tx) => {
      const st = await tx.get(stateRef());
      const last = (st.exists && st.data().lastSentAt) || 0;
      hold = Math.max(0, last + GAP_MS - now);
      if (hold > EARLY_MS) return null;
      const snap = await tx.get(waitingQuery());
      const due = snap.docs.map(d => Object.assign({ ref: d.ref }, d.data()))
        .filter(d => d.status === "sending" ? (d.leaseUntil || 0) < now : (d.nextTry || 0) <= now)   // "sending" + expired lease = its server died
        .sort((a, b) => (a.nextTry || a.createdAt || 0) - (b.nextTry || b.createdAt || 0) || (a.createdAt || 0) - (b.createdAt || 0));
      if (!due.length) return null;
      const j = due[0];
      tx.update(j.ref, { status: "sending", leaseUntil: now + hold + LEASE_MS, attempts: (j.attempts || 0) + 1 });
      tx.set(stateRef(), { lastSentAt: now + hold }, { merge: true });
      return j;
    });
    if (!job) return null;
    if (hold) await new Promise(r => setTimeout(r, hold));
    const tries = (job.attempts || 0) + 1;
    const sub = job.subId ? db().collection("submissions").doc(job.subId) : null;
    try {
      await postFlow(job.op || "labform", JSON.parse(job.payload));
      await job.ref.update({ status: "done", doneAt: Date.now(), payload: FieldValue.delete() });
      if (sub) await sub.update({ status: job.sendToLab ? "Sent to lab" : "Generated" }).catch(() => {});
      return { sent: job.fileName, tries };
    } catch (e) {
      const error = String((e && e.message) || e).slice(0, 200);
      if (tries >= MAX_TRIES) {
        await job.ref.update({ status: "failed", failedAt: Date.now(), error });
        if (sub) await sub.update({ status: job.sendToLab ? "Send failed" : "Fill failed" }).catch(() => {});
        if (job.lockId) await db().collection("opLocks").doc(job.lockId).delete().catch(() => {});
        console.error("[labQueue] gave up", job.fileName, error);
        return { failed: job.fileName, tries };
      }
      await job.ref.update({ status: "queued", nextTry: Date.now() + RETRY_MS, error });
      console.warn("[labQueue] will retry", job.fileName, error);
      return { retry: job.fileName, tries };
    }
  }

  const labQueueRun = onSchedule({ schedule: "every 1 minutes", region: REGION, timeoutSeconds: 120, maxInstances: 1 }, async () => {
    const r = await runOnce();
    if (r) console.log("[labQueue]", JSON.stringify(r));
  });

  // The scheduled job of a submission, for cancel / change time (null = it already left).
  async function scheduledOf(subId) {
    const snap = await queue().where("subId", "==", String(subId)).limit(5).get();
    const d = snap.docs.find(x => x.data().status === "scheduled");
    return d ? Object.assign({ ref: d.ref }, d.data()) : null;
  }

  return { sendNowOrQueue, runOnce, labQueueRun, scheduledOf, GAP_MS };
};
