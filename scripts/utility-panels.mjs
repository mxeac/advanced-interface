import {decorateIconButtons} from "./interface-components.mjs";
import {placePlayers} from "./players-panel.mjs";
import {isGlobalVolumeSetting, watchVolumeIcons} from "./playlists.mjs";
import {createTimePanel, placeCalendar} from "./time-panel.mjs";
import {createButton, reportError, targetApp} from "./helper.mjs";

const report = reportError("Utility panels");

const notificationHistory = [];
const notificationPanelListeners = new Map();

function syncNotificationPip() {
  const pip = ui.sidebar?.element?.querySelector('#sidebar-tabs [data-tab="advancedNotifications"] + .notification-pip');
  pip?.classList.toggle("active", notificationHistory.some(record => record.unread));
}

function markNotificationsViewed() {
  for (const record of notificationHistory) record.unread = false;
  syncNotificationPip();
}

function notifyNotificationPanelListeners(record) {
  if (!record) syncNotificationPip();
  for (const listener of notificationPanelListeners.values()) listener(record);
}

export function clearNotifications() {
  notificationHistory.length = 0;
  notifyNotificationPanelListeners();
}

function captureNotification(notification) {
  const record = {
    notification,
    unread: !(ui.advancedNotifications?.active || ui.advancedNotifications?.popout?.rendered)
  };
  notificationHistory.unshift(record);
  if (notificationHistory.length > 100) notificationHistory.pop();

  const update = notification.update.bind(notification);
  notification.update = (change = {}) => {
    update(change);
    if (notificationHistory.includes(record)) notifyNotificationPanelListeners(record);
  };

  notifyNotificationPanelListeners();
}

function registerNotificationCapture() {
  // Hidden permanent notifications must not occupy the five native display slots indefinitely.
  foundry.applications.ui.Notifications.MAX_ACTIVE = Infinity;
  CONFIG.ui.notifications = class AdvancedNotifications extends CONFIG.ui.notifications {
    constructor() {
      super();
      document.getElementById("notifications").classList.add("advanced-interface-captured");
    }

    notify(message, type, options) {
      const notification = super.notify(message, type, options);
      captureNotification(notification);
      return notification;
    }

    update(notification, change) {
      super.update(notification, change);
      const id = notification?.id ?? notification;
      const record = notificationHistory.find(entry => entry.notification.id === id);
      if (record) notifyNotificationPanelListeners(record);
    }
  };
}

function updateNotificationContent(item, notification) {
  const content = item.querySelector(".advanced-interface-notification-content");
  const text = content.querySelector("p");
  if (text.innerHTML !== notification.message) text.innerHTML = notification.message;
  if (notification.progress) {
    const pct = `${Math.round((notification.pct ?? 0) * 100)}%`;
    item.style.setProperty("--pct", pct);
    content.querySelector(".pct").textContent = pct;
  }
}

function placeNotificationPanel(app = targetApp("advancedNotifications", {includeDetached: true})) {
  const host = app?.element?.querySelector(".advanced-interface-utility-content");
  if (!host) return;

  let panel = host.querySelector(".advanced-interface-notifications");
  if (!panel) {
    panel = host.ownerDocument.createElement("div");
    panel.className = "advanced-interface-notifications";
    panel.innerHTML = `<ol class="advanced-interface-notifications-list"></ol>`;
    host.replaceChildren(panel);
  }

  const render = updatedRecord => {
    const list = panel.querySelector(".advanced-interface-notifications-list");
    if (updatedRecord) {
      const {notification} = updatedRecord;
      const item = list.querySelector(`:scope > [data-id="${notification.id}"]`);
      if (item) {
        updateNotificationContent(item, notification);
        return;
      }
    }
    list.replaceChildren();
    for (const record of notificationHistory) {
      const {notification} = record;
      const item = host.ownerDocument.createElement("li");
      item.className = `notification ${notification.type}`;
      item.dataset.id = String(notification.id);
      const header = host.ownerDocument.createElement("header");
      header.className = "advanced-interface-notification-header";
      const time = host.ownerDocument.createElement("time");
      time.className = "advanced-interface-notification-time";
      const timestamp = new Date(notification.timestamp);
      time.dateTime = timestamp.toISOString();
      time.textContent = timestamp.toLocaleTimeString([], {hour: "2-digit", minute: "2-digit", second: "2-digit"});
      const close = createButton(host.ownerDocument, "ui-control plain icon fa-solid fa-xmark advanced-interface-notification-close", {
        label: game.i18n.localize("APPLICATION.ACTIONS.Close"),
        context: "Close notification",
        onClick: () => {
          const index = notificationHistory.indexOf(record);
          if (index < 0) return;
          notificationHistory.splice(index, 1);
          notifyNotificationPanelListeners();
        }
      });
      header.append(time, close);
      item.append(header);

      const content = host.ownerDocument.createElement("div");
      content.className = "advanced-interface-notification-content";
      if (notification.progress) {
        item.classList.add("progress");
        const pct = host.ownerDocument.createElement("span");
        pct.className = "pct";
        content.append(pct);
      }
      const text = host.ownerDocument.createElement("p");
      content.append(text);
      item.append(content);
      updateNotificationContent(item, notification);
      list.append(item);
    }
    decorateIconButtons(panel);
  };

  notificationPanelListeners.set(app, render);
  render();
}

function placeSceneControls(app = targetApp("advancedControls", {includeDetached: true})) {
  const host = app?.element?.querySelector(".advanced-interface-utility-content");
  const controls = ui.controls?.element;
  if (host && controls && controls.parentElement !== host) {
    controls.classList.remove("faded-ui");
    host.append(controls);
  }
}

function placeVolumeControls(app = targetApp("advancedVolume", {includeDetached: true})) {
  const host = app?.element?.querySelector(".advanced-interface-utility-content");
  const source = ui.playlists?.element?.querySelector(".global-volume");
  if (!host || !source) return;
  const controls = source.cloneNode(true);
  controls.classList.add("expanded");
  controls.querySelector("header")?.remove();
  for (const slider of controls.querySelectorAll(".global-volume-slider")) {
    slider.value = foundry.audio.AudioHelper.volumeToInput(game.settings.get("core", slider.name));
  }
  for (const icon of controls.querySelectorAll("button.volume-icon")) {
    const replacement = controls.ownerDocument.createElement("i");
    replacement.className = "volume-icon fa-solid fa-volume";
    icon.replaceWith(replacement);
  }
  host.replaceChildren(controls);
  controls.addEventListener("change", event => {
    const slider = event.target.closest(".global-volume-slider");
    if (slider) ui.playlists._onGlobalVolume(slider);
  });
  watchVolumeIcons(controls);
  decorateIconButtons(controls);
}

export function registerUtilityPanels(Sidebar) {
  registerNotificationCapture();
  const Base = foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.sidebar.AbstractSidebarTab);
  class UtilityPanel extends Base {
    static PARTS = {content: {template: "modules/advanced-interface/templates/utility-panel.hbs"}};
    async _onRender(context, options) {
      await super._onRender(context, options);
      if (this.tabName === "advancedPlayers") placePlayers();
      if (this.tabName === "advancedControls") placeSceneControls();
      if (this.tabName === "advancedVolume") placeVolumeControls();
      if (this.tabName === "advancedNotifications") placeNotificationPanel();
      if (this.tabName === "advancedNotifications" && this.isPopout) markNotificationsViewed();
    }
    async _onClose(options) {
      await super._onClose(options);
      if (this.tabName === "advancedNotifications") notificationPanelListeners.delete(this);
      if (this.isPopout) {
        if (this.tabName === "advancedPlayers") placePlayers(ui.advancedPlayers);
        else if (this.tabName === "advancedControls") placeSceneControls(ui.advancedControls);
        else if (this.tabName === "advancedVolume") placeVolumeControls(ui.advancedVolume);
        else if (this.tabName === "advancedTime") placeCalendar(ui.advancedTime);
        else if (this.tabName === "advancedNotifications") placeNotificationPanel(ui.advancedNotifications);
      }
    }
  }
  class PlayersPanel extends UtilityPanel {
    static tabName = "advancedPlayers";
    static DEFAULT_OPTIONS = {id: "advancedPlayers"};
  }
  class SceneControlsPanel extends UtilityPanel {
    static tabName = "advancedControls";
    static DEFAULT_OPTIONS = {id: "advancedControls"};
  }
  class VolumeControlsPanel extends UtilityPanel {
    static tabName = "advancedVolume";
    static DEFAULT_OPTIONS = {id: "advancedVolume", classes: ["playlists-sidebar"]};
  }
  class NotificationsPanel extends UtilityPanel {
    static tabName = "advancedNotifications";
    static DEFAULT_OPTIONS = {id: "advancedNotifications", classes: ["notifications-sidebar"]};
  }
  const TimePanel = createTimePanel(UtilityPanel);
  CONFIG.ui.advancedPlayers = PlayersPanel;
  CONFIG.ui.advancedTime = TimePanel;
  CONFIG.ui.advancedControls = SceneControlsPanel;
  CONFIG.ui.advancedVolume = VolumeControlsPanel;
  CONFIG.ui.advancedNotifications = NotificationsPanel;
  Sidebar.TABS = {...Sidebar.TABS,
    advancedVolume: {tooltip: "ADVANCED_INTERFACE.Volume.Title", icon: "fa-solid fa-volume-high"},
    advancedControls: {tooltip: "ADVANCED_INTERFACE.SceneControls.Title", icon: "fa-solid fa-grid-round"},
    advancedTime: {tooltip: "ADVANCED_INTERFACE.Time.Title", icon: "fa-solid fa-calendar-clock"},
    advancedPlayers: {tooltip: "PLAYERS.Title", icon: "fa-solid fa-users"},
    advancedNotifications: {tooltip: "ADVANCED_INTERFACE.Notifications.Title", icon: "fa-solid fa-bell"}
  };
}

Hooks.once("i18nInit", () => {
  if (game.i18n.has("ADVANCED_INTERFACE.Time.Set")) return;
  // A running server can still have the module's old language manifest cached.
  fetch("modules/advanced-interface/lang/en.json").then(async response => {
    if (!response.ok) throw new Error(`Advanced Interface | Language load failed: ${response.status}`);
    const translations = foundry.utils.expandObject(await response.json());
    foundry.utils.mergeObject(game.i18n.translations, translations, {overwrite: false});
  }).catch(report);
});

Hooks.on("renderSceneControls", () => placeSceneControls());
Hooks.on("renderPlaylistDirectory", () => placeVolumeControls());
Hooks.on("renderSidebar", syncNotificationPip);
Hooks.on("changeSidebarTab", app => {
  if (app?.tabName === "advancedNotifications") markNotificationsViewed();
});
Hooks.on("ready", () => {
  placeSceneControls();
  placeNotificationPanel();
});
function onVolumeSettingChanged(key) {
  if (isGlobalVolumeSetting(key)) {
    placeVolumeControls();
  }
}

Hooks.on("updateSetting", setting => onVolumeSettingChanged(setting.key));
Hooks.on("clientSettingChanged", key => onVolumeSettingChanged(key));
