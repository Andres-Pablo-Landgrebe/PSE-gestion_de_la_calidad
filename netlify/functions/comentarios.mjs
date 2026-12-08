// Comentarios de la pestaña "Conclusiones y directrices".
// GET    /api/comentarios            -> lista de comentarios publicados
// POST   /api/comentarios            -> publica un comentario (nombre, apellido y comentario obligatorios)
// DELETE /api/comentarios?id=...     -> borra un comentario (requiere la clave de moderación)
import { getStore } from "@netlify/blobs";

export const config = { path: "/api/comentarios" };

const MAX_TEXTO = 1000;
const ESPERA_MS = 30_000; // tiempo mínimo entre dos comentarios desde la misma conexión
const NOMBRE_OK = /^[\p{L}][\p{L}\p{M}' .-]{1,39}$/u;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const unaLinea = (s, max) =>
  String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const parrafo = (s, max) =>
  String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);

const huella = async (texto) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
};

const claveModeracion = () =>
  (globalThis.Netlify?.env?.get?.("CLAVE_MODERACION") ?? process.env.CLAVE_MODERACION ?? "").trim();

export default async (req, context) => {
  const store = getStore({ name: "comentarios-conclusiones", consistency: "strong" });

  if (req.method === "GET") {
    const { blobs } = await store.list({ prefix: "c/" });
    const items = (await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })))).filter(Boolean);
    items.sort((a, b) => a.fecha.localeCompare(b.fecha));
    return json({ comentarios: items.map(({ id, nombre, apellido, texto, fecha }) => ({ id, nombre, apellido, texto, fecha })) });
  }

  if (req.method === "POST") {
    let datos;
    try { datos = await req.json(); } catch { return json({ error: "No se pudo leer el comentario." }, 400); }

    // Campo trampa para robots: una persona nunca lo completa.
    if (unaLinea(datos.web, 200)) return json({ ok: true }, 201);

    const nombre = unaLinea(datos.nombre, 40);
    const apellido = unaLinea(datos.apellido, 40);
    const texto = parrafo(datos.texto, MAX_TEXTO);
    if (!NOMBRE_OK.test(nombre)) return json({ error: "Escribí tu nombre (solo letras, al menos 2)." }, 400);
    if (!NOMBRE_OK.test(apellido)) return json({ error: "Escribí tu apellido (solo letras, al menos 2)." }, 400);
    if (texto.length < 3) return json({ error: "Escribí tu comentario." }, 400);

    const origen = await huella(context?.ip || req.headers.get("x-nf-client-connection-ip") || "sin-ip");
    const ultimo = await store.get(`ip/${origen}`, { type: "json" });
    if (ultimo && Date.now() - ultimo.t < ESPERA_MS) {
      return json({ error: "Esperá unos segundos antes de publicar otro comentario." }, 429);
    }

    const ahora = new Date();
    const id = `${String(ahora.getTime()).padStart(15, "0")}-${crypto.randomUUID().slice(0, 8)}`;
    const comentario = { id, nombre, apellido, texto, fecha: ahora.toISOString() };
    await store.setJSON(`c/${id}`, comentario);
    await store.setJSON(`ip/${origen}`, { t: ahora.getTime() });
    return json({ ok: true, comentario }, 201);
  }

  if (req.method === "DELETE") {
    const clave = claveModeracion();
    if (!clave || req.headers.get("x-clave-moderacion") !== clave) {
      return json({ error: "Clave de moderación incorrecta." }, 401);
    }
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!/^\d{15}-[0-9a-f]{8}$/.test(id)) return json({ error: "Comentario no válido." }, 400);
    await store.delete(`c/${id}`);
    return json({ ok: true });
  }

  return json({ error: "Método no permitido." }, 405);
};
