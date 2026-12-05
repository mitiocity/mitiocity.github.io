const CORS_ORIGINS = new Set([
  "https://mitiocity.com",
  "https://mitiocity.github.io"
]);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function cors(request) {
  const origin = request.headers.get("Origin") || "";
  return {
    "access-control-allow-origin": CORS_ORIGINS.has(origin)
      ? origin
      : "https://mitiocity.com",
    "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}

function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store",
      ...cors(request)
    }
  });
}

function supabaseHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
    ...extra
  };
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(normalized + padding);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function sign(secret, value) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(value)
  );
  return base64UrlEncode(new Uint8Array(signature));
}

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function createToken(passcode) {
  const payload = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        role: "admin",
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7
      })
    )
  );

  return `${payload}.${await sign(passcode, payload)}`;
}

async function isAdmin(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return false;
  }

  const [payload, signature] = authorization.slice(7).trim().split(".");
  if (!payload || !signature) {
    return false;
  }

  if (!sameText(signature, await sign(env.ADMIN_PASSCODE, payload))) {
    return false;
  }

  try {
    const decoded = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(payload))
    );

    return (
      decoded.role === "admin" &&
      typeof decoded.exp === "number" &&
      decoded.exp > Math.floor(Date.now() / 1000)
    );
  } catch {
    return false;
  }
}

function makeSlug(value, title) {
  const cleaned = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  if (cleaned) {
    return cleaned;
  }

  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const random = crypto.randomUUID().slice(0, 8);
  return `news-${day}-${random}`;
}

function validUrl(value) {
  if (!value) {
    return true;
  }

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function postFields(payload, isNew = false) {
  const fields = {
    updated_at: new Date().toISOString()
  };

  if (isNew || payload.title !== undefined) {
    const title = String(payload.title || "").trim();
    if (!title) {
      return { error: "タイトルを入力してください。" };
    }
    fields.title = title;
  }

  if (isNew || payload.slug !== undefined) {
    fields.slug = makeSlug(payload.slug, fields.title || payload.title);
  }

  if (isNew || payload.body !== undefined) {
    fields.body = String(payload.body || "");
  }

  if (isNew || payload.excerpt !== undefined) {
    fields.excerpt = String(payload.excerpt || "").trim();
  }

  if (isNew || payload.image_url !== undefined) {
    const imageUrl = payload.image_url ? String(payload.image_url).trim() : null;
    if (!validUrl(imageUrl)) {
      return { error: "画像URLが正しくありません。" };
    }
    fields.image_url = imageUrl;
  }

  if (isNew || payload.link_url !== undefined) {
    const linkUrl = payload.link_url ? String(payload.link_url).trim() : null;
    if (!validUrl(linkUrl)) {
      return { error: "リンクURLが正しくありません。" };
    }
    fields.link_url = linkUrl;
  }

  if (isNew || payload.status !== undefined) {
    const status = payload.status === "published" ? "published" : "draft";
    fields.status = status;

    if (status === "published") {
      fields.published_at = payload.published_at || new Date().toISOString();
    } else {
      fields.published_at = null;
    }
  }

  return { fields };
}

async function readPosts(env, query) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/news_posts?${query}`, {
    headers: supabaseHeaders(env)
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/g, "") || "/";

    try {
      if (request.method === "GET" && path === "/") {
        const response = await readPosts(env, "select=id&limit=1");

        if (!response.ok) {
          return json(request, {
            ok: false,
            error: "Supabaseへの接続確認に失敗しました。"
          }, 500);
        }

        return json(request, {
          ok: true,
          service: "mitiocity-news-api",
          database: "connected"
        });
      }

      if (request.method === "GET" && path === "/api/news") {
        const query = new URLSearchParams({
          select: "id,slug,title,body,excerpt,image_url,link_url,status,published_at,created_at,updated_at",
          status: "eq.published",
          order: "published_at.desc.nullslast,created_at.desc"
        });

        const response = await readPosts(env, query.toString());

        if (!response.ok) {
          return json(request, {
            ok: false,
            error: "公開NEWSの取得に失敗しました。"
          }, 500);
        }

        return json(request, { ok: true, items: await response.json() });
      }

      if (request.method === "POST" && path === "/api/admin/login") {
        const body = await request.json().catch(() => null);
        const passcode = String(body?.passcode || "");

        if (!env.ADMIN_PASSCODE || !sameText(passcode, env.ADMIN_PASSCODE)) {
          return json(request, {
            ok: false,
            error: "合言葉が正しくありません。"
          }, 401);
        }

        return json(request, {
          ok: true,
          token: await createToken(env.ADMIN_PASSCODE)
        });
      }

      if (!path.startsWith("/api/admin/")) {
        return json(request, { ok: false, error: "見つかりません。" }, 404);
      }

      if (!(await isAdmin(request, env))) {
        return json(request, {
          ok: false,
          error: "認証が必要です。再度ログインしてください。"
        }, 401);
      }

      if (request.method === "GET" && path === "/api/admin/news") {
        const query = new URLSearchParams({
          select: "id,slug,title,body,excerpt,image_url,link_url,status,published_at,created_at,updated_at",
          order: "updated_at.desc"
        });

        const response = await readPosts(env, query.toString());

        if (!response.ok) {
          return json(request, {
            ok: false,
            error: "NEWS一覧の取得に失敗しました。"
          }, 500);
        }

        return json(request, { ok: true, items: await response.json() });
      }

      if (request.method === "POST" && path === "/api/admin/upload") {
        const form = await request.formData();
        const file = form.get("image");

        if (!(file instanceof File)) {
          return json(request, {
            ok: false,
            error: "画像ファイルを選んでください。"
          }, 400);
        }

        if (!file.type.startsWith("image/")) {
          return json(request, {
            ok: false,
            error: "画像ファイルのみ追加できます。"
          }, 400);
        }

        if (file.size > MAX_IMAGE_BYTES) {
          return json(request, {
            ok: false,
            error: "画像は8MB以下にしてください。"
          }, 400);
        }

        const extension = (
          file.type === "image/png" ? "png" :
          file.type === "image/webp" ? "webp" :
          file.type === "image/gif" ? "gif" :
          "jpg"
        );

        const objectPath = `news/${Date.now()}-${crypto.randomUUID()}.${extension}`;
        const upload = await fetch(
          `${env.SUPABASE_URL}/storage/v1/object/news-images/${objectPath}`,
          {
            method: "POST",
            headers: supabaseHeaders(env, {
              "content-type": file.type,
              "x-upsert": "false"
            }),
            body: file
          }
        );

        if (!upload.ok) {
          return json(request, {
            ok: false,
            error: "画像の保存に失敗しました。"
          }, 500);
        }

        return json(request, {
          ok: true,
          image_url: `${env.SUPABASE_URL}/storage/v1/object/public/news-images/${objectPath}`
        }, 201);
      }

      if (request.method === "POST" && path === "/api/admin/news") {
        const payload = await request.json().catch(() => null);

        if (!payload || typeof payload !== "object") {
          return json(request, {
            ok: false,
            error: "記事の内容が正しくありません。"
          }, 400);
        }

        const result = postFields(payload, true);
        if (result.error) {
          return json(request, { ok: false, error: result.error }, 400);
        }

        const response = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts`,
          {
            method: "POST",
            headers: supabaseHeaders(env, {
              "content-type": "application/json",
              Prefer: "return=representation"
            }),
            body: JSON.stringify(result.fields)
          }
        );

        if (!response.ok) {
          return json(request, {
            ok: false,
            error: "記事の保存に失敗しました。"
          }, 500);
        }

        return json(request, {
          ok: true,
          item: (await response.json())[0] || null
        }, 201);
      }

      if (request.method === "PATCH" && path.startsWith("/api/admin/news/")) {
        const id = path.slice("/api/admin/news/".length);

        if (!/^[0-9a-f-]{36}$/i.test(id)) {
          return json(request, { ok: false, error: "記事IDが正しくありません。" }, 400);
        }

        const payload = await request.json().catch(() => null);

        if (!payload || typeof payload !== "object") {
          return json(request, {
            ok: false,
            error: "更新内容が正しくありません。"
          }, 400);
        }

        const result = postFields(payload);
        if (result.error) {
          return json(request, { ok: false, error: result.error }, 400);
        }

        const response = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts?id=eq.${encodeURIComponent(id)}`,
          {
            method: "PATCH",
            headers: supabaseHeaders(env, {
              "content-type": "application/json",
              Prefer: "return=representation"
            }),
            body: JSON.stringify(result.fields)
          }
        );

        if (!response.ok) {
          return json(request, {
            ok: false,
            error: "記事の更新に失敗しました。"
          }, 500);
        }

        return json(request, {
          ok: true,
          item: (await response.json())[0] || null
        });
      }

      return json(request, { ok: false, error: "見つかりません。" }, 404);
    } catch {
      return json(request, {
        ok: false,
        error: "処理中に問題が発生しました。"
      }, 500);
    }
  }
};
