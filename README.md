# 自动旋转 Auto Spin —— 枭熊（Owlbear Rodeo 2.0）扩展

给场景里任意道具 / 角色 / 坐骑 / 附件加持续旋转，所有玩家同步看到同一个角度。
原生枭熊没有这个能力，这个扩展用 Owlbear SDK 自己实现了。

---

## 一、文件说明

| 文件 | 作用 |
| --- | --- |
| `manifest.json` | 扩展清单，枭熊靠它加载扩展（也是安装链接指向的文件） |
| `index.html` | 落地页：显示 manifest 地址和复制按钮；Netlify 没有它会提示 "No index.html file" |
| `background.html` / `background.js` | 后台常驻脚本，每 50ms 推进一次旋转（20fps） |
| `action.html` / `action.js` | 左上角按钮弹出的控制面板（速度、顺/逆时针、停止） |
| `icon.svg` | 扩展图标 |

---

## 二、部署（必须有 https 地址）

**方式 A：Netlify Drop（最快，1 分钟）**
1. 打开 <https://app.netlify.com/drop>
2. 把整个 `owlbear-autospin` 文件夹（或 `owlbear-autospin.zip`）拖进去
3. 拿到形如 `https://xxxx-yyyy.netlify.app` 的地址
4. 你的安装链接就是 `https://xxxx-yyyy.netlify.app/manifest.json`

**方式 B：GitHub Pages**
1. 新建仓库，把 6 个文件上传到仓库根目录
2. Settings → Pages → Source 选 `Deploy from a branch`，branch 选 `main`、目录 `/ (root)`
3. 稍等一两分钟，安装链接为 `https://<用户名>.github.io/<仓库名>/manifest.json`

> 要求：`manifest.json` 必须能被匿名访问且返回 JSON，浏览器直接打开这个地址能看到内容。

---

## 三、安装到枭熊

1. 复制上面的 `manifest.json` 链接
2. 进房间 → 左下角 **Extras → Extensions → Add**
3. 粘贴链接 → 确认
4. 在扩展列表里把开关打开，房间左上角会出现「自动旋转」图标

---

## 四、使用

1. 在场景里**选中**要转的道具（可以多选，也可以选角色/坐骑）
2. 点左上角「自动旋转」图标打开面板
3. 拖动滑条设定速度（5–360 度/秒）
4. 点 **顺时针** 或 **逆时针** 开始
5. 停止：**停止选中**（只停选中的）或 **全部停止**（清空全场景）
6. 图标上的小数字 = 当前正在旋转的道具数量

---

## 五、原理与限制

- 旋转速度存在每个道具的 `metadata` 里，键名 `com.autospin/speed`（度/秒，负数表示逆时针）。
  因此复制道具、复制场景、撤销/重做都会带着这个属性。
- 由 **GM 端**每 50ms 计算并写回 `item.rotation`，枭熊自动同步给所有玩家，**玩家不用装扩展**。
- GM 不在房间里、或 GM 把标签页彻底关掉时不会转。
- 同时旋转 10 个以内比较顺；几十个会有明显的同步压力（每次 tick 都要发一次更新）。
- 旋转中的道具仍然可以被拖动/选中；想固定位置请点**锁定**（锁定不影响旋转）。
- 浏览器会限制隐藏 iframe 的定时器，所以节拍器放在 Web Worker 里跑；不支持 Worker 的环境会自动退回普通定时器（可能变慢）。

---

## 六、自定义

| 想改什么 | 改哪里 |
| --- | --- |
| 扩展名称、作者、描述 | `manifest.json` |
| 图标 | `icon.svg`（24×24 的 SVG） |
| 速度范围/步进 | `action.html` 里 `<input type="range" min="5" max="360" step="5">` |
| 默认速度 | `action.html` 的 `value="45"` |
| 帧率 | `background.js` 的 `TICK_MS`（50 = 20fps，调大更省资源，调小更顺滑） |
| 数据键名 | 两个 js 顶部的 `SPEED_KEY`（必须改成同一个值） |

---

## 七、常见问题

**装不上 / 图标不显示**
先确认 `manifest.json` 地址能直接打开；GitHub Pages 首次部署要等 1–2 分钟。

**面板能打开，点按钮没反应**
确认已经打开了场景、并且选中了道具。玩家账号只能改自己有权限的 token（GM 无此限制）。

**完全不转**
确认操作账号是 GM，并且在 GM 端刷新一次房间；另外确认浏览器没把该标签页休眠。

**CDN 被墙（国内网络）**
把 `background.js` 和 `action.js` 第一行的
`https://esm.sh/@owlbear-rodeo/sdk@3.1.0`
换成
`https://cdn.jsdelivr.net/npm/@owlbear-rodeo/sdk@3.1.0/+esm`

**想一开始就转（进场景自动开始）**
在 `background.js` 的 `refresh()` 里，对没有 `SPEED_KEY` 的指定道具补一个默认速度即可，例如按名字匹配后写入 `45`。
