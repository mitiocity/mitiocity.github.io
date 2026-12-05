"use strict";

/*
  みちを市ポータルサイト

  更新が反映されない事故を防ぐためのService Worker。
  サイト内のHTML、CSS、JavaScript、画像、音声は、
  毎回ネットワークから最新版を取得する。

  独自キャッシュは作成・削除しない。
*/

const VERSION = "mitiocity-network-only-20261205-01";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET") {
    return;
  }

  if (url.origin !== self.location.origin) {
    return;
  }

  const latestRequest = new Request(request, {
    cache: "no-store"
  });

  event.respondWith(fetch(latestRequest));
});
