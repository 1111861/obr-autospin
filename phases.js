import OBR from "https://esm.sh/@owlbear-rodeo/sdk@3.1.0";

/**
 * 与 Phases Automated 插件联动
 * ------------------------------------------------------------
 * 它的数据布局（读自其源码）：
 *   场景元数据[`<pluginId>/automations`] = Automation[]
 *     Automation = { id, name, currentPhase, totalPhases, properties }
 *   token 元数据[`<pluginId>/automationId`] = automation.id
 *   token 元数据[`<pluginId>/phase{N}`]    = PhaseData
 *
 * 我们不硬编码 pluginId，而是从场景元数据里找以 `/automations` 结尾的键反推，
 * 这样对方改前缀也不会失效。
 */

const AUTOMATIONS_SUFFIX = "/automations";

function readAutomationsMetadata(sceneMetadata) {
  const metadata = sceneMetadata || {};
  const key = Object.keys(metadata).find((name) => name.endsWith(AUTOMATIONS_SUFFIX));
  if (!key) return null;
  const automations = Array.isArray(metadata[key]) ? metadata[key] : [];
  return { key, pluginId: key.slice(0, -AUTOMATIONS_SUFFIX.length), automations };
}

/** 读取当前场景里的自动化列表 */
export async function listAutomations() {
  try {
    const found = readAutomationsMetadata(await OBR.scene.getMetadata());
    if (!found) return { pluginId: null, automations: [] };
    return {
      pluginId: found.pluginId,
      automations: found.automations.filter((item) => item && typeof item.id === "string"),
    };
  } catch (error) {
    return { pluginId: null, automations: [] };
  }
}

function phaseKey(pluginId, phase) {
  return `${pluginId}/phase${phase}`;
}

function readPhase(item, pluginId, phase) {
  const value = item?.metadata?.[phaseKey(pluginId, phase)];
  return typeof value === "object" && value !== null ? value : {};
}

function isImageItem(item) {
  return item && item.type === "IMAGE" && item.image && item.grid;
}

/** 该 token 在目标阶段是否有可套用的数据（决定要不要碰它） */
function hasApplicableData(item, automation, pluginId, phase) {
  const stored = readPhase(item, pluginId, phase);
  if (Object.keys(stored).length === 0) return false;
  const properties = Array.isArray(automation.properties) ? automation.properties : [];
  return (
    (properties.includes("POSITION") && Boolean(stored.position)) ||
    (properties.includes("SCALE") && Boolean(stored.scale)) ||
    (properties.includes("ROTATION") && typeof stored.rotation === "number") ||
    (properties.includes("VISIBLE") && typeof stored.visible === "boolean") ||
    (properties.includes("LOCKED") && typeof stored.locked === "boolean") ||
    (properties.includes("IMAGE_URL") &&
      (typeof stored.imageUrl === "string" || Boolean(stored.imageData)))
  );
}

/**
 * 把单个 token 切到目标阶段——**完全只读**。
 *
 * 只把该阶段"已经存在的"存档套用到 token 上：
 * 不新增、不补齐、不覆盖、不删除任何 metadata。
 * 目标阶段没有存档的属性就保持 token 原样（由你在 Phases Automated 里先建好）。
 */
function applyPhase(item, automation, pluginId, phase) {
  const stored = readPhase(item, pluginId, phase);
  const properties = Array.isArray(automation.properties) ? automation.properties : [];
  if (Object.keys(stored).length === 0) return; // 这个阶段还没有任何存档，什么都不做

  if (properties.includes("POSITION") && stored.position) {
    item.position = stored.position;
  }
  if (properties.includes("SCALE") && stored.scale) {
    item.scale = stored.scale;
  }
  if (properties.includes("ROTATION") && typeof stored.rotation === "number") {
    item.rotation = stored.rotation;
  }
  if (properties.includes("VISIBLE") && typeof stored.visible === "boolean") {
    item.visible = stored.visible;
  }
  if (properties.includes("LOCKED") && typeof stored.locked === "boolean") {
    item.locked = stored.locked;
  }
  if (properties.includes("IMAGE_URL")) {
    if (typeof stored.imageUrl === "string" && item.type === "IMAGE") {
      item.image.url = stored.imageUrl;
    } else if (
      stored.imageData &&
      stored.imageData.content &&
      stored.imageData.grid &&
      isImageItem(item)
    ) {
      item.image = stored.imageData.content;
      item.grid = stored.imageData.grid;
    }
  }
}

/**
 * 切换到指定阶段。返回 { phase, changed }。
 * 只应由 GM 端调用一次（不要每个客户端都切）。
 */
export async function switchToPhase(automationId, phase, options = {}) {
  const { syncCurrentPhase = true } = options;

  const found = readAutomationsMetadata(await OBR.scene.getMetadata());
  if (!found) {
    throw new Error("没找到 Phases Automated 的数据——场景里可能还没有创建过自动化");
  }

  const automations = [...found.automations];
  const index = automations.findIndex((item) => item && item.id === automationId);
  if (index < 0) throw new Error("找不到选中的自动化（可能已被删除）");

  const automation = automations[index];
  const total = Number(automation.totalPhases) || 1;
  const target = Math.max(1, Math.min(total, Math.round(Number(phase)) || 1));

  const idKey = `${found.pluginId}/automationId`;
  const items = await OBR.scene.items.getItems();

  // 只对"目标阶段确实有可用存档"的 token 调 updateItems。
  // 没有任何可套用的数据就完全不碰场景，避免触发对方的重渲染/回写。
  const ids = items
    .filter((item) => item?.metadata?.[idKey] === automation.id)
    .filter((item) => hasApplicableData(item, automation, found.pluginId, target))
    .map((item) => item.id);

  if (ids.length > 0) {
    await OBR.scene.items.updateItems(ids, (drafts) => {
      for (const item of drafts) {
        applyPhase(item, automation, found.pluginId, target);
      }
    });
  }

  if (syncCurrentPhase) {
    automations[index] = { ...automation, currentPhase: target };
    await OBR.scene.setMetadata({ [found.key]: automations });
  }

  return { phase: target, changed: ids.length };
}
