import {MODULE_ID, cloneWithButtonActions, createButton, createIcon, hasRelevantChanges, reportError, setButtonTooltip,
  setVisibilityIcon, localize, sidebarDocuments, syncDisclosure, syncSortButton, getPanelSetting, setPanelSettings,
  listSortState, sortManualList, mergeManualOrder} from "./helper.mjs";
import {clearIndicator, showLine} from "./directory-drop-indicators.mjs";

const FLAG_KEY = "tokenNavigation";
const navigationEnabled = token => token.getFlag(MODULE_ID, FLAG_KEY) === true;
const navigationExpanded = {actors: true, items: true};
const pendingDirectories = new WeakMap();
let navigationSelection = 0;
let navigationSaving = false;
const navigationApps = tab => tab === "items" ? [ui.items, ui.items?.popout] : [ui.actors, ui.actors?.popout];
const allNavigationApps = () => [...navigationApps("actors"), ...navigationApps("items")];
// Object tokens are backed by items, so they belong to the Items panel.
const isItemToken = token => token.actor?.flags?.["advanced-items"]?.object === true;

function navigationTokens(tab) {
  return (canvas.ready ? canvas.scene.tokens.contents : []).filter(token =>
    navigationEnabled(token) && (token.visible || token.object?.visible) && token.actor
    && isItemToken(token) === (tab === "items")
    && token.actor.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED));
}

function navigationSortState(sceneId, tab, orders = getPanelSetting("navigationOrder", {})) {
  return listSortState(orders[sceneId]?.[tab]);
}

function sortedNavigationTokens(app, state) {
  const tokens = navigationTokens(app.tabName);
  if (state.mode === "a") return tokens.sort((a, b) => app.collection.constructor._sortAlphabetical(a, b));
  return sortManualList(tokens, state.ids, token => token.id);
}

async function updateNavigationOrder(tab, sceneId, update) {
  if (navigationSaving || canvas.scene?.id !== sceneId) return;
  navigationSaving = true;
  try {
    const orders = getPanelSetting("navigationOrder", {});
    const scene = orders[sceneId] ??= {};
    const state = navigationSortState(sceneId, tab, orders);
    update(state);
    scene[tab] = state;
    await setPanelSettings({navigationOrder: orders});
  } finally {
    navigationSaving = false;
    for (const app of navigationApps(tab)) {
      if (app?.rendered) onRenderNavigationDirectory(app, app.element);
    }
  }
}

export function refreshActorNavigationVisibility() {
  if ( canvas.loading && !canvas.ready ) return;
  for ( const app of allNavigationApps() ) {
    if ( !app?.rendered ) continue;
    const ids = new Set(navigationTokens(app.tabName).map(token => token.id));
    const list = app.element.querySelector(".advanced-interface-actor-navigation-list");
    const entries = [...(list?.children ?? [])];
    if ( !list || entries.length !== ids.size
      || entries.some(entry => !ids.has(entry.dataset.tokenId)) ) {
      onRenderNavigationDirectory(app, app.element);
    }
  }
}

export function refreshActorDirectories(changedActor) {
  if ( changedActor?.documentName === "Actor"
    && !canvas.scene?.tokens.some(token => navigationEnabled(token) && token.actorId === changedActor.id)
    && !allNavigationApps().some(app => app?.element?.querySelector(
      `.advanced-interface-actor-navigation-entry[data-entry-id="${changedActor.id}"]`)) ) return;
  for ( const app of allNavigationApps() ) {
    if ( app?.rendered ) onRenderNavigationDirectory(app, app.element);
  }
}

export async function selectNavigationToken(document) {
  const selection = ++navigationSelection;
  const scene = canvas.ready && document.parent === canvas.scene ? canvas.scene : null;
  const level = scene?.levels.get(document.level);
  if ( !scene || !document.isOwner || !level || !scene.availableLevels.has(level) ) {
    ui.notifications.warn(localize("ADVANCED_INTERFACE.ActorNavigationUnavailable", { name: document.name }));
    return;
  }
  const changingFloor = level.id !== canvas.level?.id;
  if ( changingFloor ) {
    await scene.view({level: level.id, controlledTokens: [document.id], panToken: null});
    if ( selection !== navigationSelection ) return;
    if ( canvas.scene !== scene || canvas.level?.id !== level.id ) {
      ui.notifications.warn(localize("ADVANCED_INTERFACE.ActorNavigationUnavailable", { name: document.name }));
      return;
    }
  }
  if ( changingFloor || !canvas.root.visible ) {
    const token = canvas.tokens.get(document.id);
    const controlled = new Set(canvas.tokens.controlled.map(other => other.id));
    const stillCurrent = () => selection === navigationSelection && canvas.ready && canvas.scene === scene
      && canvas.level?.id === level.id && canvas.tokens.get(document.id) === token;
    // Foundry can resolve scene.view before its canvas transition has finished.
    while ( stillCurrent() && !canvas.root.visible ) await new Promise(requestAnimationFrame);
    if ( !stillCurrent() ) return;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await new Promise(resolve => setTimeout(resolve, 400));
    if ( !stillCurrent() || canvas.tokens.controlled.length !== controlled.size
      || canvas.tokens.controlled.some(other => !controlled.has(other.id)) ) return;
  }
  const token = canvas.ready && canvas.scene === scene ? canvas.tokens.get(document.id) : null;
  if ( !token?.isOwner || !token.isInteractable || !token.control({ releaseOthers: true }) ) {
    ui.notifications.warn(localize("ADVANCED_INTERFACE.ActorNavigationUnavailable", { name: document.name }));
    return;
  }
  canvas.animatePan(token.center);
}

function createNavigationEntry(card, token, doc, tab) {
  const actor = token.actor;
  const entry = card ? cloneWithButtonActions(card) : doc.createElement("li");
  if ( !card ) {
    entry.className = `directory-item entry document ${tab === "items" ? "item" : "actor"} flexrow`;
    const image = doc.createElement("img");
    image.className = "thumbnail";
    image.src = actor.img;
    image.alt = token.name;
    const name = doc.createElement("span");
    name.className = "entry-name";
    entry.append(image, name);
  }
  entry.dataset.entryId = actor.id;
  entry.dataset.tokenId = token.id;
  entry.classList.add("advanced-interface-actor-navigation-entry");
  entry.classList.remove("active", "context", "advanced-interface-card-menu-open");
  entry.style.removeProperty("display");
  entry.removeAttribute("draggable");
  entry.querySelectorAll(".advanced-interface-card-menu-button, "
    + ".advanced-interface-actor-navigation-toggle, .advanced-interface-card-header-background")
    .forEach(button => button.remove());
  if ( tab === "actors" ) entry.append(createTokenVisibilityToggle(entry.ownerDocument, token));
  if ( token.isOwner ) entry.append(createNavigationToggle(entry.ownerDocument, token));
  entry.querySelectorAll(".advanced-interface-card-menu-hidden").forEach(child =>
    child.classList.remove("advanced-interface-card-menu-hidden"));
  const name = entry.querySelector(".entry-name");
  if ( name ) name.textContent = token.name;
  name?.removeAttribute("data-action");
  name?.setAttribute("role", "button");
  name?.setAttribute("tabindex", "0");
  const activate = event => {
    if ( event.target.closest("button, a:not(.entry-name), input, select, textarea, .advanced-interface-card-actions") ) return;
    event.preventDefault();
    event.stopPropagation();
    selectNavigationToken(token).catch(reportError("Quick Navigation"));
  };
  entry.addEventListener("click", activate);
  entry.addEventListener("keydown", event => {
    if ( event.key === "Enter" || event.key === " " ) activate(event);
  });
  return entry;
}

function updateNavigationToggle(button, token) {
  const active = navigationEnabled(token);
  button.setAttribute("aria-pressed", String(active));
  button.classList.toggle("active", active);
  setButtonTooltip(button, localize("ADVANCED_INTERFACE.Navigation"));
}

export function createNavigationToggle(doc, token) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "ui-control plain icon fa-solid fa-compass advanced-interface-actor-navigation-toggle";
  button.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();
    if ( button.disabled ) return;
    button.disabled = true;
    try {
      if ( !token.isOwner ) throw new Error(localize("ADVANCED_INTERFACE.ActorNavigationUnavailable", { name: token.name }));
      await token.update({ [`flags.${MODULE_ID}.${FLAG_KEY}`]: !navigationEnabled(token) });
    } catch ( error ) {
      console.error(`${MODULE_ID} | Could not update token navigation for "${token.name}".`, error);
      ui.notifications.error(localize("ADVANCED_INTERFACE.ActorNavigationUpdateFailed", {
        name: token.name,
        error: error?.message ?? String(error)
      }));
    } finally {
      button.disabled = false;
      updateNavigationToggle(button, token);
      refreshActorDirectories();
    }
  });
  button.addEventListener("dblclick", event => event.stopPropagation());
  updateNavigationToggle(button, token);
  return button;
}

function createTokenVisibilityToggle(doc, token) {
  const sync = () => {
    const hidden = !!token.hidden;
    setVisibilityIcon(button, hidden);
    button.setAttribute("aria-pressed", String(hidden));
    setButtonTooltip(button, game.i18n.localize(hidden
      ? "SIDEBAR.PLACEABLES.ACTIONS.Show" : "SIDEBAR.PLACEABLES.ACTIONS.Hide"));
    button.disabled = !token.canUserModify(game.user, "update", {hidden: !hidden});
  };
  const button = createButton(doc, "ui-control icon fa-solid advanced-interface-actor-visibility-toggle", {
    context: "Token visibility",
    onClick: async () => {
      if ( button.disabled ) return;
      button.disabled = true;
      try {
        await token.update({hidden: !token.hidden});
      } finally {
        sync();
      }
    }
  });
  button.addEventListener("dblclick", event => event.stopPropagation());
  sync();
  return button;
}

function createNavigationGroup(app, directory, element) {
  const doc = element.ownerDocument;
  const tab = app.tabName;
  const sceneId = canvas.scene?.id;
  const sortState = navigationSortState(sceneId, tab);
  const group = doc.createElement("section");
  group.className = "advanced-interface-actor-navigation";

  const header = doc.createElement("header");
  header.className = "advanced-interface-actor-navigation-heading";
  const label = doc.createElement("span");
  label.textContent = localize("ADVANCED_INTERFACE.Navigation");

  const list = doc.createElement("ol");
  list.className = "plain advanced-interface-actor-navigation-list";
  list.id = `${app.id}-navigation-entries`;

  const shutter = doc.createElement("button");
  shutter.type = "button";
  shutter.className = "ui-control icon fa-solid fa-chevron-up advanced-interface-player-shutter advanced-interface-actor-navigation-shutter";
  setButtonTooltip(shutter, label.textContent);
  shutter.setAttribute("aria-controls", list.id);
  const sort = doc.createElement("button");
  sort.type = "button";
  sort.className = "ui-control inline-control toggle-sort icon fa-solid advanced-interface-actor-navigation-sort";
  syncSortButton(sort, sortState.mode === "a");
  sort.disabled = !sceneId;
  sort.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    if (navigationSaving) return;
    sort.disabled = true;
    updateNavigationOrder(tab, sceneId, state => { state.mode = state.mode === "a" ? "m" : "a"; })
      .catch(reportError("Saving Quick Navigation sorting"))
      .finally(() => { sort.disabled = !sceneId; });
  });
  header.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    navigationExpanded[tab] = !navigationExpanded[tab];
    for ( const app of navigationApps(tab) ) {
      if ( !app?.rendered || app.element.ownerDocument !== element.ownerDocument ) continue;
      for ( const panel of app.element.querySelectorAll(".advanced-interface-actor-navigation") ) {
        const panelList = panel.querySelector(".advanced-interface-actor-navigation-list");
        const panelShutter = panel.querySelector(".advanced-interface-actor-navigation-shutter");
        if ( panelShutter && panelList ) syncDisclosure(panelShutter, panelList, navigationExpanded[tab]);
      }
    }
  });
  header.append(label, sort, shutter);

  for ( const token of sortedNavigationTokens(app, sortState) ) {
    const card = directory.querySelector(`.directory-item.entry[data-entry-id="${token.actor.id}"]`);
    const entry = createNavigationEntry(card, token, doc, tab);
    if (sortState.mode === "m") {
      entry.draggable = true;
      entry.classList.add("advanced-interface-actor-navigation-sortable");
    }
    list.append(entry);
  }

  let dragged;
  list.addEventListener("dragstart", event => {
    const entry = event.target.closest(".advanced-interface-actor-navigation-entry");
    if (sortState.mode !== "m" || navigationSaving || !entry || entry.parentElement !== list
      || event.target.closest("button, .advanced-interface-card-actions")) return event.preventDefault();
    dragged = entry;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", JSON.stringify({type: "AdvancedInterfaceNavigation"}));
    event.stopPropagation();
  });
  list.addEventListener("dragover", event => {
    if (!dragged) return;
    const target = event.target.closest(".advanced-interface-actor-navigation-entry");
    if (!target || target.parentElement !== list || target === dragged) return clearIndicator();
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const bounds = target.getBoundingClientRect();
    showLine(target, event.clientY < bounds.top + bounds.height / 2, list);
  });
  list.addEventListener("drop", event => {
    if (!dragged) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.target.closest(".advanced-interface-actor-navigation-entry");
    if (target && target.parentElement === list && target !== dragged) {
      const bounds = target.getBoundingClientRect();
      target.parentElement.insertBefore(dragged, event.clientY < bounds.top + bounds.height / 2 ? target : target.nextSibling);
      const ids = [...list.children].map(entry => entry.dataset.tokenId);
      updateNavigationOrder(tab, sceneId, state => {
        state.ids = mergeManualOrder(state.ids, ids);
      })
        .catch(reportError("Saving Quick Navigation order"));
    }
    dragged = undefined;
    clearIndicator();
  });
  list.addEventListener("dragend", () => {
    dragged = undefined;
    clearIndicator();
  });

  group.append(header, list);
  const container = directory.parentElement;
  const directoryHeader = container.querySelector(":scope > .directory-header");
  if ( directoryHeader ) directoryHeader.before(group);
  else directory.before(group);
  syncDisclosure(shutter, list, navigationExpanded[tab]);
}

export function onRenderNavigationDirectory(app, element) {
  if ( canvas.loading && !canvas.ready ) return;
  if ( !element.querySelector(".directory-list") ) return;

  if ( pendingDirectories.has(element) ) return;
  const view = element.ownerDocument.defaultView;
  const frame = view.requestAnimationFrame(() => {
    pendingDirectories.delete(element);
    if ( !app.rendered || app.element !== element || (canvas.loading && !canvas.ready) ) return;
    const directory = element.querySelector(".directory-list");
    if ( !directory?.parentElement ) return;
    directory.parentElement.querySelector(":scope > .advanced-interface-actor-navigation")?.remove();
    createNavigationGroup(app, directory, element);
  });
  pendingDirectories.set(element, {view, frame});
}

export function onRenderTokenNavigationHUD(app, element) {
  const token = app.object?.document;
  if ( !token?.isOwner || !token.actor ) return;
  element.querySelector(".advanced-interface-actor-navigation-toggle")?.remove();
  const button = createNavigationToggle(element.ownerDocument, token);
  button.className = "control-icon advanced-interface-actor-navigation-toggle";
  updateNavigationToggle(button, token);
  button.append(createIcon(element.ownerDocument, "fa-solid fa-compass"));
  element.querySelector(".col.right")?.append(button);
}

export function onTokenNavigationChange(changedToken, changes) {
  if ( changedToken?.parent !== canvas.scene ) return;
  if ( changes && !hasRelevantChanges(changes, [
    "name", "hidden", "actorId", "actorLink", "delta", "level", "elevation", "x", "y", `flags.${MODULE_ID}.${FLAG_KEY}`
  ]) ) return;
  if ( navigationEnabled(changedToken) || allNavigationApps().some(app => app?.element?.querySelector(
    `.advanced-interface-actor-navigation-entry[data-token-id="${changedToken.id}"]`)) ) refreshActorDirectories();
  for ( const doc of sidebarDocuments() ) {
    for ( const button of doc.querySelectorAll(".placeable-entry.token .advanced-interface-actor-navigation-toggle") ) {
      if ( button.closest(".placeable-entry")?.dataset.entryId === changedToken.id ) {
        updateNavigationToggle(button, changedToken);
      }
    }
  }
  const hud = canvas.tokens?.hud;
  const token = hud?.object?.document;
  const button = hud?.element?.querySelector(".advanced-interface-actor-navigation-toggle");
  if ( token === changedToken && button ) updateNavigationToggle(button, token);
}

export function clearTokenNavigation(view, {nextScene, nextLevel} = {}) {
  for ( const app of allNavigationApps() ) {
    const element = app?.element;
    const pending = element && pendingDirectories.get(element);
    if ( pending ) {
      pending.view.cancelAnimationFrame(pending.frame);
      pendingDirectories.delete(element);
    }
    if ( nextScene && nextScene === view.scene && nextLevel ) continue;
    app?.element?.querySelector(".advanced-interface-actor-navigation-list")?.replaceChildren();
  }
}
