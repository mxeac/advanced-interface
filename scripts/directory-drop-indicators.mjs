import {reportError} from "./helper.mjs";

const installedElements = new WeakSet();
const installedDocuments = new WeakSet();
const dragDocuments = new WeakSet();
const autoScrollDocuments = new WeakMap();
const SCROLL_EDGE = 32;
const SCROLL_SPEED = 400;
let dragData = null;
let line;
let highlightedFolder;

function directoryDropType(app) {
  const {DocumentDirectory, tabs} = foundry.applications.sidebar;
  if (app instanceof DocumentDirectory) return app.documentName;
  if (app instanceof tabs.CompendiumDirectory) return "Compendium";
  return null;
}

export function trackDirectoryDragData(doc) {
  if (dragDocuments.has(doc)) return;
  dragDocuments.add(doc);
  // Sheets and directories often stop dragstart from bubbling, so capture the payload as it is set.
  doc.addEventListener("dragstart", event => {
    dragData = null;
    const transfer = event.dataTransfer;
    if (!transfer) return;
    const setData = transfer.setData;
    transfer.setData = function(format, data) {
      if (format === "text/plain") {
        try {
          dragData = JSON.parse(data || "null");
        } catch {
          dragData = null;
        }
      }
      return setData.call(this, format, data);
    };
  }, {capture: true});
  doc.addEventListener("dragend", () => { dragData = null; }, {capture: true});
  doc.addEventListener("drop", () => queueMicrotask(() => { dragData = null; }), {capture: true});
}

function directoryAutoScroll(doc) {
  if (autoScrollDocuments.has(doc)) return autoScrollDocuments.get(doc);
  const view = doc.defaultView;
  let active;
  let direction = 0;
  let frame;
  let lastTime;
  const stop = () => {
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    frame = undefined;
    lastTime = undefined;
    direction = 0;
  };
  const tick = time => {
    frame = undefined;
    const root = active?.root;
    if (!root?.isConnected || !direction || !dragData || !root.clientHeight) return stop();
    const max = root.scrollHeight - root.clientHeight;
    if ((direction < 0 && root.scrollTop <= 0) || (direction > 0 && root.scrollTop >= max)) return stop();
    if (lastTime !== undefined) root.scrollTop += direction * SCROLL_SPEED * Math.min(time - lastTime, 50) / 1000;
    lastTime = time;
    frame = view.requestAnimationFrame(tick);
  };
  doc.addEventListener("dragover", event => {
    if (!active || !dragData) return stop();
    const other = event.target.closest?.(".sidebar-tab");
    if (other && other !== active.element) {
      active = undefined;
      return stop();
    }
    const root = active.root;
    if (!root.isConnected || !root.clientHeight || root.scrollHeight <= root.clientHeight) return stop();
    const rect = root.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right) return stop();
    const edge = Math.min(SCROLL_EDGE, rect.height / 2);
    if (event.clientY < rect.top + edge) direction = -Math.min(1, (rect.top + edge - event.clientY) / edge);
    else if (event.clientY > rect.bottom - edge) direction = Math.min(1, (event.clientY - rect.bottom + edge) / edge);
    else return stop();
    frame ??= view.requestAnimationFrame(tick);
  }, {capture: true});
  const end = () => {
    active = undefined;
    stop();
  };
  doc.addEventListener("dragend", end, {capture: true});
  doc.addEventListener("drop", end, {capture: true});
  doc.addEventListener("dragleave", event => {
    if (!event.relatedTarget && !doc.elementFromPoint(event.clientX, event.clientY)) end();
  }, {capture: true});
  view.addEventListener("blur", end);
  const activate = (app, element) => {
    const type = directoryDropType(app);
    const folder = dragData?.type === "Folder" && dragData.uuid
      ? foundry.utils.fromUuidSync(dragData.uuid, {strict: false}) : null;
    if (!dragData || (dragData.type !== type && folder?.type !== type) || !app._canDragDrop(".directory-list")) {
      end();
      return;
    }
    if (active?.element === element) return;
    stop();
    active = {element, root: element.querySelector(":scope > .window-content") ?? element};
  };
  autoScrollDocuments.set(doc, activate);
  return activate;
}

function clearIndicator() {
  line?.remove();
  line = null;
  highlightedFolder?.classList.remove("advanced-interface-directory-drop-inside");
  highlightedFolder = null;
}

function showFolder(folder) {
  const header = folder.querySelector(":scope > .folder-header");
  if (highlightedFolder === header && !line) return;
  clearIndicator();
  highlightedFolder = header;
  header?.classList.add("advanced-interface-directory-drop-inside");
}

function showLine(row, before, list) {
  const rect = row.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  let top = before ? rect.top : rect.bottom;
  if (!rect.width) return clearIndicator();
  top = Math.min(bounds.bottom, Math.max(bounds.top, top));
  highlightedFolder?.classList.remove("advanced-interface-directory-drop-inside");
  highlightedFolder = null;
  const doc = row.ownerDocument;
  if (!line || line.ownerDocument !== doc) {
    line?.remove();
    line = doc.createElement("div");
    line.className = "advanced-interface-directory-drop-line";
    line.setAttribute("aria-hidden", "true");
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    const defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs");
    const clip = doc.createElementNS("http://www.w3.org/2000/svg", "clipPath");
    clip.id = "advanced-interface-directory-drop-clip";
    clip.append(doc.createElementNS("http://www.w3.org/2000/svg", "path"));
    defs.append(clip);
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("clip-path", "url(#advanced-interface-directory-drop-clip)");
    svg.append(defs, path);
    line.append(svg);
    doc.body.append(line);
  }
  const style = doc.defaultView.getComputedStyle(row);
  line.style.setProperty("--advanced-interface-drop-color",
    style.getPropertyValue("--advanced-interface-hover-color").trim());
  line.style.setProperty("--advanced-interface-drop-outline-color",
    style.getPropertyValue("--advanced-interface-tab-color").trim());
  const width = bounds.width;
  const shape = `M -4 1 L 6.3923 7 H ${width - 6.3923} L ${width + 4} 1 V 17 `
    + `L ${width - 6.3923} 11 H 6.3923 L -4 17 Z`;
  for (const path of line.querySelectorAll("path")) path.setAttribute("d", shape);
  line.style.left = `${bounds.left}px`;
  line.style.top = `${top}px`;
  line.style.width = `${bounds.width}px`;
  line.style.transform = before ? "translateY(-100%)" : "";
}

function canNestFolder(source, parent, maxDepth) {
  if (!parent) return true;
  if (parent === source || parent.ancestors.includes(source)) return false;
  const maxFolderDepth = folder => Math.max(folder.depth, ...folder.children
    .filter(node => node.folder).map(node => maxFolderDepth(node.folder)));
  return parent.depth + maxFolderDepth(source) - source.depth + 1 <= maxDepth;
}

function alphabeticalInsertion(entries, source, sortCollection) {
  const compare = sortCollection.constructor._sortAlphabetical;
  if (typeof compare !== "function") return null;
  const next = entries.find(entry => {
    const result = compare(source, entry.document);
    return Number.isFinite(result) && result < 0;
  });
  return next ? {row: next.element, before: true} : entries.length ? {row: entries.at(-1).element, before: false} : null;
}

function alphabeticalPosition(row, source, collection, sortCollection, folders) {
  const selector = folders ? ".directory-item.folder[data-folder-id]"
    : ".directory-item[data-entry-id], .directory-item[data-pack]";
  const entries = [...row.parentElement.children].filter(element => element.matches(selector))
    .map(element => ({
      element,
      document: collection.get(folders ? element.dataset.folderId : element.dataset.entryId ?? element.dataset.pack)
    }))
    .filter(entry => entry.document && entry.document !== source && entry.element.getClientRects().length);
  return alphabeticalInsertion(entries, source, sortCollection);
}

function alphabeticalRootPosition(app, list, source, collection) {
  const roots = [...list.children].filter(child =>
    child.matches(".directory-item.folder[data-folder-id], .directory-item[data-entry-id], .directory-item[data-pack]")
    && child.getClientRects().length);
  if (!roots.length) return null;
  const entries = roots.map(element => {
    const folder = element.matches(".folder") ? collection.folders.get(element.dataset.folderId) : null;
    const document = folder ?? (app.tabName === "compendium"
      ? game.packs.get(element.dataset.pack)
      : collection.get(element.dataset.entryId));
    return {element, document};
  }).filter(entry => entry.document && entry.document !== source);
  if (!entries.length) return null;
  return alphabeticalInsertion(entries, source, collection);
}

function manualEntryPosition(app, collection, source, target, folderId) {
  const siblings = collection.filter(entry => {
    const same = app.tabName === "compendium" ? entry.collection === source.collection : entry._id === source.id;
    return !same && app._entryBelongsToFolder(entry, folderId);
  });
  const updates = foundry.utils.performIntegerSort(source, {target, siblings, sortKey: "sort"});
  const sourceSort = updates.find(update => update.target === source)?.update.sort;
  const targetSort = updates.find(update => update.target === target)?.update.sort ?? target.sort;
  if (!Number.isFinite(sourceSort) || !Number.isFinite(targetSort) || sourceSort === targetSort) return null;
  return sourceSort < targetSort;
}

function rootEntryPosition(app, list, source, collection) {
  const entries = collection.index ?? collection;
  const siblings = entries.filter(entry => {
    const same = app.tabName === "compendium" ? entry.collection === source.collection : entry._id === source.id;
    return !same && app._entryBelongsToFolder(entry, undefined);
  });
  if (!siblings.length) {
    const row = [...list.children].filter(child => child.matches(".directory-item.folder[data-folder-id]")
      && child.getClientRects().length).at(-1);
    return row ? {row, before: false} : null;
  }
  const rows = [...list.children].filter(child => child.matches(".directory-item[data-entry-id], .directory-item[data-pack]")
    && child.getClientRects().length);
  if (!rows.length) {
    const lastFolder = [...list.children].filter(child =>
      child.matches(".directory-item.folder[data-folder-id]") && child.getClientRects().length).at(-1);
    return lastFolder ? {row: lastFolder, before: false} : null;
  }

  const updates = foundry.utils.performIntegerSort(source, {target: null, siblings, sortKey: "sort"});
  const sorts = new Map(updates.map(({target, update}) => [target, update.sort]));
  const sourceSort = sorts.get(source);
  const sorted = siblings.map(entry => ({entry, sort: sorts.get(entry) ?? entry.sort}));
  if (!Number.isFinite(sourceSort) || sorted.some(sibling => !Number.isFinite(sibling.sort)
    || sibling.sort === sourceSort)) return null;
  sorted.sort((a, b) => a.sort - b.sort);
  const next = sorted.find(sibling => sibling.sort > sourceSort);
  const adjacent = next ?? sorted.at(-1);
  const id = app.tabName === "compendium" ? adjacent.entry.collection : adjacent.entry._id;
  const row = rows.find(element => (element.dataset.entryId ?? element.dataset.pack) === id);
  return row ? {row, before: !!next} : null;
}

function updateIndicator(app, element, event) {
  const data = dragData;
  const type = directoryDropType(app);
  const header = element.classList.contains("advanced-interface-bottom-row")
    && event.target.closest?.(".directory-header");
  const list = header ? element.querySelector(":scope > .directory-list") : event.target.closest?.(".directory-list");
  const row = event.target.closest?.(".directory-item");
  if (!data || !type || !list || !element.contains(list) || !app._canDragDrop(".directory-list")) {
    return clearIndicator();
  }
  const collection = type === "Compendium" ? game.packs : app.collection;
  const folders = collection.folders;
  const isFolder = data.type === "Folder";
  if (!isFolder && data.type !== type) return clearIndicator();
  const source = type === "Compendium" && !isFolder ? game.packs.get(data.collection)
    : data.uuid ? foundry.utils.fromUuidSync(data.uuid, {strict: false}) : null;
  if (!source || (isFolder && (source.type !== type || folders.get(source.id) !== source))) {
    return clearIndicator();
  }
  element.classList.add("advanced-interface-directory-dragging");
  if (!row) {
    if ((!isFolder && !app._entryAlreadyExists(source))
      || (source.canUserModify && !source.canUserModify(game.user, "update"))) return clearIndicator();
    const bounds = list.getBoundingClientRect();
    if (!header && (event.clientY < bounds.top || event.clientY > bounds.bottom)) return clearIndicator();
    if (collection.sortingMode === "a") {
      const position = alphabeticalRootPosition(app, list, source, collection);
      return position ? showLine(position.row, position.before, list) : clearIndicator();
    }
    const padding = parseFloat(list.ownerDocument.defaultView.getComputedStyle(list).paddingBottom);
    if (!header && (event.clientY < bounds.bottom - padding || event.clientY > bounds.bottom)) return clearIndicator();
    const lastRoot = [...list.children].filter(child =>
      child.matches(".directory-item.folder[data-folder-id], .directory-item[data-entry-id], .directory-item[data-pack]")
      && child.getClientRects().length
      && (isFolder
        ? child.dataset.folderId !== source.id
        : (child.dataset.entryId ?? child.dataset.pack) !== (source.id ?? source._id))).at(-1);
    if (lastRoot) return showLine(lastRoot, false, list);
    if (!isFolder) {
      const position = rootEntryPosition(app, list, source, collection);
      return position ? showLine(position.row, position.before, list) : clearIndicator();
    }
    return clearIndicator();
  }
  const folderRow = row.closest(".directory-item.folder");
  const folder = folderRow ? folders.get(folderRow.dataset.folderId) : null;
  const isFolderRow = row.classList.contains("folder");
  const isFolderHeader = isFolderRow && !row.querySelector(":scope > .subdirectory")?.contains(event.target);
  if (!isFolder && !app._entryAlreadyExists(source)) {
    const sourceType = source.documentName ?? game.packs.get(source.pack)?.documentName;
    const id = source.id ?? source._id;
    if (sourceType === type && id && !collection.has(id) && !collection.index?.has(id) && isFolderHeader && folder) {
      return showFolder(row);
    }
    return clearIndicator();
  }
  if (source.canUserModify && !source.canUserModify(game.user, "update")) return clearIndicator();
  if (isFolder && folder === source) return clearIndicator();
  const maxDepth = type === "Compendium" ? CONST.FOLDER_MAX_DEPTH : collection.maxFolderDepth;

  if (isFolderRow && !isFolder) return isFolderHeader ? showFolder(row) : clearIndicator();
  if (isFolder && (!isFolderRow || row.classList.contains("expanded"))) {
    if (!folder || !canNestFolder(source, folder, maxDepth)) return clearIndicator();
    return showFolder(folderRow);
  }
  const target = isFolder ? folder : collection.get(row.dataset.entryId ?? row.dataset.pack);
  if (!target || target === source) return clearIndicator();
  const parent = isFolder ? target.folder : target.folder?.id ? target.folder : folders.get(target.folder);
  if (isFolder && !canNestFolder(source, parent, maxDepth)) return clearIndicator();
  const sorting = parent ? parent.sorting : collection.sortingMode;
  let position;
  if (sorting === "a") {
    position = alphabeticalPosition(row, source, isFolder ? folders : collection, collection, isFolder);
  } else {
    const before = isFolder ? true : manualEntryPosition(app, collection, source, target, parent?.id);
    if (before !== null) position = {row, before};
  }
  if (!position) return clearIndicator();
  showLine(position.row, position.before, list);
}

export function installDirectoryDropIndicators(app, element) {
  if (!directoryDropType(app) || installedElements.has(element)) return;
  installedElements.add(element);
  element.classList.add("advanced-interface-directory-drop-zone");
  const doc = element.ownerDocument;
  trackDirectoryDragData(doc);
  const activateAutoScroll = directoryAutoScroll(doc);
  if (!installedDocuments.has(doc)) {
    installedDocuments.add(doc);
    const endDrag = () => {
      clearIndicator();
      for (const zone of doc.querySelectorAll(".advanced-interface-directory-dragging")) {
        zone.classList.remove("advanced-interface-directory-dragging");
      }
    };
    doc.addEventListener("dragend", endDrag, {capture: true});
    doc.addEventListener("drop", endDrag, {capture: true});
  }
  for (const type of ["dragenter", "dragover"]) {
    element.addEventListener(type, event => {
      activateAutoScroll(app, element);
      const data = dragData;
      const header = element.classList.contains("advanced-interface-bottom-row")
        && event.target.closest?.(".directory-header");
      if (header && data && (data.type === directoryDropType(app) || data.type === "Folder")
        && app._canDragDrop(".directory-list")) {
        event.preventDefault();
        if (type === "dragover") app._onDragOver(event);
      }
      updateIndicator(app, element, event);
    }, {capture: true});
  }
  element.addEventListener("drop", event => {
    if (!element.classList.contains("advanced-interface-bottom-row")
      || !event.target.closest?.(".directory-header") || !app._canDragDrop(".directory-list")) return;
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data.type !== directoryDropType(app) && data.type !== "Folder") return;
    event.preventDefault();
    event.stopPropagation();
    try {
      Promise.resolve(app._onDrop(event)).catch(reportError("Directory header drop"));
    } catch (error) {
      reportError("Directory header drop")(error);
    }
  }, {capture: true});
  element.addEventListener("dragleave", event => {
    const target = event.relatedTarget instanceof doc.defaultView.Node
      ? event.relatedTarget : doc.elementFromPoint(event.clientX, event.clientY);
    if (!target || !element.contains(target)) clearIndicator();
  });
  element.addEventListener("scroll", clearIndicator, {capture: true});
}
