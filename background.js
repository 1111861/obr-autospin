import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3.1.0";

/**
 * 自动旋转 · 后台驱动
 * ------------------------------------------------------------
 * 道具只要在 metadata 里带一个数字 speed（度/秒），就会被持续旋转。
 * 旋转由 GM 端计算并写回 item.rotation，所以所有玩家看到的是同一个角度。
 *
 * 节拍器优先用同源 Worker（ticker.js）：隐藏 iframe 里的 setInterval
 * 会被浏览器压到 1 次/秒，Worker 不受这个限制。
 */

const SPEED_KEY = "com.autospin/speed";
const TICK_MS = 50; // 20 fps
const REFRESH_MS = 5000; // 每 5 秒重扫一次场景，处理增删
const STATS_MS = 2000; // 每 2 秒广播一次实际帧率

let sceneReady = false;
let isGm = false;
let speeds = new Map(); // itemId -> deg/s
let lastTick = 0;
let ticking = false;
let ticks = 0;
let statsStart = performance.now();
let startup = false;

const channel = (() => {
  try {
    return new BroadcastChannel("com.autospin/stats");
  } catch (error) {
    return null;
  }
})();

function readSpeed(item) {
  const raw = item?.metadata?.[SPEED_KEY];
  return typeof raw === "number" && Number.isFinite(raw) && raw !== 0 ? raw : 0;
}

function reportStats() {
  const now = performance.now();
  const elapsed = now - statsStart;
  if (elapsed < STATS_MS) return;
  const fps = (ticks * 1000) / elapsed;
  ticks = 0;
  statsStart = now;
  try {
    channel?.postMessage({ type: "stats", fps, count: speeds.size, gm: isGm });
  } catch (error) {
    /* 统计失败无所谓 */
  }
}

function syncBadge() {
  try {
    OBR.action.setBadgeText(speeds.size > 0 ? String(speeds.size) : undefined);
  } catch (error) {
    /* badge 只是装饰 */
  }
}

async function refresh() {
  if (!sceneReady) {
    speeds = new Map();
    syncBadge();
    return;
  }
  try {
    const items = await OBR.scene.items.getItems();
    const next = new Map();
    for (const item of items) {
      const speed = readSpeed(item);
      if (speed !== 0) next.set(item.id, speed);
    }
    speeds = next;
  } catch (error) {
    /* 场景切换中读取失败，下一轮再试 */
  }
  if (speeds.size === 0) lastTick = 0;
  syncBadge();
}

async function tick() {
  if (!sceneReady || !isGm || ticking) return;
  if (speeds.size === 0) {
    lastTick = 0;
    return;
  }

  const now = performance.now();
  if (lastTick === 0) lastTick = now;
  const dt = Math.min((now - lastTick) / 1000, 5);
  lastTick = now;
  if (dt <= 0) return;

  const ids = [...speeds.keys()];
  ticking = true;
  try {
    await OBR.scene.items.updateItems(ids, (items) => {
      for (const item of items) {
        const speed = speeds.get(item.id) ?? 0;
        if (speed === 0) continue;
        let next = (item.rotation + speed * dt) % 360;
        if (next < 0) next += 360;
        item.rotation = next;
      }
    });
    ticks += 1;
  } catch (error) {
    // 道具可能被删掉：不打断循环，等下一次 refresh 同步
  } finally {
    ticking = false;
  }
  reportStats();
}

function startInterval() {
  if (startup) return;
  startup = true;
  setInterval(() => {
    void tick();
  }, TICK_MS);
}

function startBlobWorker() {
  try {
    const source =
      "let t=null;onmessage=(e)=>{const d=e.data;if(d&&d.type==='start'){clearInterval(t);t=setInterval(()=>postMessage('tick'),d.ms||50);}else if(d==='stop'){clearInterval(t);t=null;}};";
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = () => {
      void tick();
    };
    worker.onerror = () => {
      worker.terminate();
      startInterval();
    };
    worker.postMessage({ type: "start", ms: TICK_MS });
    return true;
  } catch (error) {
    return false;
  }
}

function startTicker() {
  // 1) 同源 worker 文件（首选，CSP 允许 'self'）
  try {
    const worker = new Worker("./ticker.js");
    let fellBack = false;
    worker.onmessage = (event) => {
      if (event.data === "tick") void tick();
    };
    worker.onerror = () => {
      if (fellBack) return;
      fellBack = true;
      try {
        worker.terminate();
      } catch (error) {
        /* ignore */
      }
      if (!startBlobWorker()) startInterval();
    };
    worker.postMessage({ type: "start", ms: TICK_MS });
    return;
  } catch (error) {
    /* 继续尝试下一种 */
  }

  // 2) Blob worker（CSP 可能拦截）
  if (startBlobWorker()) return;

  // 3) 最差情况：普通定时器，会被隐藏 iframe 节流到 1 次/秒
  startInterval();
}

OBR.onReady(async () => {
  try {
    isGm = (await OBR.player.getRole()) === "GM";
  } catch (error) {
    isGm = true;
  }

  OBR.scene.onReadyChange((ready) => {
    sceneReady = ready;
    if (!ready) {
      speeds = new Map();
      lastTick = 0;
      syncBadge();
    } else {
      void refresh();
    }
  });

  try {
    sceneReady = await OBR.scene.isReady();
  } catch (error) {
    sceneReady = false;
  }

  await refresh();
  setInterval(() => {
    void refresh();
  }, REFRESH_MS);
  startTicker();
});
