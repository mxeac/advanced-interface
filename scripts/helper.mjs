export const MODULE_ID = "advanced-interface";

let panelSettingsQueue = Promise.resolve();

// User-scoped settings are stored in the world database and cannot be written before the game is ready.
const gameReady = () => game.ready ? Promise.resolve() : new Promise(resolve => Hooks.once("ready", resolve));

export function getPanelSetting(key, fallback) {
  const settings = game.settings.get(MODULE_ID, "worldPanelSettings");
  return foundry.utils.deepClone(settings?.[game.world.id]?.[key] ?? fallback);
}

export function setPanelSettings(updates) {
  const save = async () => {
    await gameReady();
    const settings = foundry.utils.deepClone(game.settings.get(MODULE_ID, "worldPanelSettings") ?? {});
    const world = settings[game.world.id] ??= {};
    for (const [key, value] of Object.entries(updates)) world[key] = foundry.utils.deepClone(value);
    await game.settings.set(MODULE_ID, "worldPanelSettings", settings);
  };
  panelSettingsQueue = panelSettingsQueue.then(save, save);
  return panelSettingsQueue;
}

const MANAGED_SIDEBAR_TABS = new Set([
  "chat", "combat", "scenes", "actors", "items", "journal", "tables", "cards",
  "macros", "playlists", "compendium", "settings", "placeables",
  "advancedVolume", "advancedControls", "advancedTime", "advancedPlayers", "advancedNotifications"
]);

export function isManagedSidebarTab(app) {
  return MANAGED_SIDEBAR_TABS.has(app.tabName);
}

export const layoutStyles = value => (value ?? "").split(";")
  .map(property => property.trim())
  .filter(property => property && !/^(clip-path|mask-image)\s*:/.test(property))
  .join(";");

export const localize = (key, data) => {
  const fullKey = key.startsWith("ADVANCED_INTERFACE.") ? key : `ADVANCED_INTERFACE.${key}`;
  return data === undefined ? game.i18n.localize(fullKey) : game.i18n.format(fullKey, data);
};

export function hasRelevantChanges(changes, paths) {
  return Object.keys(foundry.utils.flattenObject(changes)).some(key => {
    const path = key.split(".").map(part => part.startsWith("-=") ? part.slice(2) : part).join(".");
    return paths.some(target => path === target || path.startsWith(`${target}.`) || target.startsWith(`${path}.`));
  });
}

export function getInterfaceTheme() {
  const classes = document.getElementById("interface")?.classList;
  if (classes?.contains("theme-light")) return "light";
  if (classes?.contains("theme-dark")) return "dark";
  return document.body.classList.contains("theme-light") ? "light" : "dark";
}

export function themeColorKey(key, theme) {
  return theme === "light" ? `${key}Light` : key;
}

export function getConfiguredColor(key, theme) {
  const settingKey = themeColorKey(key, theme);
  return game.settings.get(MODULE_ID, `${settingKey}UsePlayerColor`)
    ? game.user.color
    : game.settings.get(MODULE_ID, settingKey);
}

export function getHighlightColor(state) {
  const active = state === "active";
  const variable = active ? "--advanced-interface-selected-color" : "--advanced-interface-hover-color";
  const value = getComputedStyle(document.getElementById("interface") ?? document.body).getPropertyValue(variable).trim();
  return Number(foundry.utils.Color.fromString(value || (active ? "#ff3f00" : "#4f4fff")));
}

export function getContrastForeground(color) {
  const [red, green, blue] = Color.from(color).rgb.map(channel => channel <= 0.04045
    ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? "#000000" : "#ffffff";
}

/** Returns an error handler that logs and notifies under an "Advanced Interface | context" heading. */
export function reportError(context) {
  return error => Hooks.onError(`Advanced Interface | ${context}`, error, {log: "error", notify: "error"});
}

/**
 * Create an icon button. A label sets its tooltip.
 * @param {Document} doc
 * @param {string} className
 * @param {object} [options]
 * @param {string} [options.label]
 * @param {Function} [options.onClick]  Called after the event is prevented and stopped; rejections are reported.
 * @param {string} [options.context]    Error-report heading for onClick.
 */
export function createButton(doc, className, {label, onClick, context = "Button"} = {}) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = className;
  if (label !== undefined) setButtonTooltip(button, label);
  if (onClick) button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    Promise.resolve().then(() => onClick(event)).catch(reportError(context));
  });
  return button;
}

export function setButtonTooltip(button, label) {
  // Module-managed icon controls use tooltips only, not accessible names.
  button.removeAttribute("aria-label");
  if (button.dataset.tooltip !== label) button.dataset.tooltip = label;
}

export function setDisclosureTooltip(button, expanded) {
  button.dataset.tooltip = game.i18n.localize(`APPLICATION.ACTIONS.${expanded ? "Collapse" : "Expand"}`);
}

export function syncDisclosure(button, content, expanded) {
  button.setAttribute("aria-expanded", String(expanded));
  setDisclosureTooltip(button, expanded);
  content.hidden = !expanded;
}

export function setVisibilityIcon(button, hidden) {
  button.classList.toggle("fa-eye", !hidden);
  button.classList.toggle("fa-eye-slash", hidden);
}

/** Navigation copies forward button clicks to the original controls and their permission checks. */
export function cloneWithButtonActions(element) {
  const copy = element.cloneNode(true);
  const originals = [...element.querySelectorAll("button")];
  copy.querySelectorAll("button").forEach((button, index) => {
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      originals[index].click();
    });
  });
  return copy;
}

export const DIRECTORY_VISIBILITY = {
  actors: {setting: "hideActorDirectory", name: "actor"},
  scenes: {setting: "hideSceneDirectory", name: "scene"},
  items: {setting: "hideItemDirectory", name: "item"},
  macros: {setting: "hideMacroDirectory", name: "macro"}
};

const pendingDirectoryVisibility = new Map();

export function createDirectoryToggle(doc, tab, className) {
  const {setting, name} = DIRECTORY_VISIBILITY[tab];
  const button = createButton(doc, `${className} fa-solid fa-list advanced-interface-toggle-${name}-directory`, {
    context: `Toggle ${name} directory`,
    onClick: async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        const hidden = !getPanelSetting(setting, false);
        pendingDirectoryVisibility.set(tab, hidden);
        syncDirectoryVisibility(tab);
        await setPanelSettings({[setting]: hidden});
      } finally {
        pendingDirectoryVisibility.delete(tab);
        button.disabled = false;
        syncDirectoryVisibility(tab);
      }
    }
  });
  return button;
}

export function syncDirectoryVisibility(tab) {
  const {setting, name} = DIRECTORY_VISIBILITY[tab];
  const hidden = pendingDirectoryVisibility.get(tab) ?? getPanelSetting(setting, false);
  for (const app of [ui[tab], ui[tab]?.popout]) {
    app?.element?.classList.toggle(`advanced-interface-${name}-directory-hidden`, hidden);
  }
  const label = localize(hidden ? "ShowDirectory" : "HideDirectory");
  for (const root of [ui.sidebar?.element, ui[tab]?.popout?.element]) {
    for (const toggle of root?.querySelectorAll(`.advanced-interface-toggle-${name}-directory`) ?? []) {
      setButtonTooltip(toggle, label);
      if (toggle.getAttribute("aria-pressed") !== String(hidden)) toggle.setAttribute("aria-pressed", String(hidden));
    }
  }
}

/** Creates a decorative Font Awesome icon hidden from assistive technology. */
export function createIcon(doc, className) {
  const icon = doc.createElement("i");
  icon.className = className;
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

/** The tab's content host; detached popouts are opt-in so the hotbar stays in the main window. */
export function targetApp(tab, {includeDetached = false} = {}) {
  const app = ui[tab];
  return app?.popout?.rendered && (includeDetached || app.popout.element.ownerDocument === document) ? app.popout : app;
}

export function sidebarDocuments() {
  const documents = new Set([document]);
  for (const app of Object.values(ui.sidebar?.popouts ?? {})) {
    if (app.rendered && isManagedSidebarTab(app)) documents.add(app.element.ownerDocument);
  }
  return documents;
}
