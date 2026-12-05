function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "cache-control": "no-store"
    }
  });
}

export default {
  async fetch(request, env) {
    try {
      const response = await fetch(
        `${env.SUPABASE_URL}/rest/v1/news_posts?select=id&limit=1`,
        {
          headers: {
            apikey: env.SUPABASE_SECRET_KEY,
            authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`
          }
        }
      );

      if (!response.ok) {
        return jsonResponse(
          {
            ok: false,
            error: "Supabaseへの接続確認に失敗しました。"
          },
          500
        );
      }

      return jsonResponse({
        ok: true,
        service: "mitiocity-news-api",
        database: "connected"
      });
    } catch {
      return jsonResponse(
        {
          ok: false,
          error: "接続中に問題が発生しました。"
        },
        500
      );
    }
  }
};
