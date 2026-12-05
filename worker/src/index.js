const CORS_ORIGINS = new Set([
  "https://mitiocity.com",
  "https://mitiocity.github.io"
]);

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = CORS_ORIGINS.has(origin) ? origin : "https://mitiocity.com";

  return {
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store",
      ...getCorsHeaders(request)
    }
  });
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function signHmac(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return base64UrlEncode(new Uint8Array(sig));
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function createAdminToken(passcode) {
  const payload = {
    role: "admin",
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7
  };
  const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await signHmac(passcode, encodedPayload);
  return `${encodedPayload}.${signature}`;
}

async function verifyAdminToken(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) {
    return false;
  }
  const token = auth.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 2) {
    return false;
  }
  const [encodedPayload, signature] = parts;
  const expectedSig = await signHmac(env.ADMIN_PASSCODE, encodedPayload);
  if (!timingSafeEqual(signature, expectedSig)) {
    return false;
  }
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encodedPayload)));
    if (payload.role !== "admin") {
      return false;
    }
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function supabaseHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
    ...extra
  };
}

function makeSlug(inputSlug, title) {
  const raw = String(inputSlug || "").trim().toLowerCase();
  const cleaned = raw
    .replace(/[^a-z0-9\-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned) {
    return cleaned.slice(0, 80);
  }
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const rand = Math.random().toString(36).slice(2, 6);
  const titleHint = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return titleHint ? `news-${y}${m}${d}-${titleHint}-${rand}` : `news-${y}${m}${d}-${rand}`;
}

function isValidHttpUrl(value) {
  if (!value) {
    return true;
  }
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request)
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/g, "") || "/";

    try {
      // ヘルスチェック
      if (request.method === "GET" && path === "/") {
        const res = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts?select=id&limit=1`,
          { headers: supabaseHeaders(env) }
        );
        if (!res.ok) {
          return jsonResponse(request, { ok: false, error: "Supabaseへの接続確認に失敗しました。" }, 500);
        }
        return jsonResponse(request, {
          ok: true,
          service: "mitiocity-news-api",
          database: "connected"
        });
      }

      // 公開NEWS一覧（ポータルサイト表示用）
      if (request.method === "GET" && path === "/api/news") {
        const query = new URLSearchParams({
          select: "id,slug,title,body,excerpt,image_url,link_url,status,published_at,created_at,updated_at",
          status: "eq.published",
          order: "published_at.desc.nullslast,created_at.desc"
        });
        const res = await fetch(`${env.SUPABASE_URL}/rest/v1/news_posts?${query.toString()}`, {
          headers: supabaseHeaders(env)
        });
        if (!res.ok) {
          return jsonResponse(request, { ok: false, error: "公開NEWSの取得に失敗しました。" }, 500);
        }
        const items = await res.json();
        return jsonResponse(request, { ok: true, items });
      }

      // 管理者ログイン
      if (request.method === "POST" && path === "/api/admin/login") {
        const body = await request.json().catch(() => null);
        const passcode = String(body?.passcode || "");
        if (!env.ADMIN_PASSCODE || !timingSafeEqual(passcode, env.ADMIN_PASSCODE)) {
          return jsonResponse(request, { ok: false, error: "合言葉が正しくありません。" }, 401);
        }
        const token = await createAdminToken(env.ADMIN_PASSCODE);
        return jsonResponse(request, { ok: true, token });
      }

      // ここから下は管理者認証必須
      if (path.startsWith("/api/admin/")) {
        const authorized = await verifyAdminToken(request, env);
        if (!authorized) {
          return jsonResponse(request, { ok: false, error: "認証が必要です。再度ログインしてください。" }, 401);
        }

        // 管理用NEWS一覧（下書き＋公開）
        if (request.method === "GET" && path === "/api/admin/news") {
          const query = new URLSearchParams({
            select: "id,slug,title,body,excerpt,image_url,link_url,status,published_at,created_at,updated_at",
            order: "updated_at.desc"
          });
          const res = await fetch(`${env.SUPABASE_URL}/rest/v1/news_posts?${query.toString()}`, {
            headers: supabaseHeaders(env)
          });
          if (!res.ok) {
            return jsonResponse(request, { ok: false, error: "NEWS一覧の取得に失敗しました。" }, 500);
          }
          const items = await res.json();
          return jsonResponse(request, { ok: true, items });
        }

        // NEWS新規作成
        if (request.method === "POST" && path === "/api/admin/news") {
          const payload = await request.json().catch(() => null);
          const title = String(payload?.title || "").trim();
          const bodyText = String(payload?.body || "");
          const excerpt = String(payload?.excerpt || "").trim();
          const imageUrl = payload?.image_url ? String(payload.image_url).trim() : null;
          const linkUrl = payload?.link_url ? String(payload.link_url).trim() : null;
          const status = payload?.status === "published" ? "published" : "draft";

          if (!title) {
            return jsonResponse(request, { ok: false, error: "タイトルを入力してください。" }, 400);
          }
          if (!isValidHttpUrl(imageUrl) || !isValidHttpUrl(linkUrl)) {
            return jsonResponse(request, { ok: false, error: "URLは http:// または https:// で指定してください。" }, 400);
          }

          const nowIso = new Date().toISOString();
          const record = {
            slug: makeSlug(payload?.slug, title),
            title,
            body: bodyText,
            excerpt,
            image_url: imageUrl,
            link_url: linkUrl,
            status,
            published_at: status === "published" ? (payload?.published_at || nowIso) : null,
            updated_at: nowIso
          };

          const res = await fetch(`${env.SUPABASE_URL}/rest/v1/news_posts`, {
            method: "POST",
            headers: supabaseHeaders(env, {
              "content-type": "application/json",
              Prefer: "return=representation"
            }),
            body: JSON.stringify(record)
          });

          if (!res.ok) {
            const errText = await res.text();
            if (errText.includes("duplicate") || errText.includes("23505")) {
              return jsonResponse(request, { ok: false, error: "同じスラッグの記事が既に存在します。" }, 409);
            }
            return jsonResponse(request, { ok: false, error: "記事の保存に失敗しました。" }, 500);
          }

          const created = await res.json();
          return jsonResponse(request, { ok: true, item: created[0] || null }, 201);
        }

        // NEWS編集・公開/非公開切替
        if (request.method === "PATCH" && path.startsWith("/api/admin/news/")) {
          const id = path.slice("/api/admin/news/".length).trim();
          if (!/^[0-9a-f\-]{36}$/i.test(id)) {
            return jsonResponse(request, { ok: false, error: "記事IDが不正です。" }, 400);
          }

          const payload = await request.json().catch(() => null);
          if (!payload || typeof payload !== "object") {
            return jsonResponse(request, { ok: false, error: "更新内容が不正です。" }, 400);
          }

          const patch = {
            updated_at: new Date().toISOString()
          };

          if (payload.title !== undefined) {
            const title = String(payload.title || "").trim();
            if (!title) {
              return jsonResponse(request, { ok: false, error: "タイトルを入力してください。" }, 400);
            }
            patch.title = title;
          }

          if (payload.slug !== undefined) {
            const cleaned = makeSlug(payload.slug, patch.title || "");
            patch.slug = cleaned;
          }

          if (payload.body !== undefined) {
            patch.body = String(payload.body || "");
