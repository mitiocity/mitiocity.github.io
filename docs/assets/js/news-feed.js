"use strict";

(() => {
  const API_URL = "https://mitiocity-news-api.studiomicchicchi.workers.dev/api/news";
  const main = document.getElementById("main-content");
  const ticker = document.getElementById("news-ticker");
  const tickerText = document.getElementById("news-ticker-text");

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function safeUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function dateText(value) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString("ja-JP", {
          year: "numeric",
          month: "long",
          day: "numeric"
        });
  }

  function imageHtml(item) {
    const image = safeUrl(item.image_url);
    return image
      ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" style="max-width:100%;border-radius:12px;">`
      : "";
  }

  function renderTicker(items) {
    if (!ticker || !tickerText) return;

    if (!items.length) {
      tickerText.textContent = "現在、お知らせはありません";
      ticker.href = "#news";
      return;
    }

    tickerText.textContent = items[0].excerpt || items[0].title;
    ticker.href = `#news/${encodeURIComponent(items[0].slug)}`;
  }

  function renderList(items) {
    if (!main) return;

    const cards = items.length
      ? items.map((item) => `
          <a class="news-card" href="#news/${encodeURIComponent(item.slug)}">
            <time class="news-card__date">${escapeHtml(dateText(item.published_at))}</time>
            <strong class="news-card__title">${escapeHtml(item.title)}</strong>
            ${item.excerpt ? `<p class="news-card__excerpt">${escapeHtml(item.excerpt)}</p>` : ""}
          </a>
        `).join("")
      : "<p>現在、お知らせはありません。</p>";

    main.innerHTML = `
      <section class="page-section news-page">
        <p class="page-kicker">NEWS</p>
        <h1>お知らせ</h1>
        <div class="news-list">${cards}</div>
      </section>
    `;
  }

  function renderDetail(item) {
    if (!main) return;

    const image = imageHtml(item);
    const link = safeUrl(item.link_url);
    const imageTop = item.image_position !== "bottom" ? image : "";
    const imageBottom = item.image_position === "bottom" ? image : "";

    main.innerHTML = `
      <article class="page-section news-detail">
        <p><a href="#news">← NEWS一覧へ</a></p>
        <p class="page-kicker">NEWS</p>
        <time>${escapeHtml(dateText(item.published_at))}</time>
        <h1>${escapeHtml(item.title)}</h1>
        ${imageTop}
        ${item.excerpt ? `<p>${escapeHtml(item.excerpt)}</p>` : ""}
        <div style="white-space:pre-wrap;line-height:1.9;">${escapeHtml(item.body)}</div>
        ${imageBottom}
        ${link ? `<p><a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">関連ページを開く</a></p>` : ""}
      </article>
    `;
  }

  function route(items) {
    const hash = decodeURIComponent(location.hash || "#home");

    if (hash === "#news") {
      renderList(items);
      return;
    }

    if (hash.startsWith("#news/")) {
      const item = items.find((news) => news.slug === hash.slice(6));
      item ? renderDetail(item) : renderList(items);
    }
  }

  async function start() {
    const response = await fetch(API_URL, { cache: "no-store" });
    const data = await response.json();

    if (!response.ok || !data.ok || !Array.isArray(data.items)) return;

    renderTicker(data.items);
    route(data.items);
    window.addEventListener("hashchange", () => route(data.items));
  }

  start().catch(() => {
    /* API接続に失敗した時は既存NEWS表示を残す */
  });
})();
