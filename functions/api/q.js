// functions/api/q.js
// Butuh: KV binding bernama DB, dan secret/env var bernama ADMIN_KEY

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

const isAdmin = (request, env) => {
  const k = request.headers.get("x-key") || "";
  return !!env.ADMIN_KEY && k === env.ADMIN_KEY;
};

async function readAll(env) {
  const raw = await env.DB.get("items");
  return raw ? JSON.parse(raw) : [];
}

async function writeAll(env, items) {
  await env.DB.put("items", JSON.stringify(items));
}

// hanya terima JPEG (halaman sudah mengubah semua gambar jadi JPEG)
function decodeImage(data) {
  const prefix = "data:image/jpeg;base64,";
  if (typeof data !== "string" || !data.startsWith(prefix) || data.length > 1400000) return null;
  try {
    const bytes = Uint8Array.from(atob(data.slice(prefix.length)), (c) => c.charCodeAt(0));
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? bytes : null;
  } catch {
    return null;
  }
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: "KV binding DB belum di-set" }, 500);

  // id acak dan cuma muncul di daftar setelah dijawab (kecuali untuk admin)
  const imgId = new URL(request.url).searchParams.get("img");
  if (imgId) {
    const img = await env.DB.get("img:" + imgId, "arrayBuffer");
    if (!img) return new Response("not found", { status: 404 });
    return new Response(img, {
      headers: {
        "content-type": "image/jpeg",
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    });
  }

  const items = await readAll(env);
  const list = isAdmin(request, env) ? items : items.filter((i) => i.a || i.aimg);
  return json(list.sort((a, b) => b.t - a.t));
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "KV binding DB belum di-set" }, 500);
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad json" }, 400); }
  const q = String(body.q || "").trim().slice(0, 300);
  const name = String(body.name || "").trim().slice(0, 30);
  if (!q) return json({ error: "empty" }, 400);

  const id = crypto.randomUUID();
  const item = { id, name, q, a: "", t: Date.now() };
  if (body.img) {
    const bytes = decodeImage(body.img);
    if (!bytes) return json({ error: "bad image" }, 400);
    await env.DB.put("img:" + id, bytes);
    item.img = true;
  }

  const items = await readAll(env);
  items.push(item);
  await writeAll(env, items);
  return json({ ok: true });
}

export async function onRequestPut({ request, env }) {
  if (!isAdmin(request, env)) return json({ error: "forbidden" }, 403);
  const { id, a, img, removeImg } = await request.json();
  const items = await readAll(env);
  const it = items.find((i) => i.id === id);
  if (!it) return json({ error: "not found" }, 404);
  it.a = String(a || "").trim().slice(0, 2000);
  if (img) {
    const bytes = decodeImage(img);
    if (!bytes) return json({ error: "bad image" }, 400);
    await env.DB.put("img:" + id + "-a", bytes);
    it.aimg = Date.now();
  } else if (removeImg) {
    await env.DB.delete("img:" + id + "-a");
    delete it.aimg;
  }
  await writeAll(env, items);
  return json({ ok: true });
}

export async function onRequestDelete({ request, env }) {
  if (!isAdmin(request, env)) return json({ error: "forbidden" }, 403);
  const { id } = await request.json();
  const all = await readAll(env);
  const items = all.filter((i) => i.id !== id);
  await writeAll(env, items);
  if (items.length < all.length) {
    await env.DB.delete("img:" + id);
    await env.DB.delete("img:" + id + "-a");
  }
  return json({ ok: true });
}
