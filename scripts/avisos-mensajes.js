// Manda la notificación al celular cuando hay mensajes nuevos en el chat jugadora ↔ preparador físico.
// La app marca en chats/{mail} "pendAt" (mensaje para la jugadora) o "pendPF" (mensaje para el PF).
// Lo corre GitHub Actions cada 5 minutos (GitHub a veces lo demora unos minutos más).
const admin = require("firebase-admin");

// "./" abre la app en la misma dirección donde cada una la tiene instalada (la de Firebase o la de GitHub)
const URL_APP = "./";

async function mandar(db, pushDoc, data) {
  const tokens = (pushDoc.data().tokens || []).filter(Boolean);
  if (!tokens.length) return 0;
  const res = await admin.messaging().sendEachForMulticast({ tokens, data, webpush: { headers: { Urgency: "high", TTL: "86400" } } });
  const vencidos = [];
  res.responses.forEach((r, i) => {
    const code = r.error && r.error.code;
    if (!r.success && (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-argument")) vencidos.push(tokens[i]);
  });
  if (vencidos.length) await pushDoc.ref.update({ tokens: admin.firestore.FieldValue.arrayRemove(...vencidos) });
  return res.successCount;
}
const corto = t => { t = String(t || ""); return t.length > 120 ? t.slice(0, 117) + "…" : t; };

async function main() {
  if (!process.env.FIREBASE_SA) { console.log("Falta el secreto FIREBASE_SA en GitHub. No se envía nada."); return; }
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) });
  const db = admin.firestore();
  let n = 0;

  // Mensajes del PF para cada jugadora
  for (const c of (await db.collection("chats").where("pendAt", "==", true).get()).docs) {
    const p = await db.doc(`push/${c.id}`).get();
    if (p.exists) n += await mandar(db, p, { title: "Mensaje del profe", body: corto(c.data().ultTxt), url: URL_APP, tag: "chat" });
    await c.ref.update({ pendAt: false });
  }
  // Mensajes de las jugadoras para el PF (a los dispositivos donde activó los avisos)
  const pf = (await db.collection("chats").where("pendPF", "==", true).get()).docs;
  if (pf.length) {
    const staff = (await db.collection("push").where("staff", "==", true).get()).docs;
    for (const c of pf) {
      const d = c.data(), nombre = d.nombre || c.id;
      for (const s of staff) n += await mandar(db, s, { title: `Mensaje de ${nombre}`, body: corto(d.ultTxt), url: URL_APP + "#mensajes", tag: "chat" });
      await c.ref.update({ pendPF: false });
    }
  }
  console.log(`${n} notificaciones de mensajes enviadas.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
