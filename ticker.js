// 节拍器：跑在 Worker 里，避免被隐藏 iframe 的定时器节流（降到 1 次/秒）
let timer = null;

self.addEventListener("message", (event) => {
  const data = event.data;

  if (data === "stop") {
    clearInterval(timer);
    timer = null;
    return;
  }

  if (!data || data.type !== "start") return;

  clearInterval(timer);
  const ms = typeof data.ms === "number" && data.ms > 0 ? data.ms : 50;
  timer = setInterval(() => self.postMessage("tick"), ms);
});
