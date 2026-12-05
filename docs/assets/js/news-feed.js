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

  function dateText(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("ja-JP", {
      year: "numeric",
      month: "long",
      day: "numeric"
    });
  }

  function safeUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function renderTicker(items) {
    if (!ticker || !tickerText || !items[0]) return;
    const item = items[0];
    tickerText.textContent = item.excerpt || item.title;
    ticker.href = `#news/${encodeURIComponent(item.slug)}`;
  }

  function renderList(items) {
    if (!main) return;

    const cards = items.length
      ? items.map((item) => {
          const image = safeUrl(item.image_url);
          return `
            <a class="news-card" href="#news/${encodeURIComponent(item.slug)}">
              ${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy">` : ""}
              <time class="news-card__date">${escapeHtml(dateText(item.published_at))}</time>
              <strong class="news-card__title">${escapeHtml(item.title)}</strong>
              ${item.excerpt ? `<p class="news-card__excerpt">${escapeHtml(item.excerpt)}</p>` : ""}
            </a>
          `;
        }).join("")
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

    const image = safeUrl(item.image_url);
    const link = safeUrl(item.link_url);

    main.innerHTML = `
      <article class="page-section news-detail">
        <p><a href="#news">← NEWS一覧へ</a></p>
        <p class="page-kicker">NEWS</p>
        <time>${escapeHtml(dateText(item.published_at))}</time>
        <h1>${escapeHtml(item.title)}</h1>
        ${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" style="max-width:100%;border-radius:12px;">` : ""}
        ${item.excerpt ? `<p>${escapeHtml(item.excerpt)}</p>` : ""}
        <div style="white-space:pre-wrap;line-height:1.9;">${escapeHtml(item.body)}</div>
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
      const slug = hash.slice("#news/".length);
      const item = items.find((news) => news.slug === slug);

      if (item) {
        renderDetail(item);
      } else {
        renderList(items);
      }
    }
  }

  async function start() {
    const response = await fetch(API_URL, { cache: "no-store" });
    const data = await response.json();

    if (!response.ok || !data.ok || !Array.isArray(data.items)) {
      return;
    }

    renderTicker(data.items);
    route(data.items);

    window.addEventListener("hashchange", () => route(data.items));
  }

  start().catch(() => {
    /* 通信できない時は、既存のNEWS表示を残す */
  });
})();
