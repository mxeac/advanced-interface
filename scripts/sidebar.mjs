import {createPartySheetButton, decorateIconButtons} from "./interface-components.mjs";
import {toggleAllVolumes} from "./playlists.mjs";
import {clearNotifications} from "./utility-panels.mjs";
import {DIRECTORY_VISIBILITY, MODULE_ID, createButton, createDirectoryToggle, getCardHeaderMenuButton, getPanelSetting, isManagedSidebarTab, localize, reportError, setButtonTooltip, setPanelSettings, setVisibilityIcon, syncDirectoryVisibility} from "./helper.mjs";

const PANEL_WIDTHS = {
  advancedNotifications: 352,
  advancedControls: 104,
  advancedVolume: 256,
  placeables: 288,
  settings: 224,
  compendium: 288,
  playlists: 288,
  cards: 288,
  tables: 288,
  journal: 288,
  items: 288,
  actors: 288,
  scenes: 288,
  chat: 288,
  advancedPlayers: 288,
  advancedTime: 352,
  combat: 296,
  macros: 288
};

const TAB_CONFIGURATIONS = {
  advancedTime: [["dnd5e.calendarConfiguration", "calendar-days"]],
  combat: [["dnd5e.combatConfiguration", "swords"]],
  compendium: [["dnd5e.packSourceConfiguration", "books"]]
};

/** Shared tab, embedded panel, and popout width in pixels; undefined preserves native sizing. */
export function panelWidth(tab) {
  return PANEL_WIDTHS[tab];
}

const DEFAULT_TAB_ORDER = [
  "chat", "advancedNotifications", "combat", "actors", "items", "journal", "tables", "cards",
  "advancedVolume", "advancedPlayers", "advancedTime", "macros", "playlists", "compendium",
  "settings", "advancedControls", "placeables", "scenes"
];
const DEFAULT_TAB_SIDES = {
  advancedNotifications: "right",
  advancedControls: "left",
  placeables: "left",
  scenes: "left",
  advancedPlayers: "left",
  advancedVolume: "left",
  advancedTime: "center",
  macros: "center",
  chat: "right"
};
const DEFAULT_TAB_ROWS = {
  advancedPlayers: "bottom",
  advancedVolume: "bottom",
  macros: "bottom",
  advancedNotifications: "bottom",
  chat: "bottom"
};

function setStyles(element, properties) {
  for (const [property, value] of Object.entries(properties)) {
    if (element.style[property] !== value) element.style[property] = value;
  }
}

function fadeMilliseconds(element, property) {
  const value = getComputedStyle(element).getPropertyValue(property).trim();
  return parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
}

export function panelScrollbarSpace(sidebar) {
  const probe = sidebar.ownerDocument.createElement("div");
  probe.style.cssText = "position:absolute;width:100px;height:100px;overflow:scroll;visibility:hidden;pointer-events:none;border:0;padding:0";
  const content = sidebar.ownerDocument.createElement("div");
  content.style.cssText = "display:block;width:100%;height:200px;margin:0;padding:0;border:0";
  probe.append(content);
  sidebar.append(probe);
  try {
    // Include the panel's 4px gap between its content and scrollbar.
    const width = probe.getBoundingClientRect().width;
    if (!width) throw new Error("Advanced Interface | Cannot measure a hidden sidebar scrollbar.");
    return (width - content.getBoundingClientRect().width) / (width / 100) + 4;
  } finally {
    probe.remove();
  }
}

export class AdvancedSidebar extends CONFIG.ui.sidebar {
  #openTabs = new Set();
  #scrollContainers = new WeakSet();
  #dragContainers = new WeakSet();
  #fadePanels = new WeakSet();
  #fadeEntries = new WeakSet();
  #tabOrder;
  #tabSides;
  #tabRows;
  #draggedEntry;
  #dragAnchor;
  #dragLayout;
  #dragVisual;
  #dragOverlay;
  #floatingTabs = new Map();
  #pinned = new Set();
  #shown = new Set();
  #ignoreClickUntil = 0;
  #closingFades = new Map();
  #restoringFades = new Map();
  #tabMoves = new Map();
  #returningTabs = new Map();
  #controlTransitions = new WeakMap();
  #orientationAnimations = new WeakMap();
  #panelLayer = 0;
  #panelLayers = new Map();
  #layoutObserver;
  #layoutMenu;
  #scrollbarSpace;
  #documentListeners;
  #resetPromise;

  resetTabLocations() {
    return this.#resetPromise ??= this.#resetTabLocations().finally(() => {
      this.#resetPromise = undefined;
      for (const tab of this.#openTabs) this.#hoverTab(tab, false);
    });
  }

  async #resetTabLocations() {
    const sidebar = this.element;
    const reducedMotion = sidebar.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reducedMotion ? 0 : fadeMilliseconds(sidebar, "--ui-fade-duration");
    const animations = [];
    this.#cancelTabMoves();
    this.#cancelAllTabFades();
    for (const tab of this.#returningTabs.keys()) this.#cancelReturningTab(tab);
    const fade = (from, to) => {
      const animation = sidebar.animate([{opacity: from}, {opacity: to}], {duration, fill: "forwards"});
      animations.push(animation);
      return animation.finished;
    };
    try {
      if (!reducedMotion) await fade(1, 0);
      await Promise.all([
        setPanelSettings({tabOrder: [], tabSides: {}, tabRows: {}, panelStates: {pinned: [], shown: []},
          ...Object.fromEntries(Object.values(DIRECTORY_VISIBILITY).map(({setting}) => [setting, false]))}),
        ...["fixedHUDSize", "fixedDoorSize"].map(key => game.settings.set(MODULE_ID, key, false)),
        game.settings.set(MODULE_ID, "layerDisplay", {}),
        game.settings.set("core", "notesDisplayToggle", false)
      ]);
      ui.controls.render({force: true});
      this.#tabOrder = [];
      this.#tabSides = {};
      this.#tabRows = {};
      this.#pinned.clear();
      this.#shown.clear();
      for (const tab of [...this.#openTabs]) this.closeTab(tab);
      this.#syncPanels();
      if (!reducedMotion) await fade(0, 1);
    } finally {
      for (const animation of animations) animation.cancel();
    }
  }

  #savePanelStates() {
    const value = {pinned: [...this.#pinned], shown: [...this.#shown]};
    const saved = getPanelSetting("panelStates", {});
    if (JSON.stringify(saved) === JSON.stringify(value)) return;
    setPanelSettings({panelStates: value}).catch(reportError("Saving panel states"));
  }

  #restorePanelStates() {
    const {pinned = [], shown = []} = getPanelSetting("panelStates", {});
    for (const tab of pinned) {
      const entry = this.element.querySelector(`#sidebar-tabs [data-tab="${tab}"]`)?.closest("li");
      if (!entry || entry.hidden || !ui[tab]) continue;
      this.#pinned.add(tab);
      if (shown.includes(tab)) this.#shown.add(tab);
      this.changeTab(tab, "primary");
    }
  }

  async _onFirstRender(context, options) {
    for (const tab of Object.keys(this.constructor.TABS)) {
      const app = ui[tab];
      if (!app) continue;
      // Native tab.active assumes that only one sidebar panel can be open.
      Object.defineProperty(app, "active", {
        configurable: true,
        get: () => this.#openTabs.has(tab)
      });
    }
    this.#documentListeners?.abort();
    this.#documentListeners = new this.element.ownerDocument.defaultView.AbortController();
    await super._onFirstRender(context, options);
    const {signal} = this.#documentListeners;
    this.element.classList.add("advanced-interface");
    this.#scrollbarSpace = undefined;
    this.element.addEventListener("advanced-interface-panel-overflow", event => {
      if (event.target.parentElement?.id !== "sidebar-content") return;
      this.#scrollbarSpace = undefined;
      this.#syncPanels();
    }, {signal});
    this.element.ownerDocument.defaultView.addEventListener("resize", () => {
      this.#scrollbarSpace = undefined;
      this.#syncPanels();
    }, {signal});
    const syncForeground = event => {
      if (!(event.target instanceof Element)) return;
      const panel = event.target.closest("#sidebar-content > .sidebar-tab");
      const entry = event.target.closest("#sidebar-tabs > menu > li");
      const tab = panel?.dataset.tab ?? entry?.querySelector("[data-tab]")?.dataset.tab;
      if (tab && this.element.contains(panel ?? entry)) this.#raisePanel(tab);
      if (!this.element.contains(event.target) || ui.activeWindow === this) return;
      const ApplicationV2 = foundry.applications.api.ApplicationV2;
      const layer = ++ApplicationV2._maxZ;
      this.element.parentElement.style.setProperty("--advanced-interface-sidebar-layer", String(layer));
      ui.activeWindow = this;
    };
    for (const eventName of ["pointerdown", "focusin"]) {
      this.element.ownerDocument.addEventListener(eventName, syncForeground, {capture: true, signal});
    }
    this.element.ownerDocument.addEventListener("pointermove", event => {
      if (!(event.target instanceof this.element.ownerDocument.defaultView.Element)) return;
      const entry = event.target.closest("#sidebar-tabs li");
      const hovered = entry?.querySelector("[data-tab]")?.dataset.tab
        ?? event.target.closest("#sidebar-content > .sidebar-tab")?.dataset.tab;
      if (hovered) this.#hoverTab(hovered, true);
      for (const tab of this.#openTabs) {
        if (tab !== hovered) this.#hoverTab(tab, false);
      }
    }, {signal});
    this.#restorePanelStates();
    this.#syncPanels();
    if (!this.#openTabs.size) this.collapse();
    this.element.classList.add("advanced-interface-ready");
    if (!ui.placeables.rendered && !game.settings.get("core", "noCanvas")) {
      const renderPlaceables = () => {
        this.render({parts: ["placeables"]}).catch(reportError("Placeables initialization"));
      };
      if (game.ready) renderPlaceables();
      else Hooks.once("ready", renderPlaceables);
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.#syncPanels();
  }

  _onClose(options) {
    this.#documentListeners?.abort();
    this.#documentListeners = undefined;
    this.#dragOverlay?.remove();
    this.#dragOverlay = undefined;
    this.#layoutObserver?.disconnect();
    this.#layoutObserver = undefined;
    this.#layoutMenu = undefined;
    this.#cancelAllTabFades();
    for (const tab of this.#returningTabs.keys()) this.#cancelReturningTab(tab);
    this.#cancelTabMoves();
    return super._onClose(options);
  }

  _onClickTab(event) {
    const button = event.target.closest("#sidebar-tabs [data-tab]")
      ?? (event.button === 2 ? event.target.closest("#sidebar-tabs li")?.querySelector("[data-tab]") : null);
    if (!button) return super._onClickTab(event);
    event.preventDefault();
    if (button.disabled) return;
    const tab = button.dataset.tab;
    if (this.#draggedEntry || Date.now() < this.#ignoreClickUntil) return;
    if (event.button === 2) {
      // A closed Volume tab mutes or restores every volume; open tabs cycle Pin and Show.
      if (tab === "advancedVolume" && !this.#openTabs.has(tab)) toggleAllVolumes().catch(reportError("Mute all volumes"));
      else this.#cyclePanelVisibility(tab);
      return;
    }
    if (event.button !== 0) return;
    if (this.#openTabs.has(tab)) this.closeTab(tab);
    else this.changeTab(tab, "primary");
  }

  #cyclePanelVisibility(tab) {
    if (!this.#openTabs.has(tab)) return;
    if (!this.#pinned.has(tab)) {
      this.#pinned.add(tab);
      this.#shown.delete(tab);
    } else if (!this.#shown.has(tab)) {
      this.#shown.add(tab);
    } else {
      this.#pinned.delete(tab);
      this.#shown.delete(tab);
    }
    this.#cancelTabFades(tab);
    this.#savePanelStates();
    this.#syncPanels();
    this.#hoverTab(tab, false);
  }

  #cancelTabFades(tab) {
    this.#cancelClosingFade(tab);
    this.#cancelRestoringFade(tab);
  }

  #cancelAllTabFades() {
    for (const tab of new Set([...this.#closingFades.keys(), ...this.#restoringFades.keys()])) {
      this.#cancelTabFades(tab);
    }
  }

  #cancelRestoringFade(tab) {
    const animations = this.#restoringFades.get(tab);
    if (!animations) return;
    this.#restoringFades.delete(tab);
    for (const animation of animations) animation.cancel();
  }

  #cancelClosingFade(tab, restore = false) {
    const animations = this.#closingFades.get(tab);
    if (!animations) return;
    const targets = restore ? animations.map(animation => ({
      element: animation.effect.target,
      opacity: Number(getComputedStyle(animation.effect.target).opacity)
    })) : [];
    this.#closingFades.delete(tab);
    for (const animation of animations) {
      animation.effect.target.classList.remove("advanced-interface-floating-closing", "advanced-interface-entry-fading");
      animation.cancel();
    }
    if (!restore || targets.every(({opacity}) => opacity >= 1)) return;
    const duration = fadeMilliseconds(targets[0].element, "--advanced-interface-hover-fade-duration");
    if (duration === 0) return;
    const restoring = targets.map(({element, opacity}) => element.animate(
      [{opacity}, {opacity: 1}], {duration, easing: "ease"}
    ));
    this.#restoringFades.set(tab, restoring);
    restoring.at(-1).onfinish = () => {
      if (this.#restoringFades.get(tab) === restoring) this.#restoringFades.delete(tab);
    };
  }

  #cancelReturningTab(tab) {
    const state = this.#returningTabs.get(tab);
    if (!state) return;
    this.#returningTabs.delete(tab);
    state.animation.cancel();
    state.entry.classList.remove("advanced-interface-tab-returning");
    state.entry.inert = state.inert;
  }

  #holdReturningTab(tab) {
    if (this.#resetPromise || this.element.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const entry = this.element.querySelector(`#sidebar-tabs [data-tab="${tab}"]`)?.closest("li");
    if (!entry || entry.hidden) return;
    this.#cancelReturningTab(tab);
    entry.classList.add("advanced-interface-tab-returning");
    const state = {
      entry,
      inert: entry.inert,
      animation: entry.animate([{opacity: 0}, {opacity: 0}], {duration: 1, fill: "both"})
    };
    entry.inert = true;
    this.#returningTabs.set(tab, state);
    return state;
  }

  async #revealReturningTab(tab, state) {
    while (this.#returningTabs.get(tab) === state) {
      const moves = [...this.#tabMoves.values()].filter(animation => animation.playState === "running" || animation.pending);
      if (!moves.length) break;
      await Promise.allSettled(moves.map(animation => animation.finished));
    }
    if (this.#returningTabs.get(tab) !== state) return;
    state.animation.cancel();
    const opacity = getComputedStyle(state.entry).opacity;
    state.animation = state.entry.animate([{opacity: 0}, {opacity}], {duration: 180, easing: "ease-out"});
    try {
      await state.animation.finished;
    } catch (error) {
      if (this.#returningTabs.get(tab) === state) throw error;
    } finally {
      if (this.#returningTabs.get(tab) === state) this.#cancelReturningTab(tab);
    }
  }

  #cancelTabMoves() {
    for (const animation of this.#tabMoves.values()) animation.cancel();
    this.#tabMoves.clear();
  }

  #captureTabPositions() {
    const navigation = this.element.querySelector("#sidebar-tabs");
    const reducedMotion = this.element.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const elements = this.#resetPromise || reducedMotion ? [] : [
      ...Array.from(navigation.querySelectorAll(":scope > menu > li"))
        .filter(entry => !this.#floatingTabs.has(entry.querySelector("[data-tab]")?.dataset.tab)),
      ...Array.from(this.element.querySelector("#sidebar-content").children)
        .filter(panel => this.#openTabs.has(panel.dataset.tab) && !this.#floatingTabs.has(panel.dataset.tab))
    ].filter(element => element.getClientRects().length);
    const positions = new Map(elements.map(element => [element, element.getBoundingClientRect()]));
    this.#cancelTabMoves();
    return positions;
  }

  #animateTabPositions(positions, duration = this.#draggedEntry ? 120 : 250) {
    const navigation = this.element.querySelector("#sidebar-tabs");
    const scale = navigation.getBoundingClientRect().width / navigation.offsetWidth;
    const draggedTab = this.#draggedEntry?.querySelector("[data-tab]")?.dataset.tab;
    const destinations = Array.from(positions.keys())
      .filter(element => element !== this.#draggedEntry
        && (!draggedTab || element.dataset.tab !== draggedTab) && element.getClientRects().length)
      .map(element => [element, element.getBoundingClientRect()]);
    const startTime = navigation.ownerDocument.timeline.currentTime;
    for (const [element, after] of destinations) {
      const before = positions.get(element);
      const x = (before.left - after.left) / scale;
      const y = (before.top - after.top) / scale;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
      const animation = element.animate(
        [{transform: `translate(${x}px, ${y}px)`}, {transform: "translate(0px, 0px)"}],
        {duration, easing: "ease-out"}
      );
      animation.startTime = startTime;
      this.#tabMoves.set(element, animation);
      animation.onfinish = () => {
        if (this.#tabMoves.get(element) === animation) this.#tabMoves.delete(element);
      };
    }
  }

  #restoreDragLayout() {
    this.#tabOrder = [...this.#dragLayout.order];
    this.#tabSides = {...this.#dragLayout.sides};
    this.#tabRows = {...this.#dragLayout.rows};
    this.#dragLayout.previewed = false;
  }

  #positionFloatingTab(tab, position) {
    const navigation = this.element.querySelector("#sidebar-tabs");
    const content = this.element.querySelector("#sidebar-content");
    const entry = Array.from(navigation.querySelectorAll(":scope > menu > li"))
      .find(element => element.querySelector("[data-tab]")?.dataset.tab === tab);
    const panel = Array.from(content.children).find(element => element.dataset.tab === tab);
    if (!entry || !panel) return;
    const width = panelWidth(tab) ?? parseFloat(getComputedStyle(panel).width);
    if (!Number.isFinite(width)) throw new Error(`Advanced Interface | Cannot measure sidebar tab "${tab}".`);
    setStyles(entry, {width: `${width}px`});
    for (const [element, x, y] of [
      [entry, position.x, position.y],
      [panel, position.x + position.panelX, position.y + position.panelY]
    ]) {
      const container = element.closest("#ui-right");
      const transformed = container && getComputedStyle(container).transform !== "none";
      const rect = transformed ? container.getBoundingClientRect() : {left: 0, top: 0};
      const scale = transformed ? rect.height / container.offsetHeight || 1 : 1;
      element.classList.add("advanced-interface-floating");
      const rowChanged = element.classList.contains("advanced-interface-bottom-row") !== position.bottom;
      element.classList.toggle("advanced-interface-bottom-row", position.bottom);
      if (rowChanged && element === ui.chat?.element) ui.chat.scrollBottom();
      element.style.setProperty("--advanced-interface-float-x", `${(x - rect.left) / scale}px`);
      element.style.setProperty("--advanced-interface-float-y", `${(y - rect.top) / scale}px`);
      if (element === panel) {
        element.style.setProperty("--advanced-interface-float-offset-y", `${position.orientationOffset / scale}px`);
      }
    }
  }

  #clearFloatingTab(tab) {
    const entry = Array.from(this.element.querySelectorAll("#sidebar-tabs > menu > li"))
      .find(element => element.querySelector("[data-tab]")?.dataset.tab === tab);
    const panel = Array.from(this.element.querySelector("#sidebar-content").children)
      .find(element => element.dataset.tab === tab);
    for (const element of [entry, panel]) {
      if (!element) continue;
      element.classList.remove("advanced-interface-floating");
      element.style.removeProperty("--advanced-interface-float-x");
      element.style.removeProperty("--advanced-interface-float-y");
      element.style.removeProperty("--advanced-interface-float-offset-y");
    }
  }

  #finishTabDrag(restore = false, positions) {
    if (!this.#draggedEntry) return;
    const tab = this.#draggedEntry.querySelector("[data-tab]")?.dataset.tab;
    const changedFloating = this.#dragLayout.wasFloating !== this.#floatingTabs.has(tab);
    const controls = changedFloating && !this.element.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? Array.from(this.#draggedEntry.querySelectorAll(".advanced-interface-tab-actions:not([hidden]) [data-tab-control]"),
        control => [control, control.cloneNode(true), control.offsetLeft])
      : [];
    positions ??= this.#captureTabPositions();
    if (restore) this.#restoreDragLayout();
    this.#draggedEntry.classList.remove("advanced-interface-tab-dragging");
    if (this.#dragVisual) {
      if (this.#floatingTabs.get(tab) !== this.#dragVisual.position) {
        this.#dragVisual.orientationAnimation?.cancel();
        const panel = ui[tab]?.element;
        if (panel) this.#orientationAnimations.delete(panel);
      }
      if (!this.#floatingTabs.has(tab)) this.#clearFloatingTab(tab);
    }
    this.#draggedEntry = undefined;
    this.#dragAnchor = undefined;
    this.#dragLayout = undefined;
    this.#dragVisual = undefined;
    this.#dragOverlay?.remove();
    this.#dragOverlay = undefined;
    this.#ignoreClickUntil = Date.now() + 250;
    this.#syncPanels();
    for (const [control, previous, left] of controls) {
      this.#controlTransitions.get(control)?.();
      previous.removeAttribute("data-tab-control");
      previous.removeAttribute("data-tooltip");
      previous.setAttribute("aria-hidden", "true");
      previous.inert = true;
      Object.assign(previous.style, {position: "absolute", left: `${left}px`, top: "0", pointerEvents: "none"});
      control.parentElement.append(previous);
      const oldAnimation = previous.animate(
        [{opacity: 1}, {opacity: 0, offset: 0.5}, {opacity: 0}], {duration: 180}
      );
      const newAnimation = control.animate(
        [{opacity: 0}, {opacity: 0, offset: 0.5}, {opacity: 1}], {duration: 180}
      );
      const cleanup = () => {
        oldAnimation.cancel();
        newAnimation.cancel();
        previous.remove();
        this.#controlTransitions.delete(control);
      };
      this.#controlTransitions.set(control, cleanup);
      newAnimation.onfinish = cleanup;
    }
    this.#animateTabPositions(positions, changedFloating ? 250 : 120);
    return tab;
  }

  #hoverTab(tab, entered) {
    if (this.#resetPromise) return;
    if (this.#floatingTabs.has(tab)) return;
    const entry = this.element.querySelector(`#sidebar-tabs [data-tab="${tab}"]`)?.closest("li");
    const panel = ui[tab]?.element;
    if (entered || this.#pinned.has(tab) || this.#draggedEntry
      || entry?.matches(":hover, :has(:focus-visible)") || panel?.matches(":hover, :has(:focus-visible)")) {
      this.#cancelClosingFade(tab, entered && !this.#pinned.has(tab));
      return;
    }
    if (!this.#openTabs.has(tab) || this.#closingFades.has(tab)) return;
    const duration = fadeMilliseconds(entry, "--advanced-interface-hover-fade-duration");
    if (duration === 0) {
      this.closeTab(tab);
      return;
    }
    const fading = this.#shown.has(tab) ? [panel] : [entry, panel];
    const opacities = this.#restoringFades.has(tab)
      ? fading.map(element => Number(getComputedStyle(element).opacity))
      : fading.map(() => 1);
    this.#cancelRestoringFade(tab);
    if (fading.includes(entry)) entry.classList.add("advanced-interface-entry-fading");
    const animations = fading.map((element, index) => element.animate(
      [{opacity: opacities[index]}, {opacity: 0}],
      {duration, easing: "ease", fill: "both"}
    ));
    this.#closingFades.set(tab, animations);
    animations.at(-1).onfinish = () => {
      if (this.#closingFades.get(tab) === animations) this.closeTab(tab);
    };
  }

  changeTab(tab, group, options = {}) {
    if (group !== "primary") return super.changeTab(tab, group, options);
    const button = Array.from(this.element.querySelectorAll("#sidebar-tabs [data-tab]"))
      .find(element => element.dataset.tab === tab);
    if (!button || button.closest("li").hidden) {
      throw new Error(`Advanced Interface | Sidebar tab "${tab}" is not available.`);
    }

    this.#cancelTabMoves();
    const wasOpen = this.#openTabs.has(tab);
    this.#cancelClosingFade(tab);
    this.#cancelReturningTab(tab);
    this.#openTabs.add(tab);
    this.tabGroups.primary = tab;
    if (!this.expanded) this.expand();
    else this.#syncPanels();
    if (!wasOpen) {
      this.#notifyTab(tab, true);
      Hooks.callAll("changeSidebarTab", ui[tab]);
    }
    this.#raisePanel(tab);
    ui[tab].element?.scrollIntoView({block: "nearest", inline: "nearest"});
  }

  #raisePanel(tab) {
    if (!this.#openTabs.has(tab)) return;
    const panel = Array.from(this.element.querySelector("#sidebar-content").children)
      .find(panel => panel.dataset.tab === tab);
    if (!panel) return;
    const entry = this.element.querySelector(`#sidebar-tabs [data-tab="${tab}"]`)?.closest("li");
    const layer = String(++this.#panelLayer);
    this.#panelLayers.set(tab, layer);
    panel.style.zIndex = layer;
    if (entry) entry.style.zIndex = layer;
  }

  closeTab(tab) {
    if (this.#floatingTabs.has(tab) && !this.#resetPromise
      && !this.element.ownerDocument.defaultView.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (this.#closingFades.has(tab)) return;
      const entry = this.element.querySelector(`#sidebar-tabs [data-tab="${tab}"]`).closest("li");
      const panel = ui[tab].element;
      const animations = [entry, panel].map(element => {
        const opacity = getComputedStyle(element).opacity;
        element.classList.add("advanced-interface-floating-closing");
        return element.animate(
          [{opacity}, {opacity: 0}],
          {duration: 180, easing: "ease-out", fill: "forwards"}
        );
      });
      this.#closingFades.set(tab, animations);
      animations.at(-1).onfinish = () => {
        if (this.#closingFades.get(tab) === animations) this.#completeTabClose(tab);
      };
      return;
    }
    this.#completeTabClose(tab);
  }

  #completeTabClose(tab) {
    this.#cancelTabFades(tab);
    if (!this.#openTabs.has(tab)) return;
    const positions = this.#captureTabPositions();
    const returning = this.#floatingTabs.has(tab) ? this.#holdReturningTab(tab) : undefined;
    this.#floatingTabs.delete(tab);
    this.#clearFloatingTab(tab);
    this.#openTabs.delete(tab);
    this.#panelLayers.delete(tab);
    if (this.#openTabs.size && this.tabGroups.primary === tab) {
      this.tabGroups.primary = Array.from(this.#openTabs).at(-1);
    }
    this.#syncPanels();
    this.#notifyTab(tab, false);
    if (!this.#openTabs.size) this.collapse();
    this.#animateTabPositions(positions);
    if (returning) this.#revealReturningTab(tab, returning).catch(reportError("Returning sidebar tab"));
  }

  // Core only hides unavailable tabs on first render; this keeps a tab's button in step with later changes.
  setTabAvailable(tab, available) {
    const entry = this.element?.querySelector(`#sidebar-tabs [data-tab="${tab}"]`)?.closest("li");
    if (!entry) return;
    if (!available) {
      this.#pinned.delete(tab);
      this.#shown.delete(tab);
      this.#savePanelStates();
      this.closeTab(tab);
    }
    entry.hidden = !available;
    if (!available) this.#cancelReturningTab(tab);
    this.#syncPanels();
  }

  toggleExpanded(expanded = !this.expanded) {
    if (expanded && !this.#openTabs.size) {
      this.changeTab(this.tabGroups.primary, "primary");
      return;
    }
    super.toggleExpanded(expanded);
    this.#syncPanels();
  }

  moveCompendiumBrowserButton(element) {
    const button = element.querySelector("button.open-compendium-browser");
    if (!button) return;
    this.#syncPanels();
    const entry = this.element.querySelector('#sidebar-tabs [data-tab="compendium"]')?.closest("li");
    const controls = entry?.querySelector(".advanced-interface-tab-actions");
    if (!controls) throw new Error("Advanced Interface | Cannot locate the Compendium Packs tab actions.");
    const icon = button.querySelector("i");
    if (!icon) throw new Error("Advanced Interface | Compendium Browser button is missing its icon.");
    button.className = `ui-control plain icon advanced-interface-compendium-browser ${icon.className}`;
    setButtonTooltip(button, localize("CompendiumBrowser"));
    button.draggable = false;
    button.addEventListener("click", event => event.stopPropagation());
    button.replaceChildren();
    controls.querySelector(".advanced-interface-compendium-browser")?.remove();
    controls.prepend(button);
    this.#syncPanels();
  }

  #syncPanels() {
    const content = this.element.querySelector("#sidebar-content");
    if (!content) return;
    const scrollbarSpace = this.#scrollbarSpace ??= panelScrollbarSpace(this.element);
    const scrollbarSpaceValue = `${scrollbarSpace}px`;
    if (this.element.style.getPropertyValue("--advanced-interface-panel-scrollbar-space") !== scrollbarSpaceValue) {
      this.element.style.setProperty("--advanced-interface-panel-scrollbar-space", scrollbarSpaceValue);
    }
    const panelsByTab = new Map(Array.from(content.children, panel => [panel.dataset.tab, panel]));
    const navigation = this.element.querySelector("#sidebar-tabs");
    navigation.classList.remove("faded-ui");
    navigation.dataset.tooltipDirection = "DOWN";
    navigation.setAttribute("aria-multiselectable", "true");
    navigation.setAttribute("aria-orientation", "horizontal");
    const placeables = navigation.querySelector('[data-tab="placeables"]');
    if (placeables && !game.settings.get("core", "noCanvas")) {
      placeables.closest("li").hidden = false;
      placeables.disabled = !ui.placeables.rendered;
    }
    const menu = navigation.querySelector("menu");
    if (this.#layoutMenu !== menu) {
      this.#layoutObserver?.disconnect();
      this.#layoutMenu = menu;
      let rowWidth = menu.clientWidth;
      this.#layoutObserver = new ResizeObserver(() => {
        if (menu.clientWidth === rowWidth) return;
        rowWidth = menu.clientWidth;
        this.#syncPanels();
      });
      this.#layoutObserver.observe(menu);
    }
    for (const button of menu.querySelectorAll(":scope > li > button:not([data-tab])")) {
      if (!button.dataset.tooltip && !button.dataset.tooltipText && !button.dataset.tooltipHtml) {
        button.dataset.tooltip = button.getAttribute("aria-label") || button.title;
      }
      button.removeAttribute("title");
      button.dataset.tooltipDirection = "DOWN";
    }
    this.#tabOrder ??= getPanelSetting("tabOrder", []);
    this.#tabSides ??= getPanelSetting("tabSides", {});
    this.#tabRows ??= getPanelSetting("tabRows", {});
    const tabOrder = this.#tabOrder.length ? this.#tabOrder : DEFAULT_TAB_ORDER;
    const entryKey = entry => entry.querySelector("[data-tab]")?.dataset.tab || entry.id;
    const entrySide = entry => this.#tabSides[entryKey(entry)]
      ?? DEFAULT_TAB_SIDES[entryKey(entry)] ?? "right";
    const entryRow = entry => (this.#tabRows[entryKey(entry)]
      ?? DEFAULT_TAB_ROWS[entryKey(entry)]) === "bottom" ? "bottom" : "top";
    const entryOrder = entry => {
      const tab = entry.querySelector("[data-tab]")?.dataset.tab;
      const index = tabOrder.indexOf(entryKey(entry));
      if (index >= 0) return index;
      return tab && !isManagedSidebarTab({tabName: tab}) && entryRow(entry) === "top" ? -1 : Infinity;
    };
    const ordered = Array.from(menu.children);
    ordered.sort((a, b) => entryOrder(a) - entryOrder(b));
    for (const [index, entry] of ordered.entries()) {
      if (menu.children[index] !== entry) menu.insertBefore(entry, menu.children[index]);
    }
    const entries = ordered.filter(entry => !entry.hidden && getComputedStyle(entry).display !== "none"
      && !(entry === this.#draggedEntry && this.#dragLayout.outside)
      && (!this.#floatingTabs.has(entryKey(entry)) || entry === this.#draggedEntry && this.#dragLayout.previewed));
    const availableWidth = menu.clientWidth;
    const widthForEntry = entry => {
      const tab = entry.querySelector("[data-tab]")?.dataset.tab;
      if (!this.expanded || !this.#openTabs.has(tab)) return 32;
      const panel = panelsByTab.get(tab);
      const width = panelWidth(tab) ?? (panel ? parseFloat(getComputedStyle(panel).width)
        : parseFloat(getComputedStyle(this.element).getPropertyValue("--sidebar-width")));
      if (!Number.isFinite(width)) throw new Error(`Advanced Interface | Cannot measure sidebar tab "${tab}".`);
      return width;
    };
    const scrollbarSpaceForEntry = entry => {
      const tab = entry.querySelector("[data-tab]")?.dataset.tab;
      return this.expanded && this.#openTabs.has(tab) && isManagedSidebarTab({tabName: tab})
        && panelsByTab.get(tab)?.classList.contains("advanced-interface-panel-overflow") ? scrollbarSpace : 0;
    };
    const rows = ["top", "bottom"].map(row => {
      const groups = ["left", "center", "right"].map(side => {
        const group = entries.filter(entry => entryRow(entry) === row && entrySide(entry) === side);
        if (row === "bottom") group.reverse();
        const widths = group.map(entry => widthForEntry(entry) + scrollbarSpaceForEntry(entry));
        const total = widths.reduce((sum, width) => sum + width, 0) + Math.max(0, widths.length - 1) * 4;
        return {side, group, widths, total};
      });
      return {row, groups};
    });
    const automaticallyClosed = [];
    for (const {groups} of rows) {
      const occupied = groups.filter(({group}) => group.length);
      let requiredWidth = occupied.reduce((sum, {total}) => sum + total, 0)
        + Math.max(0, occupied.length - 1) * 4;
      if (this.#draggedEntry || availableWidth <= 0 || requiredWidth <= availableWidth) continue;
      const protectedTab = this.tabGroups.primary;
      const drivingSide = groups.find(({group}) => group.some(entry => entryKey(entry) === protectedTab))?.side;
      const priority = drivingSide === "left" ? ["right", "center", "left"]
        : drivingSide === "right" ? ["left", "center", "right"]
        : ["left", "right", "center"];
      for (const side of priority) {
        const group = groups.find(group => group.side === side);
        for (const [index, entry] of group.group.entries()) {
          if (requiredWidth <= availableWidth) break;
          const tab = entryKey(entry);
          if (tab === protectedTab || !this.#openTabs.has(tab) || group.widths[index] <= 32) continue;
          this.#cancelTabFades(tab);
          this.#openTabs.delete(tab);
          this.#panelLayers.delete(tab);
          automaticallyClosed.push(tab);
          const saved = group.widths[index] - 32;
          group.widths[index] = 32;
          group.total -= saved;
          requiredWidth -= saved;
        }
      }
    }
    if (automaticallyClosed.includes(this.tabGroups.primary)) {
      this.tabGroups.primary = Array.from(this.#openTabs).at(-1);
    }
    for (const entry of ordered) {
      if (!entry.classList.contains("faded-ui")) entry.classList.add("faded-ui");
      if (!this.#fadeEntries.has(entry)) {
        this.#fadeEntries.add(entry);
        const syncFade = () => {
          const tab = entry.querySelector("[data-tab]")?.dataset.tab;
          const panel = Array.from(content.children).find(panel => panel.dataset.tab === tab);
          panel?.classList.toggle("advanced-interface-tab-unmuted",
            entry.matches(":hover, :has(:focus-visible)"));
          if (tab) this.#hoverTab(tab, entry.matches(":hover, :has(:focus-visible)")
            || !!panel?.matches(":hover, :has(:focus-visible)"));
        };
        for (const eventName of ["pointerenter", "pointerleave", "focusin", "focusout"]) {
          entry.addEventListener(eventName, () => queueMicrotask(syncFade));
        }
      }
    }
    for (const button of menu.querySelectorAll("[data-tab]")) {
      button.draggable = true;
    }
    if (!this.#dragContainers.has(navigation)) {
      this.#dragContainers.add(navigation);
      const view = navigation.ownerDocument.defaultView;
      let previewFrame;
      let previewPoint;
      const cancelPreview = () => {
        if (previewFrame !== undefined) view.cancelAnimationFrame(previewFrame);
        previewFrame = undefined;
        previewPoint = undefined;
      };
      const {signal} = this.#documentListeners;
      signal.addEventListener("abort", cancelPreview, {once: true});
      const dragLocation = event => {
        const navRect = navigation.getBoundingClientRect();
        const scale = navRect.height / navigation.offsetHeight || 1;
        const band = (4 + 32 + 16) * scale;
        const row = event.clientY < navRect.top + band ? "top"
          : event.clientY > navRect.bottom - band ? "bottom" : null;
        const area = (navigation.closest("#interface") ?? navigation).getBoundingClientRect();
        const fraction = (event.clientX - area.left) / area.width;
        const side = fraction < 1 / 3 ? "left" : fraction < 2 / 3 ? "center" : "right";
        return {row, side};
      };
      const previewDrag = event => {
        const {row, side} = dragLocation(event);
        if (!row) {
          if (this.#dragLayout.previewed || (this.#dragVisual && !this.#dragLayout.outside)) {
            const positions = this.#captureTabPositions();
            this.#restoreDragLayout();
            this.#dragLayout.outside = !!this.#dragVisual;
            this.#syncPanels();
            this.#animateTabPositions(positions, 250);
          }
          return;
        }
        const returning = this.#dragLayout.outside;
        const previousPositions = returning ? this.#captureTabPositions() : undefined;
        this.#dragLayout.outside = false;
        const dragged = this.#draggedEntry;
        const key = entryKey(dragged);
        const rect = dragged.getBoundingClientRect();
        const order = Array.from(menu.children);
        const candidates = order.filter(entry => entry !== dragged && !entry.hidden && !this.#floatingTabs.has(entryKey(entry))
          && getComputedStyle(entry).display !== "none" && entryRow(entry) === row && entrySide(entry) === side);
        const visual = row === "bottom" ? candidates.toReversed() : candidates;
        const scale = navigation.getBoundingClientRect().width / navigation.offsetWidth;
        // Use destination positions so animated neighbors do not make the insertion gap oscillate.
        const centers = visual.map(entry => {
          const bounds = entry.getBoundingClientRect();
          const transform = new view.DOMMatrixReadOnly(getComputedStyle(entry).transform);
          return bounds.left - transform.m41 * scale + bounds.width / 2;
        });
        const left = event.clientX - this.#dragAnchor.x * scale;
        const right = left + rect.width;
        let insertion;
        if (row === entryRow(dragged) && side === entrySide(dragged)) {
          const group = order.filter(entry => entry === dragged || candidates.includes(entry));
          if (row === "bottom") group.reverse();
          insertion = group.indexOf(dragged);
          const threshold = 4 * scale;
          // Swap on the leading edge, not after the pointer crosses an entire open panel.
          if (insertion > 0 && left < centers[insertion - 1] - threshold) {
            while (insertion > 0 && left < centers[insertion - 1] - threshold) insertion--;
          } else if (insertion < visual.length && right > centers[insertion] + threshold) {
            while (insertion < visual.length && right > centers[insertion] + threshold) insertion++;
          } else if (!returning) return;
        } else {
          const point = side === "left" ? left : side === "right" ? right : (left + right) / 2;
          insertion = centers.findIndex(center => point < center);
          if (insertion < 0) insertion = visual.length;
        }
        const target = visual[insertion];
        const next = order.filter(entry => entry !== dragged);
        let index = order.indexOf(dragged);
        if (candidates.length) {
          index = row === "bottom" ? (target ? next.indexOf(target) + 1 : next.indexOf(candidates[0]))
            : (target ? next.indexOf(target) : next.indexOf(candidates.at(-1)) + 1);
        }
        next.splice(index, 0, dragged);
        if (side === entrySide(dragged) && row === entryRow(dragged)
          && next.every((entry, i) => entry === order[i]) && !returning) return;
        const positions = previousPositions ?? this.#captureTabPositions();
        this.#tabSides[key] = side;
        this.#tabRows[key] = row;
        this.#tabOrder = next.map(entryKey).filter(Boolean);
        this.#dragLayout.previewed = true;
        this.#syncPanels();
        this.#animateTabPositions(positions, returning ? 250 : undefined);
      };
      const moveDragVisual = point => {
        if (!this.#dragVisual) return;
        const {scale, panelX, panelY, topPanelY, bottomPanelY, tab} = this.#dragVisual;
        const bottom = dragLocation(point).row === "bottom";
        const panel = ui[tab]?.element;
        const orientationChanged = bottom !== this.#dragVisual.bottom;
        const previousTop = orientationChanged && panel ? getComputedStyle(panel).top : null;
        const position = {
          x: point.clientX - this.#dragAnchor.x * scale,
          y: point.clientY - this.#dragAnchor.y * scale,
          panelX, panelY, bottom,
          orientationOffset: (bottom ? bottomPanelY : topPanelY) - panelY
        };
        this.#dragVisual.bottom = bottom;
        this.#dragVisual.position = position;
        this.#positionFloatingTab(tab, position);
        if (orientationChanged && panel) {
          this.#dragVisual.orientationAnimation?.cancel();
          const nextTop = getComputedStyle(panel).top;
          if (!view.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            const animation = this.#dragVisual.orientationAnimation = panel.animate(
              [{top: previousTop}, {top: nextTop}], {duration: 120, easing: "ease-out"}
            );
            this.#orientationAnimations.set(panel, animation);
            animation.onfinish = () => {
              if (this.#orientationAnimations.get(panel) === animation) this.#orientationAnimations.delete(panel);
            };
          }
        }
      };
      navigation.addEventListener("contextmenu", event => {
        const entry = event.target.closest("#sidebar-tabs li");
        if (!entry?.querySelector("[data-tab]")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this._onClickTab(event);
      }, {capture: true});
      navigation.addEventListener("auxclick", event => {
        if (event.button !== 2 || !event.target.closest("[data-tab]")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, {capture: true});
      navigation.addEventListener("dragstart", event => {
        const button = event.target.closest("button[draggable]");
        if (!button) return;
        this.#cancelReturningTab(button.dataset.tab);
        this.#cancelTabMoves();
        this.#draggedEntry = button.closest("li");
        this.#dragLayout = {
          order: [...this.#tabOrder], sides: {...this.#tabSides}, rows: {...this.#tabRows},
          previewed: false, outside: this.#floatingTabs.has(button.dataset.tab),
          wasFloating: this.#floatingTabs.has(button.dataset.tab)
        };
        const dragged = this.#draggedEntry;
        navigation.ownerDocument.defaultView.requestAnimationFrame(() => {
          if (this.#draggedEntry !== dragged) return;
          if (!this.#dragVisual) dragged.classList.add("advanced-interface-tab-dragging");
          else {
            this.#dragOverlay = navigation.ownerDocument.createElement("div");
            this.#dragOverlay.className = "advanced-interface-drag-overlay";
            navigation.ownerDocument.body.append(this.#dragOverlay);
            moveDragVisual(event);
          }
        });
        const rect = button.getBoundingClientRect();
        const scale = rect.height / button.offsetHeight || 1;
        this.#dragAnchor = {x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale};
        const tab = button.dataset.tab;
        const panel = this.#openTabs.has(tab) && ui[tab]?.element;
        if (panel) {
          const animation = this.#orientationAnimations.get(panel);
          if (animation) {
            panel.style.setProperty("--advanced-interface-float-offset-y", getComputedStyle(panel).top);
            animation.cancel();
            this.#orientationAnimations.delete(panel);
          }
          const entryRect = dragged.getBoundingClientRect();
          const panelRect = panel.getBoundingClientRect();
          const bottom = dragged.classList.contains("advanced-interface-bottom-row");
          const panelY = panelRect.top - entryRect.top;
          this.#dragVisual = {
            tab, scale, panelX: panelRect.left - entryRect.left, panelY, bottom,
            topPanelY: bottom ? rect.bottom - entryRect.top + 4 * scale : panelY,
            bottomPanelY: bottom ? panelY : -panelRect.height - 4 * scale
          };
          const image = navigation.ownerDocument.createElement("canvas");
          image.width = image.height = 1;
          event.dataTransfer.setDragImage(image, 0, 0);
        }
        this.#cancelAllTabFades();
        event.dataTransfer.setData("text/plain", entryKey(this.#draggedEntry));
        event.dataTransfer.effectAllowed = "move";
        event.stopPropagation();
      });
      navigation.ownerDocument.addEventListener("dragover", event => {
        if (!this.#draggedEntry) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        previewPoint = {clientX: event.clientX, clientY: event.clientY};
        previewFrame ??= view.requestAnimationFrame(() => {
          previewFrame = undefined;
          const point = previewPoint;
          previewPoint = undefined;
          if (this.#draggedEntry) {
            previewDrag(point);
            moveDragVisual(point);
          }
        });
      }, {signal});
      navigation.ownerDocument.addEventListener("drop", event => {
        if (!this.#draggedEntry) return;
        cancelPreview();
        event.preventDefault();
        event.stopPropagation();
        const tab = this.#draggedEntry.querySelector("[data-tab]")?.dataset.tab;
        const {row} = dragLocation(event);
        if (tab && !row && this.#dragVisual) {
          moveDragVisual(event);
          this.#floatingTabs.set(tab, this.#dragVisual.position);
          this.#finishTabDrag(true);
          this.#raisePanel(tab);
          return;
        }
        // Open a closed tab in place without consuming space in the dock.
        if (tab && !row) {
          const anchor = this.#dragAnchor;
          const button = this.#draggedEntry.querySelector("[data-tab]");
          const scale = button.getBoundingClientRect().height / button.offsetHeight || 1;
          const positions = this.#captureTabPositions();
          positions.delete(this.#draggedEntry);
          this.#restoreDragLayout();
          this.#floatingTabs.set(tab, {
            x: event.clientX - anchor.x * scale,
            y: event.clientY - anchor.y * scale,
            panelX: 0, panelY: (button.offsetHeight + 4) * scale, bottom: false, orientationOffset: 0
          });
          this.changeTab(tab, "primary");
          this.#finishTabDrag(true, positions);
          this.#raisePanel(tab);
          return;
        }
        previewDrag(event);
        if (tab) this.#floatingTabs.delete(tab);
        this.#finishTabDrag();
        if (tab) this.#raisePanel(tab);
        setPanelSettings({tabOrder: [...this.#tabOrder], tabSides: {...this.#tabSides}, tabRows: {...this.#tabRows}})
          .catch(reportError("Saving tab layout"));
      }, {signal});
      navigation.addEventListener("dragend", () => {
        cancelPreview();
        const tab = this.#finishTabDrag(true);
        if (tab) this.#hoverTab(tab, false);
      });
    }
    for (const button of this.element.querySelectorAll("#sidebar-tabs [data-tab]")) {
      const active = this.#openTabs.has(button.dataset.tab);
      button.classList.toggle("active", active);
      if (button.getAttribute("aria-pressed") !== String(active)) button.setAttribute("aria-pressed", String(active));
      if (active) {
        for (const attribute of ["data-tooltip", "data-tooltip-text", "data-tooltip-html", "title"]) {
          button.removeAttribute(attribute);
        }
        if (game.tooltip.element === button) game.tooltip.deactivate();
      } else {
        button.dataset.tooltip = button.dataset.advancedInterfaceTooltip || button.getAttribute("aria-label");
      }
      button.dataset.tooltipDirection = "DOWN";
      let label = button.querySelector(".advanced-interface-tab-label");
      if (!label) {
        label = button.ownerDocument.createElement("span");
        label.className = "advanced-interface-tab-label";
        label.setAttribute("aria-hidden", "true");
        button.append(label);
      }
      const title = button.dataset.advancedInterfaceTooltip || button.getAttribute("aria-label");
      if (label.textContent !== title) label.textContent = title;
      const entry = button.closest("li");
      let controls = entry.querySelector(".advanced-interface-tab-actions");
      if (!controls) {
        controls = button.ownerDocument.createElement("span");
        controls.className = "advanced-interface-tab-actions";
        for (const [action, icon, state] of [
          ["Show", "eye", this.#shown], ["Pin", "thumbtack", this.#pinned]
        ]) {
          const control = createButton(button.ownerDocument, `ui-control plain icon fa-solid fa-${icon}`, {
            label: localize(`Tabs.${action}`),
            context: `Tab ${action}`,
            onClick: async () => {
              const tab = button.dataset.tab;
              if (this.#floatingTabs.has(tab)) {
                this.closeTab(tab);
                if (action === "Show") {
                  const windowId = ui[tab].popout?.window?.windowId;
                  const detached = foundry.applications.detached.windows.get(windowId)?.window;
                  if (detached && !detached.closed) {
                    detached.focus();
                    return;
                  }
                  await ui[tab].renderPopout();
                  await ui[tab].popout.detachWindow();
                }
                return;
              }
              if (!state.delete(tab)) state.add(tab);
              this.#cancelTabFades(tab);
              this.#savePanelStates();
              this.#syncPanels();
              this.#hoverTab(tab, false);
            }
          });
          control.dataset.tabControl = action;
          controls.append(control);
        }
        entry.append(controls);
      }
      const configurations = TAB_CONFIGURATIONS[button.dataset.tab] ?? [];
      for (const [key, icon] of configurations) {
        const menu = game.settings.menus.get(key);
        if (!menu || controls.querySelector(`[data-settings-menu="${key}"]`)) continue;
        const configure = createButton(button.ownerDocument, `ui-control plain icon fa-solid fa-${icon}`, {
          label: game.i18n.localize(menu.label),
          onClick: () => new menu.type().render({force: true})
        });
        configure.dataset.settingsMenu = key;
        configure.disabled = !!menu.restricted && !game.user.isGM;
        controls.insertBefore(configure, controls.querySelector('[data-tab-control="Show"]'));
      }
      if (button.dataset.tab === "tables") {
        let animate = controls.querySelector(".advanced-interface-animate-tables");
        if (!animate) {
          const setting = game.settings.settings.get("core.animateRollTable");
          animate = createButton(button.ownerDocument, "ui-control plain icon fa-solid fa-dice advanced-interface-animate-tables", {
            label: game.i18n.localize(setting.name),
            onClick: async () => {
              await game.settings.set("core", "animateRollTable", !game.settings.get("core", "animateRollTable"));
              this.#syncPanels();
            }
          });
          controls.insertBefore(animate, controls.querySelector('[data-tab-control="Show"]'));
        }
        animate.setAttribute("aria-pressed", String(game.settings.get("core", "animateRollTable")));
      }
      if (button.dataset.tab === "advancedNotifications"
        && !controls.querySelector(".advanced-interface-notifications-clear")) {
        const clear = createButton(button.ownerDocument, "ui-control plain icon fa-solid fa-trash-can advanced-interface-notifications-clear", {
          label: localize("Notifications.Clear"),
          context: "Clear notifications",
          onClick: clearNotifications
        });
        controls.insertBefore(clear, controls.querySelector('[data-tab-control="Show"]'));
      }
      const directory = DIRECTORY_VISIBILITY[button.dataset.tab]?.name;
      if (directory) {
        if (!controls.querySelector(`.advanced-interface-toggle-${directory}-directory`)) {
          controls.prepend(createDirectoryToggle(button.ownerDocument, button.dataset.tab, "ui-control plain icon"));
        }
        syncDirectoryVisibility(button.dataset.tab);
      }
      if (button.dataset.tab === "advancedPlayers" && game.system.id === "dnd5e") {
        let party = controls.querySelector(".advanced-interface-party-sheet");
        if (!party) {
          party = createPartySheetButton(button.ownerDocument, "ui-control plain icon");
          controls.prepend(party);
        }
        party.disabled = !game.actors.party?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED);
      }
      controls.hidden = !active;
      if (!active && controls.contains(game.tooltip.element)) game.tooltip.deactivate();
      entry.style.setProperty("--advanced-interface-tab-actions-width", `${controls.children.length * 32}px`);
      for (const control of controls.querySelectorAll("[data-tab-control]")) {
        const pin = control.dataset.tabControl === "Pin";
        const floating = this.#floatingTabs.has(button.dataset.tab);
        const on = (pin ? this.#pinned : this.#shown).has(button.dataset.tab);
        control.classList.toggle("fa-xmark", floating && pin);
        control.classList.toggle("fa-arrow-up-right-from-square", floating && !pin);
        control.classList.toggle("fa-thumbtack", !floating && pin);
        if (floating) {
          control.removeAttribute("aria-pressed");
          control.classList.remove("fa-eye", "fa-eye-slash");
          setButtonTooltip(control, game.i18n.localize(pin ? "Close" : "APPLICATION.ACTIONS.Detach"));
        } else {
          if (control.getAttribute("aria-pressed") !== String(on)) control.setAttribute("aria-pressed", String(on));
          setButtonTooltip(control, localize(`Tabs.${pin ? (on ? "Unpin" : "Pin") : (on ? "Hide" : "Show")}`));
          if (!pin) setVisibilityIcon(control, !on);
        }
        if (game.tooltip?.element === control) game.tooltip.activate(control, {text: control.dataset.tooltip});
      }
      entry.classList.toggle("advanced-interface-always-shown", this.#shown.has(button.dataset.tab));
      entry.classList.toggle("advanced-interface-pinned", this.#pinned.has(button.dataset.tab));
      entry.style.zIndex = this.#panelLayers.get(button.dataset.tab) ?? "";
    }
    for (const panel of content.children) {
      panel.style.zIndex = this.#panelLayers.get(panel.dataset.tab) ?? "";
      const width = panelWidth(panel.dataset.tab);
      if (width !== undefined) {
        const extra = isManagedSidebarTab({tabName: panel.dataset.tab})
          && panel.classList.contains("advanced-interface-panel-overflow") ? scrollbarSpace : 0;
        setStyles(panel, {width: `${width + extra}px`});
      }
      if (!panel.classList.contains("faded-ui")) panel.classList.add("faded-ui");
      panel.classList.toggle("active", this.#openTabs.has(panel.dataset.tab));
      panel.classList.toggle("advanced-interface-always-shown", this.#shown.has(panel.dataset.tab));
      panel.classList.toggle("advanced-interface-pinned", this.#pinned.has(panel.dataset.tab));
      if (!this.#fadePanels.has(panel)) {
        this.#fadePanels.add(panel);
        const syncFade = () => {
          const entry = Array.from(menu.children).find(entry =>
            entry.querySelector("[data-tab]")?.dataset.tab === panel.dataset.tab);
          entry?.classList.toggle("advanced-interface-panel-unmuted",
            panel.classList.contains("active") && panel.matches(":hover, :has(:focus-visible)"));
          this.#hoverTab(panel.dataset.tab, panel.matches(":hover, :has(:focus-visible)")
            || !!entry?.matches(":hover, :has(:focus-visible)"));
        };
        for (const eventName of ["pointerenter", "pointerleave", "focusin", "focusout"]) {
          panel.addEventListener(eventName, () => queueMicrotask(syncFade));
        }
        // Controls use only the tab shortcut; third-party panels retain their context menus.
        panel.addEventListener("contextmenu", event => {
          if (panel.dataset.tab === "advancedControls" || !isManagedSidebarTab({tabName: panel.dataset.tab})) return;
          if (!this.#openTabs.has(panel.dataset.tab)) return;
          if (getCardHeaderMenuButton(event)) return;
          if (!event.target.closest("input, textarea, select, [contenteditable]")) event.preventDefault();
          this.#cyclePanelVisibility(panel.dataset.tab);
        }, {capture: true});
      }
    }
    for (const className of Array.from(content.classList)) {
      if (className.startsWith("active-") && !this.#openTabs.has(className.slice(7))) content.classList.remove(className);
    }
    for (const tab of this.#openTabs) {
      if (!content.classList.contains(`active-${tab}`)) content.classList.add(`active-${tab}`);
    }
    for (const {row, groups} of rows) {
      const [left, center, right] = groups;
      const leftGap = left.group.length ? 4 : 0;
      const rightGap = right.group.length ? 4 : 0;
      const requiredWidth = groups.filter(({group}) => group.length)
        .reduce((sum, {total}) => sum + total + 4, -4);
      let centerStart = Math.max(left.total + leftGap,
        Math.min((availableWidth - center.total) / 2,
          availableWidth - right.total - rightGap - center.total));
      centerStart = Math.max(0, Math.min(centerStart, availableWidth - center.total));
      const starts = requiredWidth > availableWidth
        ? [0, left.total + leftGap, left.total + leftGap + center.total + (center.group.length ? rightGap : 0)]
        : center.group.length
        ? [Math.min(0, centerStart - leftGap - left.total), centerStart,
          Math.max(availableWidth - right.total, centerStart + center.total + rightGap)]
        : [0, centerStart, availableWidth - right.total];
      for (const [column, {side, group, widths}] of groups.entries()) {
        let offset = 0;
        for (const [index, entry] of group.entries()) {
          const tabWidth = widths[index] - scrollbarSpaceForEntry(entry);
          const width = `${tabWidth}px`;
          const anchor = side === "left" ? 0 : side === "center"
            ? (availableWidth - tabWidth) / 2 : availableWidth - tabWidth;
          const translate = `${starts[column] + offset - anchor}px 0`;
          offset += widths[index] + 4;
          const button = entry.querySelector("[data-tab]");
          const panel = button && panelsByTab.get(button.dataset.tab);
          setStyles(entry, {width, gridRow: row === "bottom" ? "3" : "1", alignSelf: row === "bottom" ? "end" : "start"});
          for (const element of [entry, ...entry.querySelectorAll("[data-tooltip]")]) {
            const direction = row === "bottom" ? "UP" : "DOWN";
            if (element.dataset.tooltipDirection !== direction) element.dataset.tooltipDirection = direction;
          }
          for (const item of [entry, panel]) {
            if (!item) continue;
            const rowChanged = item.classList.contains("advanced-interface-bottom-row") !== (row === "bottom");
            item.classList.toggle("advanced-interface-bottom-row", row === "bottom");
            if (rowChanged && item === ui.chat?.element) ui.chat.scrollBottom();
            setStyles(item, {
              gridColumn: String(column + 1),
              justifySelf: side === "left" ? "start" : side === "center" ? "center" : "end",
              translate
            });
          }
          if (panel) {
            setStyles(panel, {gridRow: "1", alignSelf: row === "bottom" ? "end" : "start"});
          }
        }
      }
    }
    this.element.classList.toggle("advanced-interface-has-bottom-row",
      entries.some(entry => entryRow(entry) === "bottom"));
    for (const [tab, position] of this.#floatingTabs) {
      if (tab !== this.#dragVisual?.tab) this.#positionFloatingTab(tab, position);
    }
    decorateIconButtons(menu);
    for (const container of [navigation, content]) {
      if (this.#scrollContainers.has(container)) continue;
      this.#scrollContainers.add(container);
      container.addEventListener("scroll", () => {
        const other = container === navigation ? content : navigation;
        if (other.scrollLeft !== container.scrollLeft) other.scrollLeft = container.scrollLeft;
      }, {passive: true});
    }
    for (const tab of automaticallyClosed) this.#notifyTab(tab, false);
    if (automaticallyClosed.length && !this.#openTabs.size) this.collapse();
  }

  #notifyTab(tab, active) {
    const app = ui[tab];
    const eventName = active ? "activate" : "deactivate";
    app._doEvent(active ? app._onActivate : app._onDeactivate, {
      eventName,
      hookName: eventName
    });
  }
}
