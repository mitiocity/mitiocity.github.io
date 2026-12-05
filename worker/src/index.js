const ORIGINS = new Set([
  "https://mitiocity.com",
  "https://mitiocity.github.io"
]);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const NEWS_SELECT =
  "id,slug,title,body,excerpt,image_url,image_position,link_url,status,published_at,created_at,updated_at";

function cors(request) {
  const origin = request.headers.get("Origin") || "";

  return {
    "access-control-allow-origin": ORIGINS.has(origin)
      ? origin
      : "https://mitiocity.com",
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
    "access-control-max-age": "86400",
    vary: "Origin"
  };
}

function response(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store",
      ...cors(request)
    }
  });
}

function headers(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SECRET_KEY,
    Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
    ...extra
  };
}

function encodeBase64Url(bytes) {
  let value = "";

  for (const byte of bytes) {
    value += String.fromCharCode(byte);
  }

  return btoa(value)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(normalized + padding);

  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function hmac(secret, value) {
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

  return encodeBase64Url(new Uint8Array(signature));
}

function sameText(a, b) {
  if (
    typeof a !== "string" ||
    typeof b !== "string" ||
    a.length !== b.length
  ) {
    return false;
  }

  let difference = 0;

  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }

  return difference === 0;
}

async function token(passcode) {
  const payload = encodeBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        role: "admin",
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7
      })
    )
  );

  return `${payload}.${await hmac(passcode, payload)}`;
}

async function authenticated(request, env) {
  const authorization = request.headers.get("Authorization") || "";

  if (!authorization.startsWith("Bearer ")) {
    return false;
  }

  const [payload, signature] = authorization.slice(7).trim().split(".");

  if (!payload || !signature) {
    return false;
  }

  if (!sameText(signature, await hmac(env.ADMIN_PASSCODE, payload))) {
    return false;
  }

  try {
    const decoded = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(payload))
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

function slug(value) {
  const cleaned = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return cleaned ||
    `news-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 8)}`;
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

function validId(value) {
  return /^[0-9a-f-]{36}$/i.test(value);
}

function imagePath(imageUrl, env) {
  const prefix =
    `${env.SUPABASE_URL}/storage/v1/object/public/news-images/`;

  return imageUrl && imageUrl.startsWith(prefix)
    ? imageUrl.slice(prefix.length)
    : "";
}

function fields(payload, isNew = false) {
  const result = { updated_at: new Date().toISOString() };

  if (isNew || payload.title !== undefined) {
    const title = String(payload.title || "").trim();

    if (!title) {
      return { error: "タイトルを入力してください。" };
    }

    result.title = title;
  }

  if (isNew || payload.slug !== undefined) {
    result.slug = slug(payload.slug);
  }

  if (isNew || payload.body !== undefined) {
    result.body = String(payload.body || "");
  }

  if (isNew || payload.excerpt !== undefined) {
    result.excerpt = String(payload.excerpt || "").trim();
  }

  if (isNew || payload.image_url !== undefined) {
    const imageUrl = payload.image_url
      ? String(payload.image_url).trim()
      : null;

    if (!validUrl(imageUrl)) {
      return { error: "画像URLが正しくありません。" };
    }

    result.image_url = imageUrl;
  }

  if (isNew || payload.image_position !== undefined) {
    result.image_position =
      payload.image_position === "bottom" ? "bottom" : "top";
  }

  if (isNew || payload.link_url !== undefined) {
    const linkUrl = payload.link_url
      ? String(payload.link_url).trim()
      : null;

    if (!validUrl(linkUrl)) {
      return { error: "リンクURLが正しくありません。" };
    }

    result.link_url = linkUrl;
  }

  if (isNew || payload.status !== undefined) {
    result.status = payload.status === "published" ? "published" : "draft";
    result.published_at = result.status === "published"
      ? (payload.published_at || new Date().toISOString())
      : null;
  }

  return { result };
}

async function getPost(env, id) {
  const query = new URLSearchParams({
    id: `eq.${id}`,
    select: NEWS_SELECT
  });

  const res = await fetch(
    `${env.SUPABASE_URL}/rest/v1/news_posts?${query}`,
    { headers: headers(env) }
  );

  if (!res.ok) {
    return null;
  }

  return (await res.json())[0] || null;
}

async function removeStorageImage(env, imageUrl) {
  const path = imagePath(imageUrl, env);

  if (!path) {
    return true;
  }

  const res = await fetch(
    `${env.SUPABASE_URL}/storage/v1/object/news-images`,
    {
      method: "DELETE",
      headers: headers(env, {
        "content-type": "application/json"
      }),
      body: JSON.stringify({
        prefixes: [path]
      })
    }
  );

  return res.ok;
}

async function updatePost(env, id, values) {
  return fetch(
    `${env.SUPABASE_URL}/rest/v1/news_posts?id=eq.${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: headers(env, {
        "content-type": "application/json",
        Prefer: "return=representation"
      }),
      body: JSON.stringify(values)
    }
  );
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: cors(request)
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/g, "") || "/";

    try {
      if (request.method === "GET" && path === "/") {
        const res = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts?select=id&limit=1`,
          { headers: headers(env) }
        );

        return res.ok
          ? response(request, {
              ok: true,
              service: "mitiocity-news-api",
              database: "connected"
            })
          : response(request, {
              ok: false,
              error: "Supabaseへの接続確認に失敗しました。"
            }, 500);
      }

      if (request.method === "GET" && path === "/api/news") {
        const query = new URLSearchParams({
          select: NEWS_SELECT,
          status: "eq.published",
          order: "published_at.desc.nullslast,created_at.desc"
        });

        const res = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts?${query}`,
          { headers: headers(env) }
        );

        if (!res.ok) {
          return response(request, {
            ok: false,
            error: "公開NEWSの取得に失敗しました。"
          }, 500);
        }

        return response(request, {
          ok: true,
          items: await res.json()
        });
      }

      if (request.method === "POST" && path === "/api/admin/login") {
        const body = await request.json().catch(() => null);
        const passcode = String(body?.passcode || "");

        if (!env.ADMIN_PASSCODE || !sameText(passcode, env.ADMIN_PASSCODE)) {
          return response(request, {
            ok: false,
            error: "合言葉が正しくありません。"
          }, 401);
        }

        return response(request, {
          ok: true,
          token: await token(env.ADMIN_PASSCODE)
        });
      }

      if (!path.startsWith("/api/admin/")) {
        return response(request, {
          ok: false,
          error: "見つかりません。"
        }, 404);
      }

      if (!(await authenticated(request, env))) {
        return response(request, {
          ok: false,
          error: "認証が必要です。再度ログインしてください。"
        }, 401);
      }

      if (request.method === "GET" && path === "/api/admin/news") {
        const query = new URLSearchParams({
          select: NEWS_SELECT,
          order: "updated_at.desc"
        });

        const res = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts?${query}`,
          { headers: headers(env) }
        );

        if (!res.ok) {
          return response(request, {
            ok: false,
            error: "NEWS一覧の取得に失敗しました。"
          }, 500);
        }

        return response(request, {
          ok: true,
          items: await res.json()
        });
      }

      if (request.method === "POST" && path === "/api/admin/upload") {
        const form = await request.formData();
        const file = form.get("image");

        if (!(file instanceof File)) {
          return response(request, {
            ok: false,
            error: "画像ファイルを選んでください。"
          }, 400);
        }

        if (!file.type.startsWith("image/")) {
          return response(request, {
            ok: false,
            error: "画像ファイルのみ追加できます。"
          }, 400);
        }

        if (file.size > MAX_IMAGE_BYTES) {
          return response(request, {
            ok: false,
            error: "画像は8MB以下にしてください。"
          }, 400);
        }

        const extension =
          file.type === "image/png" ? "png" :
          file.type === "image/webp" ? "webp" :
          file.type === "image/gif" ? "gif" :
          "jpg";

        const objectPath =
          `news/${Date.now()}-${crypto.randomUUID()}.${extension}`;

        const upload = await fetch(
          `${env.SUPABASE_URL}/storage/v1/object/news-images/${objectPath}`,
          {
            method: "POST",
            headers: headers(env, {
              "content-type": file.type,
              "x-upsert": "false"
            }),
            body: file
          }
        );

        if (!upload.ok) {
          return response(request, {
            ok: false,
            error: "画像の保存に失敗しました。"
          }, 500);
        }

        return response(request, {
          ok: true,
          image_url:
            `${env.SUPABASE_URL}/storage/v1/object/public/news-images/${objectPath}`
        }, 201);
      }

      if (request.method === "POST" && path === "/api/admin/news") {
        const payload = await request.json().catch(() => null);

        if (!payload || typeof payload !== "object") {
          return response(request, {
            ok: false,
            error: "記事の内容が正しくありません。"
          }, 400);
        }

        const parsed = fields(payload, true);

        if (parsed.error) {
          return response(request, {
            ok: false,
            error: parsed.error
          }, 400);
        }

        const res = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts`,
          {
            method: "POST",
            headers: headers(env, {
              "content-type": "application/json",
              Prefer: "return=representation"
            }),
            body: JSON.stringify(parsed.result)
          }
        );

        if (!res.ok) {
          return response(request, {
            ok: false,
            error: "記事の保存に失敗しました。"
          }, 500);
        }

        return response(request, {
          ok: true,
          item: (await res.json())[0] || null
        }, 201);
      }

      if (
        request.method === "DELETE" &&
        path.startsWith("/api/admin/news/") &&
        path.endsWith("/image")
      ) {
        const id = path
          .slice("/api/admin/news/".length, -"/image".length)
          .replace(/\/+$/g, "");

        if (!validId(id)) {
          return response(request, {
            ok: false,
            error: "記事IDが正しくありません。"
          }, 400);
        }

        const post = await getPost(env, id);

        if (!post) {
          return response(request, {
            ok: false,
            error: "記事が見つかりません。"
          }, 404);
        }

        if (!(await removeStorageImage(env, post.image_url))) {
          return response(request, {
            ok: false,
            error: "画像ファイルの削除に失敗しました。"
          }, 500);
        }

        const res = await updatePost(env, id, {
          image_url: null,
          updated_at: new Date().toISOString()
        });

        if (!res.ok) {
          return response(request, {
            ok: false,
            error: "記事から画像を外せませんでした。"
          }, 500);
        }

        return response(request, {
          ok: true,
          item: (await res.json())[0] || null
        });
      }

      if (
        request.method === "DELETE" &&
        path.startsWith("/api/admin/news/")
      ) {
        const id = path.slice("/api/admin/news/".length);

        if (!validId(id)) {
          return response(request, {
            ok: false,
            error: "記事IDが正しくありません。"
          }, 400);
        }

        const post = await getPost(env, id);

        if (!post) {
          return response(request, {
            ok: false,
            error: "記事が見つかりません。"
          }, 404);
        }

        if (!(await removeStorageImage(env, post.image_url))) {
          return response(request, {
            ok: false,
            error: "添付画像の削除に失敗しました。記事は削除していません。"
          }, 500);
        }

        const res = await fetch(
          `${env.SUPABASE_URL}/rest/v1/news_posts?id=eq.${encodeURIComponent(id)}`,
          {
            method: "DELETE",
            headers: headers(env)
          }
        );

        if (!res.ok) {
          return response(request, {
            ok: false,
            error: "記事の削除に失敗しました。"
          }, 500);
        }

        return response(request, {
          ok: true
        });
      }

      if (request.method === "PATCH" && path.startsWith("/api/admin/news/")) {
        const id = path.slice("/api/admin/news/".length);

        if (!validId(id)) {
          return response(request, {
            ok: false,
            error: "記事IDが正しくありません。"
          }, 400);
        }

        const payload = await request.json().catch(() => null);

        if (!payload || typeof payload !== "object") {
          return response(request, {
            ok: false,
            error: "更新内容が正しくありません。"
          }, 400);
        }

        const parsed = fields(payload);

        if (parsed.error) {
          return response(request, {
            ok: false,
            error: parsed.error
          }, 400);
        }

        const res = await updatePost(env, id, parsed.result);

        if (!res.ok) {
          return response(request, {
            ok: false,
            error: "記事の更新に失敗しました。"
          }, 500);
        }

        return response(request, {
          ok: true,
          item: (await res.json())[0] || null
        });
      }

      return response(request, {
        ok: false,
        error: "見つかりません。"
      }, 404);
    } catch {
      return response(request, {
        ok: false,
        error: "処理中に問題が発生しました。"
      }, 500);
    }
  }
};
