import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3.1.0";

/**
 * 自动旋转 · 后台驱动 v2
 * ------------------------------------------------------------
 * 关键改动（相比 v1）：
 * 1) 角度按"时间 → 绝对角度"计算：angle = base + speed * (now - t0)，
 *    不再依赖上一帧的角度累加，网络慢时也不会累积误差或忽快忽慢。
 * 2) 不再串行等待：允许 2 个更新请求同时在飞，突破 IPC 往返延迟造成的 10 帧瓶颈。
 * 3) 手动旋转道具时会自动"重新基准"，不会被强行拉回去。
 */

const SPEED_KEY = "com.autospin/speed";
const VERSION = "v3";
const TICK_MS = 40; // 目标 25 次/秒
const REFRESH_MS = 5000;
const STATS_MS = 2000;
const MAX_IN_FLIGHT = 2; // 同时在飞的更新请求上限

let sceneReady = false;
let isGm = false;
let inFlight = 0;
let ticks = 0;
let statsStart = performance.now();
let startup = false;

/** id -> { speed, base, t0 } */
const phases = new Map();
/** id -> 上一次发出的角度 */
const lastSent = new Map();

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

function wrap(angle) {
  let value = angle % 360;
  if (value < 0) value += 360;
  return value;
}

function angleDiff(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function angleAt(phase, now) {
  return wrap(phase.base + (phase.speed * (now - phase.t0)) / 1000);
}

function reportStats() {
  const now = performance.now();
  const elapsed = now - statsStart;
  if (elapsed < STATS_MS) return;
  const fps = (ticks * 1000) / elapsed;
  ticks = 0;
  statsStart = now;
  try {
    channel?.postMessage({ type: "stats", fps, count: phases.size, gm: isGm, version: VERSION });
  } catch (error) {
    /* 统计失败无所谓 */
  }
}

function syncBadge() {
  try {
    OBR.action.setBadgeText(phases.size > 0 ? String(phases.size) : undefined);
  } catch (error) {
    /* badge 只是装饰 */
  }
}

async function refresh() {
  if (!sceneReady) {
    phases.clear();
    lastSent.clear();
    syncBadge();
    return;
  }
  try {
    const items = await OBR.scene.items.getItems();
    const now = performance.now();
    const seen = new Set();
    for (const item of items) {
      const speed = readSpeed(item);
      if (speed === 0) continue;
      seen.add(item.id);
      const existing = phases.get(item.id);
      if (!existing || existing.speed !== speed) {
        phases.set(item.id, { speed, base: item.rotation, t0: now });
        lastSent.set(item.id, item.rotation);
      }
    }
    for (const id of [...phases.keys()]) {
      if (!seen.has(id)) {
        phases.delete(id);
        lastSent.delete(id);
      }
    }
  } catch (error) {
    /* 场景切换中读取失败，下一轮再试 */
  }
  syncBadge();
}

async function tick() {
  if (!sceneReady || !isGm || phases.size === 0) return;
  if (inFlight >= MAX_IN_FLIGHT) return;

  const now = performance.now();
  const ids = [];
  const targets = new Map();
  for (const [id, phase] of phases) {
    ids.push(id);
    targets.set(id, angleAt(phase, now));
  }

  inFlight += 1;
  try {
    await OBR.scene.items.updateItems(ids, (items) => {
      for (const item of items) {
        const phase = phases.get(item.id);
        const target = targets.get(item.id);
        if (!phase || target === undefined) continue;

        const sent = lastSent.get(item.id);
        // 容差随速度放大：一帧本来就会走 speed*0.04 度，别把它误判成"手动旋转"
        const tolerance = Math.max(15, Math.abs(phase.speed) * 0.6);
        if (sent !== undefined && angleDiff(sent, item.rotation) > tolerance) {
          // 被手动转过：以当前角度为新基准，这一帧照常写入目标角
          phase.base = item.rotation;
          phase.t0 = now;
        }

        item.rotation = angleAt(phase, now);
        lastSent.set(item.id, item.rotation);
      }
    });
    ticks += 1;
  } catch (error) {
    /* 道具可能被删掉：等下一次 refresh */
  } finally {
    inFlight -= 1;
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
      "let t=null;onmessage=(e)=>{const d=e.data;if(d&&d.type==='start'){clearInterval(t);t=setInterval(()=>postMessage('tick'),d.ms||40);}else if(d==='stop'){clearInterval(t);t=null;}};";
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

  if (startBlobWorker()) return;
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
      phases.clear();
      lastSent.clear();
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
