// Manda la notificación «Nueva tarea» al celular de cada jugadora cuando el PF le carga una tarea.
// La app marca la tarea con avisar:true; este script avisa y la deja en avisar:false.
// Lo corre el mismo workflow que los avisos de mensajes (cada pocos minutos).
const admin = require("firebase-admin");

// "./" abre la app en la misma dirección donde cada una la tiene instalada (la de Firebase o la de GitHub)
const URL_APP = "./";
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

  // Hoy y hora en Argentina (UTC-3): las tareas de un plan cargado por adelantado avisan el día que tocan, desde las 8
  const ar = new Date(Date.now() - 3 * 3600 * 1000);
  const hoy = ar.toISOString().slice(0, 10), hora = ar.getUTCHours();
  let esperan = 0, sumadas = 0;

  // Jugadoras que se registraron después de cargar un plan: se les suman las tareas que todavía no pasaron
  const progs = (await db.collection("tareas").where("prog", "==", true).get()).docs
    .filter(t => { const d = t.data(); return (d.fecha || "") >= hoy && ((d.catIds && d.catIds.length) || Object.keys(d.pend || {}).length); });
  // Solo revisa todas las jugadoras cuando cambió la cantidad de registradas o cuando se cargó un plan nuevo (para no gastar lecturas)
  const marca = db.doc("servidor/altas-tareas");
  const cuantas = (await db.collection("atletas").count().get()).data().count;
  const firma = cuantas + "|" + progs.map(t => t.id).sort().join(",");
  const m = await marca.get();
  if (progs.length && (!m.exists || m.data().firma !== firma)) {
    const atl = (await db.collection("atletas").get()).docs;
    for (const t of progs) {
      const d = t.data(), ya = new Set((d.jug || []).map(j => j.email));
      for (const a of atl) {
        const email = a.id, x = a.data();
        if (ya.has(email)) continue;
        let nota;
        if (x.player && d.pend && Object.prototype.hasOwnProperty.call(d.pend, x.player)) nota = d.pend[x.player];
        else if ((d.catIds || []).includes(x.cat)) nota = d.notaCat || "";
        if (nota === undefined) continue;
        const j = { id: x.player || "", email, nombre: x.nombre || "", cat: x.cat || "", nota };
        const up = { jug: admin.firestore.FieldValue.arrayUnion(j) };
        if (x.player && d.pend && x.player in d.pend) up["pend." + x.player] = admin.firestore.FieldValue.delete();
        await db.doc(`atletas/${email}/tareas/${t.id}`).set({ fecha: d.fecha, titulo: d.titulo || "Tarea", texto: d.texto || "", nota, creada: d.creada || Date.now(), hecha: false, prog: true });
        await t.ref.update(up);
        ya.add(email); sumadas++;
        // Si la tarea es de hoy y el aviso ya salió, se le avisa solo a ella
        if (!d.avisar && d.fecha === hoy && hora >= 8) {
          const p = await db.doc(`push/${email}`).get();
          if (p.exists) await mandar(p, { title: "Tarea de hoy", body: String(d.titulo || "Tarea") + ". Abrí la app para verla y marcala cuando la hagas.", url: URL_APP, tag: "tarea-" + t.id });
        }
      }
    }
    await marca.set({ firma, at: new Date().toISOString() });
  }

  for (const t of (await db.collection("tareas").where("avisar", "==", true).get()).docs) {
    const d = t.data();
    if (d.fecha && d.fecha > hoy) { esperan++; continue; }
    if (d.prog && d.fecha === hoy && hora < 8) { esperan++; continue; }
    // Primero se marca como avisada, así no se repite si dos ejecuciones coinciden
    await t.ref.update({ avisar: false, avisadaAt: new Date().toISOString() });
    for (const j of d.jug || []) {
      if (!j.email) continue;
      const p = await db.doc(`push/${j.email}`).get();
      if (!p.exists) { sinAviso++; continue; }
      const body = d.prog ? (corto(d.titulo, 70) + ". Abrí la app para ver tus ritmos y marcala cuando la hagas.")
        : (d.titulo ? corto(d.titulo, 60) + ". " : "") + (j.nota ? "Tu ritmo: " + corto(j.nota, 60) : "Mirala en tu inicio y marcala cuando la hagas.");
      const ok = await mandar(p, { title: d.prog ? "Tarea de hoy" : "Nueva tarea", body, url: URL_APP, tag: "tarea-" + t.id });
      if (ok) jugadoras++; else sinAviso++;
    }
  }
  console.log(`Tareas: ${jugadoras} jugadoras avisadas, ${sinAviso} sin las notificaciones activadas, ${esperan} tareas esperando su día, ${sumadas} tareas sumadas a jugadoras nuevas.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
