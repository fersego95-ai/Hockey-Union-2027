// Manda la notificación «Nueva tarea» al celular de cada jugadora cuando el PF le carga una tarea.
// La app marca la tarea con avisar:true; este script avisa y la deja en avisar:false.
// Lo corre el mismo workflow que los avisos de mensajes (cada pocos minutos).
const admin = require("firebase-admin");

const URL_APP = "https://fersego95-ai.github.io/Hockey-Union-2027/";
const corto = (t, n) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

async function mandar(pushDoc, data) {
  const tokens = (pushDoc.data().tokens || []).filter(Boolean);
  if (!tokens.length) return 0;
  const res = await admin.messaging().sendEachForMulticast({ tokens, data, webpush: { headers: { Urgency: "high", TTL: "86400" } } });
  const vencidos = [];
  res.responses.forEach((r, i) => {
    const code = r.error && r.error.code;
    if (!r.success && (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-argument")) vencidos.push(tokens[i]);
  });
  if (vencidos.length) await pushDoc.ref.update({ tokens: admin.firestore.FieldValue.arrayRemove(...vencidos) });
  return res.successCount ? 1 : 0;
}

async function main() {
  if (!process.env.FIREBASE_SA) { console.log("Falta el secreto FIREBASE_SA en GitHub. No se envía nada."); return; }
  if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) });
  const db = admin.firestore();
  let jugadoras = 0, sinAviso = 0;

  for (const t of (await db.collection("tareas").where("avisar", "==", true).get()).docs) {
    const d = t.data();
    // Primero se marca como avisada, así no se repite si dos ejecuciones coinciden
    await t.ref.update({ avisar: false, avisadaAt: new Date().toISOString() });
    for (const j of d.jug || []) {
      if (!j.email) continue;
      const p = await db.doc(`push/${j.email}`).get();
      if (!p.exists) { sinAviso++; continue; }
      const body = (d.titulo ? corto(d.titulo, 60) + ". " : "") + (j.nota ? "Tu ritmo: " + corto(j.nota, 60) : "Mirala en tu inicio y marcala cuando la hagas.");
      const ok = await mandar(p, { title: "Nueva tarea", body, url: URL_APP, tag: "tarea-" + t.id });
      if (ok) jugadoras++; else sinAviso++;
    }
  }
  console.log(`Tareas: ${jugadoras} jugadoras avisadas, ${sinAviso} sin las notificaciones activadas.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
