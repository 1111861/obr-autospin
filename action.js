import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3.1.0";

/**
 * 自动旋转 · 控制面板
 * 只负责往 item.metadata 里写/删 speed，真正的旋转在 background.js 里跑。
 */

const SPEED_KEY = "com.autospin/speed";

const els = {
  speed: document.getElementById("speed"),
  speedOut: document.getElementById("speedOut"),
  cw: document.getElementById("cw"),
  ccw: document.getElementById("ccw"),
  stopSelected: document.getElementById("stopSelected"),
  stopAll: document.getElementById("stopAll"),
  status: document.getElementById("status"),
};

let speed = Number(els.speed.value);
let stats = null;

const channel = (() => {
  try {
    return new BroadcastChannel("com.autospin/stats");
  } catch (error) {
    return null;
  }
})();

channel?.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "stats") return;
  stats = data;
  void refreshStatus();
});

function notify(message, variant = "DEFAULT") {
  OBR.notification.show(message, variant).catch(() => {});
}

function renderSpeed() {
  els.speedOut.textContent = `${speed}°/s`;
}

async function applyDirection(sign) {
  try {
    const selection = await OBR.player.getSelection();
    if (!selection || selection.length === 0) {
      notify("请先在场景里选中要旋转的道具", "WARNING");
      return;
    }
    await OBR.scene.items.updateItems(selection, (items) => {
      for (const item of items) {
        item.metadata[SPEED_KEY] = sign * speed;
      }
    });
    await refreshStatus();
  } catch (error) {
    notify("设置失败：请确认场景已打开、道具未锁定给他人", "ERROR");
  }
}

async function stopSelected() {
  try {
    const selection = await OBR.player.getSelection();
    if (!selection || selection.length === 0) {
      notify("先选中要停止的道具", "WARNING");
      return;
    }
    await OBR.scene.items.updateItems(selection, (items) => {
      for (const item of items) {
        delete item.metadata[SPEED_KEY];
      }
    });
    await refreshStatus();
  } catch (error) {
    notify("停止失败", "ERROR");
  }
}

async function stopAll() {
  try {
    const items = await OBR.scene.items.getItems();
    const ids = items
      .filter((item) => typeof item.metadata?.[SPEED_KEY] === "number")
      .map((item) => item.id);
    if (ids.length === 0) {
      notify("没有正在旋转的道具", "INFO");
      return;
    }
    await OBR.scene.items.updateItems(ids, (drafts) => {
      for (const item of drafts) {
        delete item.metadata[SPEED_KEY];
      }
    });
    await refreshStatus();
  } catch (error) {
    notify("停止失败", "ERROR");
  }
}

async function refreshStatus() {
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) {
      els.status.textContent = "请先打开一个场景";
      return;
    }
    const [items, selection] = await Promise.all([
      OBR.scene.items.getItems(),
      OBR.player.getSelection(),
    ]);
    const spinning = items.filter((item) => {
      const value = item.metadata?.[SPEED_KEY];
      return typeof value === "number" && value !== 0;
    }).length;
    const fpsPart = stats ? ` · ${stats.fps.toFixed(1)} 帧/秒${stats.version ? ` · ${stats.version}` : ""}` : "";
    els.status.textContent = `旋转中 ${spinning} 个 · 已选中 ${selection?.length ?? 0} 个${fpsPart}`;
  } catch (error) {
    els.status.textContent = "读取场景失败";
  }
}

async function applyTheme() {
  try {
    const theme = await OBR.theme.getTheme();
    const style = document.documentElement.style;
    style.setProperty("--bg", theme.background.paper);
    style.setProperty("--fg", theme.text.primary);
    style.setProperty("--fg-dim", theme.text.secondary);
    style.setProperty("--primary", theme.primary.main);
    style.setProperty("--primary-fg", theme.primary.contrastText);
  } catch (error) {
    /* 主题读不到就用默认深色 */
  }
}

els.speed.addEventListener("input", () => {
  speed = Number(els.speed.value);
  renderSpeed();
});
els.cw.addEventListener("click", () => void applyDirection(1));
els.ccw.addEventListener("click", () => void applyDirection(-1));
els.stopSelected.addEventListener("click", () => void stopSelected());
els.stopAll.addEventListener("click", () => void stopAll());

renderSpeed();

OBR.onReady(async () => {
  await applyTheme();
  await refreshStatus();
  setInterval(() => {
    void refreshStatus();
  }, 1000);
});
