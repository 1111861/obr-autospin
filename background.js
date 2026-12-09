import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3.1.0";

/**
 * 自动旋转 · 后台驱动
 * ------------------------------------------------------------
 * 道具只要在 metadata 里带一个数字 speed（度/秒），就会被持续旋转。
 * 旋转由 GM 端计算并写回 item.rotation，所以所有玩家看到的是同一个角度。
 */

const SPEED_KEY = "com.autospin/speed";
const TICK_MS = 50; // 20 fps
const REFRESH_MS = 1000; // 每秒重扫一次场景，处理增删

let sceneReady = false;
let isGm = false;
let speeds = new Map(); // itemId -> deg/s
let lastTime = 0;
let busy = false;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function readSpeed(item) {
  const raw = item?.metadata?.[SPEED_KEY];
  return typeof raw === "number" && Number.isFinite(raw) && raw !== 0 ? raw : 0;
}

async function refresh() {
  if (!sceneReady) {
    speeds = new Map();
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
    lastTime = performance.now();
    syncBadge(next.size);
  } catch (error) {
    speeds = new Map();
  }
}

function syncBadge(count) {
  try {
    OBR.action.setBadgeText(count > 0 ? String(count) : undefined);
  } catch (error) {
    /* badge 只是装饰，失败无所谓 */
  }
}

async function tick() {
  if (!sceneReady || !isGm || busy || speeds.size === 0) return;

  const now = performance.now();
  const dt = clamp((now - lastTime) / 1000, 0, 0.5);
  lastTime = now;
  if (dt <= 0) return;

  const ids = [...speeds.keys()];
  busy = true;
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
  } catch (error) {
    // 道具被删掉时 ids 会失效，下一轮 refresh 会重建
    speeds = new Map();
    syncBadge(0);
  } finally {
    busy = false;
  }
}

/**
 * Chrome 会把隐藏 iframe 里的 setInterval 降到 1 次/秒，
 * 所以把节拍器放进 Worker（Worker 的定时器不受此限制）。
 * 如果浏览器不允许 blob worker，就退回普通 setInterval。
 */
function startTicker() {
  const source =
    "let timer = null;" +
    "onmessage = (event) => {" +
    "  if (event.data === 'start') {" +
    "    clearInterval(timer);" +
    "    timer = setInterval(() => postMessage(0), " + TICK_MS + ");" +
    "  } else if (event.data === 'stop') {" +
    "    clearInterval(timer);" +
    "    timer = null;" +
    "  }" +
    "};";

  try {
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = () => {
      void tick();
    };
    worker.postMessage("start");
    return;
  } catch (error) {
    /* 落到下面的兜底方案 */
  }

  setInterval(() => {
    void tick();
  }, TICK_MS);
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
      syncBadge(0);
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
