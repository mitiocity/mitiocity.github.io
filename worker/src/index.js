export default {
  async fetch() {
    return new Response(
      JSON.stringify({
        ok: true,
        service: "mitiocity-news-api"
      }),
      {
        headers: {
          "content-type": "application/json; charset=UTF-8"
        }
      }
    );
  }
};
