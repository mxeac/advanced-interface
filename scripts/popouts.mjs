import {decorateIconButtons, decorateLeadingIcons} from "./interface-components.mjs";
import {panelScrollbarSpace, panelWidth} from "./sidebar.mjs";
import {createButton, isManagedSidebarTab, layoutStyles, reportError, setButtonTooltip} from "./helper.mjs";
import {syncDocumentColors} from "./color-settings.mjs";

const closingWindows = new WeakMap();
const closingPopouts = new WeakMap();
const unloadNotified = new WeakMap();
const closeNotified = new WeakSet();
const failedWindowCleanup = new WeakSet();
let windowMonitor;

async function closeStalePopout(app) {
  let pending = closingPopouts.get(app);
  if (!pending) {
    pending = (async () => {
      try {
        await app.close({animate: false});
      } finally {
        closingPopouts.delete(app);
      }
    })();
    closingPopouts.set(app, pending);
  }
  await pending;
}

function cleanupClosedWindow(id, descriptor) {
  let pending = closingWindows.get(descriptor);
  if (pending) return pending;
  pending = (async () => {
    try {
      const notified = unloadNotified.get(descriptor.window);
      if (notified !== undefined) {
        // Let Foundry's one-second close timer finish before this window ID can be reused.
        const delay = Math.max(0, 1100 - (Date.now() - notified));
        if (delay) await new Promise(resolve => window.setTimeout(resolve, delay));
      }
      await Promise.all([...descriptor.applications.values()].map(closeStalePopout));
      const windows = foundry.applications.detached.windows;
      if (windows.get(id) !== descriptor || !descriptor.window.closed) return;
      windows.delete(id);
      if (!closeNotified.has(descriptor.window)) Hooks.callAll("closeDetachedWindow", id, descriptor.window);
    } finally {
      closingWindows.delete(descriptor);
    }
  })();
  closingWindows.set(descriptor, pending);
  return pending;
}

function monitorDetachedWindows() {
  if (windowMonitor !== undefined) return;
  windowMonitor = window.setInterval(() => {
    const windows = foundry.applications.detached.windows;
    if (!windows.size) {
      window.clearInterval(windowMonitor);
      windowMonitor = undefined;
      return;
    }
    for (const [id, descriptor] of windows) {
      if (!descriptor.window.closed || closingWindows.has(descriptor) || failedWindowCleanup.has(descriptor)
        || ![...descriptor.applications.values()].some(isManagedSidebarTab)) continue;
      cleanupClosedWindow(id, descriptor).catch(error => {
        failedWindowCleanup.add(descriptor);
        reportError("Cleaning up closed sidepanel window")(error);
      });
    }
  }, 500);
}

async function recoverClosedPopout(app) {
  if (!app?.window?.windowId) return;
  const descriptor = foundry.applications.detached.windows.get(app.window.windowId);
  if (descriptor?.window.closed) {
    failedWindowCleanup.delete(descriptor);
    await cleanupClosedWindow(app.window.windowId, descriptor);
  } else if (!descriptor && app.element && !app.element.ownerDocument.defaultView) {
    await closeStalePopout(app);
  }
}

// Managed popouts close immediately instead of playing Foundry's shrink animation.
export function patchPopoutClose() {
  const AbstractSidebarTab = foundry.applications.sidebar.AbstractSidebarTab;
  const close = AbstractSidebarTab.prototype.close;
  AbstractSidebarTab.prototype.close = function(options = {}) {
    if (this.isPopout && isManagedSidebarTab(this)) options = {animate: false, ...options};
    return close.call(this, options);
  };
  const render = AbstractSidebarTab.prototype.render;
  AbstractSidebarTab.prototype.render = function(...args) {
    const popout = this.isPopout ? this : this.popout;
    if (!isManagedSidebarTab(this) || !popout?.window?.windowId) return render.apply(this, args);
    const descriptor = foundry.applications.detached.windows.get(popout.window.windowId);
    if (descriptor && !descriptor.window.closed) return render.apply(this, args);
    if (!descriptor && popout.element?.ownerDocument.defaultView) return render.apply(this, args);
    return recoverClosedPopout(popout).then(() => render.apply(this, args));
  };
  Hooks.on("openDetachedWindow", (_id, win) => {
    win.addEventListener("beforeunload", () => unloadNotified.set(win, Date.now()));
    monitorDetachedWindows();
  });
  Hooks.on("closeDetachedWindow", (_id, win) => closeNotified.add(win));
  Hooks.once("ready", monitorDetachedWindows);
}

const popoutWindowControls = new WeakMap();
const popoutWindowLifecycles = new WeakSet();
const popoutTabControls = new WeakMap();
const detachedPopoutSizes = new WeakMap();

function stopDetachedPopoutSizing(app) {
  detachedPopoutSizes.get(app)?.disconnect();
  detachedPopoutSizes.delete(app);
}

function syncDetachedPopoutSize(app) {
  const element = app.element;
  const view = element?.ownerDocument.defaultView;
  if (!element || app.window.windowId !== app.id) {
    stopDetachedPopoutSizing(app);
    return;
  }
  const current = detachedPopoutSizes.get(app);
  if (current?.element === element && current.view === view) {
    current.schedule();
    return;
  }
  stopDetachedPopoutSizing(app);
  const content = element.querySelector(":scope > .window-content");
  let scrollbarSpace = panelScrollbarSpace(element);
  let scrollbarDirty = false;
  element.style.setProperty("--advanced-interface-detached-scrollbar-space", `${scrollbarSpace}px`);
  let frame;
  let requestedHeight;
  let requestedWidth;
  let resizeTimeout;
  const finishResize = () => {
    if (resizeTimeout !== undefined) view.clearTimeout(resizeTimeout);
    resizeTimeout = undefined;
    delete element.dataset.advancedInterfacePopoutResizing;
  };
  const observe = () => mutations.observe(element, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true,
    attributeFilter: ["class", "style", "hidden", "open"]
  });
  const update = () => {
    frame = undefined;
    if (!element.isConnected || view.closed || app.minimized) {
      finishResize();
      return;
    }
    // Viewport constraints hide the natural height of an expanded directory.
    const heightValue = element.style.getPropertyValue("height");
    const heightPriority = element.style.getPropertyPriority("height");
    const scrollTop = content?.scrollTop;
    const scrollLeft = content?.scrollLeft;
    let height;
    mutations.disconnect();
    try {
      if (scrollbarDirty) {
        scrollbarSpace = panelScrollbarSpace(element);
        element.style.setProperty("--advanced-interface-detached-scrollbar-space", `${scrollbarSpace}px`);
        scrollbarDirty = false;
      }
      element.style.setProperty("height", "auto", "important");
      element.style.setProperty("max-height", "none", "important");
      height = element.getBoundingClientRect().height;
    } finally {
      if (heightValue) element.style.setProperty("height", heightValue, heightPriority);
      else element.style.removeProperty("height");
      // Use the viewport-based CSS limit, not Foundry's cap from the previous window size.
      element.style.removeProperty("max-height");
      // Measuring at natural height temporarily removes the content's scroll range.
      if (content) {
        content.scrollTop = scrollTop;
        content.scrollLeft = scrollLeft;
      }
      observe();
    }
    const chrome = Math.max(0, view.outerHeight - view.innerHeight);
    const available = view.screen.availHeight
      - Math.max(0, view.screenY - (view.screen.availTop ?? 0));
    const target = Math.ceil(Math.min(height, Math.max(1, available - chrome)) + chrome);
    const scale = element.getBoundingClientRect().width / element.offsetWidth;
    const minimumWidth = Math.ceil((panelWidth(app.tabName) + scrollbarSpace) * scale
      + Math.max(0, view.outerWidth - view.innerWidth));
    const targetWidth = Math.max(view.outerWidth, minimumWidth);
    const growingToFit = target > view.outerHeight + 1 && height + chrome <= target + 1;
    if (!growingToFit) finishResize();
    if (Math.abs(view.outerHeight - target) <= 1 && Math.abs(view.outerWidth - targetWidth) <= 1) {
      requestedHeight = undefined;
      requestedWidth = undefined;
      return;
    }
    // Some hosts ignore or clamp resizeTo; do not retry an unchanged request indefinitely.
    if (requestedHeight === target && requestedWidth === targetWidth) return;
    requestedHeight = target;
    requestedWidth = targetWidth;
    if (growingToFit) {
      finishResize();
      element.dataset.advancedInterfacePopoutResizing = "";
      // resizeTo completes asynchronously; release the mask even if the host ignores it.
      resizeTimeout = view.setTimeout(finishResize, 250);
    }
    try {
      view.resizeTo(targetWidth, target);
    } catch (error) {
      stopDetachedPopoutSizing(app);
      reportError("Resizing detached sidepanel")(error);
    }
  };
  const schedule = () => {
    frame ??= view.requestAnimationFrame(update);
  };
  const onWindowResize = () => {
    scrollbarDirty = true;
    schedule();
  };
  const mutations = new view.MutationObserver(records => {
    if (records.some(record => record.type !== "attributes" || record.attributeName !== "style"
      || layoutStyles(record.oldValue) !== layoutStyles(record.target.getAttribute("style")))) schedule();
  });
  const resize = new view.ResizeObserver(schedule);
  detachedPopoutSizes.set(app, {
    element, view, schedule,
    disconnect() {
      mutations.disconnect();
      resize.disconnect();
      finishResize();
      element.removeEventListener("load", schedule, true);
      view.removeEventListener("resize", onWindowResize);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    }
  });
  observe();
  resize.observe(element);
  if (content) resize.observe(content);
  element.addEventListener("load", schedule, true);
  view.addEventListener("resize", onWindowResize);
  schedule();
}

function syncPopoutTabControls(app) {
  const header = app.element?.querySelector(":scope > .window-header");
  const source = ui.sidebar?.element?.querySelector(`#sidebar-tabs [data-tab="${app.tabName}"]`)
    ?.closest("li")?.querySelector(".advanced-interface-tab-actions");
  if (!header || !source) return;
  let state = popoutTabControls.get(app);
  if (state?.header !== header || state?.source !== source) {
    state?.observer.disconnect();
    header.querySelectorAll(".advanced-interface-popout-tab-action").forEach(button => button.remove());
    state = {header, source, buttons: new Map()};
    state.observer = new source.ownerDocument.defaultView.MutationObserver(() => syncPopoutTabControls(app));
    state.observer.observe(source, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["class", "aria-label", "aria-pressed", "aria-expanded", "data-tooltip", "disabled", "data-settings-menu"]
    });
    popoutTabControls.set(app, state);
  }
  const originals = [...source.querySelectorAll(":scope > button:not([data-tab-control])")];
  for (const [original, button] of state.buttons) {
    if (originals.includes(original)) continue;
    button.remove();
    state.buttons.delete(original);
  }
  let anchor = header.querySelector('[data-action="detach"], [data-action="toggleControls"], [data-action="close"]');
  for (const original of originals.toReversed()) {
    let button = state.buttons.get(original);
    if (!button) {
      const directoryClass = [...original.classList].find(name => name.startsWith("advanced-interface-toggle-"));
      if (directoryClass) header.querySelector(`button.${directoryClass}:not(.advanced-interface-popout-tab-action)`)?.remove();
      button = createButton(header.ownerDocument, "", {onClick: () => original.click()});
      state.buttons.set(original, button);
    }
    const classes = [...new Set(["header-control", "icon", "advanced-interface-popout-tab-action",
      ...[...original.classList].filter(name => !["ui-control", "plain"].includes(name))])].join(" ");
    if (button.className !== classes) button.className = classes;
    setButtonTooltip(button, original.getAttribute("aria-label") ?? original.dataset.tooltip ?? "");
    button.dataset.tooltipDirection = "DOWN";
    if (original.dataset.settingsMenu) button.dataset.settingsMenu = original.dataset.settingsMenu;
    for (const attribute of ["aria-pressed", "aria-expanded"]) {
      const value = original.getAttribute(attribute);
      if (value === null) button.removeAttribute(attribute);
      else if (button.getAttribute(attribute) !== value) button.setAttribute(attribute, value);
    }
    button.disabled = original.disabled;
    if (button.nextElementSibling !== anchor) header.insertBefore(button, anchor);
    anchor = button;
  }
  decorateIconButtons(header);
}

function syncPopoutWindowControls(app) {
  const header = app.element?.querySelector(":scope > .window-header");
  if (!header) return;
  header.querySelectorAll(".advanced-interface-window-control").forEach(button => button.remove());
  for (const control of popoutWindowControls.get(app) ?? []) {
    const visible = typeof control.visible === "function"
      ? control.visible.call(app) : control.visible ?? true;
    if (!visible) continue;
    const button = createButton(header.ownerDocument, `header-control icon advanced-interface-window-control ${control.icon}`, {
      label: game.i18n.localize(control.label)
    });
    button.dataset.action = control.action;
    header.insertBefore(button, header.querySelector('[data-action="toggleControls"], [data-action="close"]'));
  }
  decorateIconButtons(header);
}

Hooks.on("getHeaderControlsAbstractSidebarTab", (app, controls) => {
  if (!app.isPopout || !isManagedSidebarTab(app)) return;
  popoutWindowControls.set(app, controls.filter(control => control.action === "detach"));
  for (let index = controls.length - 1; index >= 0; index--) {
    if (["detach", "attach"].includes(controls[index].action)) controls.splice(index, 1);
  }
});

Hooks.on("renderAbstractSidebarTab", (app, element) => {
  if (!app.isPopout || !isManagedSidebarTab(app) || element.classList.contains("compendium-directory")) return;
  if (!popoutWindowLifecycles.has(app)) {
    popoutWindowLifecycles.add(app);
    for (const method of ["_onDetach", "_onAttach"]) {
      const original = app[method];
      app[method] = function(...args) {
        const result = original.apply(this, args);
        syncPopoutWindowControls(this);
        syncPopoutTabControls(this);
        if (method === "_onDetach") {
          this.element.style.removeProperty("max-height");
          syncDocumentColors(this.element.ownerDocument);
        }
        syncDetachedPopoutSize(this);
        return result;
      };
    }
  }
  element.classList.add(`${app.tabName}-sidebar`, "advanced-interface-matched-popout");
  element.dataset.tab = app.tabName;
  const width = panelWidth(app.tabName);
  element.style.setProperty("--advanced-interface-popout-width", `${width}px`);
  if (app.position.width !== width) app.setPosition({width});
  const header = element.querySelector(":scope > .window-header");
  if (!header) return;
  header.classList.add("ui-control");
  const tab = ui.sidebar.element.querySelector(`#sidebar-tabs [data-tab="${app.tabName}"]`);
  if (!tab) throw new Error(`Advanced Interface | Missing popout tab "${app.tabName}".`);
  const title = header.querySelector(".window-title");
  title.textContent = tab.dataset.advancedInterfaceTooltip || tab.getAttribute("aria-label");
  title.hidden = app.tabName === "advancedControls";
  const icon = header.querySelector(".window-icon");
  icon.className = `window-icon ${Array.from(tab.classList).filter(name => name.startsWith("fa-")).join(" ")}`;
  decorateLeadingIcons([icon], "advanced-interface-popout-leader");
  syncPopoutWindowControls(app);
  syncPopoutTabControls(app);
  decorateIconButtons(element);
  syncDetachedPopoutSize(app);
});

Hooks.on("renderSidebar", () => {
  for (const app of Object.values(ui.sidebar?.popouts ?? {})) {
    if (app.rendered && isManagedSidebarTab(app)) syncPopoutTabControls(app);
  }
});

Hooks.on("closeAbstractSidebarTab", app => {
  stopDetachedPopoutSizing(app);
  popoutTabControls.get(app)?.observer.disconnect();
  popoutTabControls.delete(app);
});
