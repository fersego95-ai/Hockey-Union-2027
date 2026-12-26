// Manda el recordatorio de wellness a las jugadoras que activaron el aviso
// y que todavía no lo completaron hoy.
// Se ejecuta seguido (lo llama también el workflow de avisos de mensajes, que dispara el cron externo
// cada pocos minutos), así que solo envía entre las 8:00 y las 12:59 de Argentina y una sola vez por día.
const admin = require("firebase-admin");

// "./" abre la app en la misma dirección donde cada una la tiene instalada (la de Firebase o la de GitHub)
const URL_APP = "./";

async function main() {
  if (!process.env.FIREBASE_SA) {
    console.log("Falta el secreto FIREBASE_SA en GitHub. No se envía nada.");
    return;
  }
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA)) });
  const db = admin.firestore();

  const cfg = (await db.doc("plan/config").get()).data() || {};
  if (cfg.recordatorio === "no") {
    console.log("Recordatorio pausado desde Ajustes.");
    return;
  }

  // Fecha y hora de hoy en Argentina (UTC-3), igual que la usa la app para el wellness
  const ar = new Date(Date.now() - 3 * 3600 * 1000);
  const hoy = ar.toISOString().slice(0, 10), hora = ar.getUTCHours();
  if (hora < 8 || hora > 12) { console.log(`Son las ${hora} h en Argentina: el recordatorio sale entre las 8 y las 13.`); return; }

  // Una sola vez por día, aunque lo llamen varios workflows a la vez
  const marca = db.doc("servidor/recordatorio");
  const toca = await db.runTransaction(async (t) => {
    const m = await t.get(marca);
    if (m.exists && m.data().dia === hoy) return false;
    t.set(marca, { dia: hoy, at: new Date().toISOString() }, { merge: true });
    return true;
  });
  if (!toca) { console.log(`El recordatorio de hoy (${hoy}) ya salió.`); return; }
  const subs = await db.collection("push").get();
  let enviadas = 0, yaHechas = 0, sinToken = 0;

  for (const doc of subs.docs) {
    const email = doc.id;
    if (doc.data().staff) continue; // el PF activó avisos solo para los mensajes
    const tokens = (doc.data().tokens || []).filter(Boolean);
    if (!tokens.length) { sinToken++; continue; }

    const w = await db.doc(`atletas/${email}/wellness/${hoy}`).get();
    if (w.exists) { yaHechas++; continue; }

    const res = await admin.messaging().sendEachForMulticast({
      tokens,
      data: {
        title: "Wellness de hoy",
        body: "Buen día. Tomate un minuto para completar el wellness.",
        url: URL_APP,
      },
      webpush: { headers: { Urgency: "high", TTL: "21600" } },
    });

    const vencidos = [];
    res.responses.forEach((r, i) => {
      if (r.success) return;
      const code = r.error && r.error.code;
      if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-argument") vencidos.push(tokens[i]);
    });
    if (vencidos.length) await doc.ref.update({ tokens: admin.firestore.FieldValue.arrayRemove(...vencidos) });
    if (res.successCount) enviadas++;
  }
  console.log(`Hoy ${hoy}: ${enviadas} avisos enviados, ${yaHechas} ya lo habían completado, ${sinToken} sin aviso activo.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
