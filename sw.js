// 每次改完代码、重新发布之前，务必把这个版本号 +1。
// 原因：assets/app.js 和 assets/index.css 的文件名是不带 hash 的固定名，
// 浏览器只会因为 sw.js 这个文件"字节变了"才认为有新版本；不 +1 的话，
// 老用户会一直吃缓存里的旧 app.js（要连开两次才慢慢换成新的，还可能
// 出现 index.html 与 app.js 版本对不上的中间态）。+1 之后 install 会重新
// 预缓存整个外壳，activate 再删掉旧缓存，用户下次打开就是干净的新版。
const CACHE_NAME = "frame-coach-v27";

// M0.7：全部改成「相对于本 Service Worker 的作用域」的写法。
// 这样同一份产物放在域名根目录，或放在任意子目录（例如 GitHub Pages 的
// /frame-coach-site/），离线缓存与导航回退都能自动算对，不需要改代码。
const SHELL_URL = new URL("./", self.registration.scope).href;
const APP_SHELL = [
  "./",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./hero-travel-portrait.webp",
  "./gallery-portrait.webp",
  "./gallery-landscape.webp",
  "./gallery-street.webp",
  "./gallery-waterfall.webp",
  "./gallery-food.webp",
  "./gallery-architecture.webp",
  "./lesson-thirds.webp",
  "./lesson-focal-lengths.webp",
  "./lesson-astia.webp",
  "./vlog-shot-01.webp",
  "./vlog-shot-02.webp",
  "./vlog-shot-03.webp",
  "./vlog-shot-04.webp",
  "./vlog-shot-05.webp",
  "./vlog-shot-06.webp",
  "./exposure-daylight.webp",
  "./exposure-daylight-f4.webp",
  "./exposure-daylight-f11.webp",
  "./exposure-sunny.webp",
  "./exposure-sunny-f4.webp",
  "./exposure-sunny-f11.webp",
  "./exposure-dusk.webp",
  "./exposure-dusk-f4.webp",
  "./exposure-dusk-f11.webp",
  // 自托管字体（只预缓存 latin 子集，中文由系统字体兜底；离线时字体缺失只会退化不难看）
  "./fonts/fonts.css",
  "./fonts/geist/geist-98bbbccb.woff2",
  "./fonts/geist-mono/geist-mono-013b2f2f.woff2"
];

async function seedOfflineShell() {
  const cache = await caches.open(CACHE_NAME);
  const page = await fetch(new Request(SHELL_URL, { cache: "reload" }));
  if (!page.ok) throw new Error("app shell unavailable");
  await cache.put(SHELL_URL, page.clone());
  const html = await page.text();
  const linkedAssets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => {
      try {
        return new URL(match[1], SHELL_URL).href;
      } catch {
        return "";
      }
    })
    .filter((value) => {
      if (!value) return false;
      const url = new URL(value);
      return url.origin === self.location.origin && /\.(?:js|css)(?:\?|$)/i.test(url.pathname);
    });
  // M5b 修正：APP_SHELL 里的 "./fonts/fonts.css" 与 index.html 里链到的绝对地址是
  // 同一个文件，但字符串不同，Set 去重去不掉 —— Cache.addAll() 遇到重复请求会抛
  // InvalidStateError 并让整个预缓存失败。所以先统一解析成绝对 URL，再去重。
  const shellTargets = [...new Set(
    [...APP_SHELL.filter((value) => value !== "./"), ...linkedAssets]
      .map((value) => new URL(value, SHELL_URL).href)
  )];
  await cache.addAll(shellTargets);
}

self.addEventListener("install", (event) => {
  event.waitUntil(seedOfflineShell());
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/@") || url.pathname.startsWith("/__") || url.pathname.includes("vite")) return;

  if (request.mode === "navigate") {
    // M0.8：导航改成「缓存优先 + 后台更新」。
    // 原来的 network-first（先联网、失败才回退缓存）在没网时会先卡到 TCP 超时，
    // 离线打开要等十几秒；现在只要有缓存就立刻返回，网络可用时再静默更新。
    const cachePromise = caches.open(CACHE_NAME);
    const network = fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          cachePromise.then((cache) => cache.put(SHELL_URL, response.clone()));
        }
        return response;
      })
      .catch(() => null);
    event.respondWith((async () => {
      const cache = await cachePromise;
      const cached = await cache.match(SHELL_URL);
      if (cached) return cached;
      const fresh = await network;
      return fresh || new Response("offline and no cached shell", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    })());
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "DOWNLOAD_OFFLINE") return;
  const resources = Array.isArray(event.data.resources) ? event.data.resources : [];
  const safeResources = resources.filter((value) => {
    try {
      return new URL(value, self.location.origin).origin === self.location.origin;
    } catch {
      return false;
    }
  });
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const targets = [...new Set([...APP_SHELL, ...safeResources])];
    const results = await Promise.allSettled(targets.map(async (target) => {
      const request = new Request(target, { cache: "reload" });
      const response = await fetch(request);
      if (!response.ok) throw new Error("failed " + target);
      await cache.put(request, response);
    }));
    const failedCore = targets.some((target, index) => {
      const core = target === "./" || /\.(?:js|css)(?:\?|$)/i.test(target);
      return core && results[index].status === "rejected";
    });
    event.ports[0]?.postMessage({ ok: !failedCore });
  })().catch(() => event.ports[0]?.postMessage({ ok: false })));
});
