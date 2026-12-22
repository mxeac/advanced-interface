import {MODULE_ID, createButton, localize, reportError, setButtonTooltip} from "./helper.mjs";
import {CARD_DIRECTION_FLAG, cardPlacementRotation, cardRotationDelta, getCardDeck, requestCardOperation} from "./card-operations.mjs";

const report = reportError("Cards");
const CARD_OPTION_FLAGS = {types: "cardTypes", suits: "cardSuits"};
const initializedCardSheets = new WeakSet();
const initializedStackSheets = new WeakSet();
const cardSheetStates = new WeakMap();
const deckListStates = new WeakMap();
const CARD_FLAGS = {
  identified: "identified",
  cardType: "cardType",
  symbolicName: "symbolicName",
  unidentifiedName: "unidentifiedName",
  unidentifiedDescription: "unidentifiedDescription",
  chatDescription: "chatDescription",
  reverseText: "reverseText"
};

export function isCardIdentified(card) {
  return card.getFlag(MODULE_ID, CARD_FLAGS.identified) !== false;
}

export function unidentifiedCardName(card) {
  return card.getFlag(MODULE_ID, CARD_FLAGS.unidentifiedName)
    || game.i18n.format("DND5E.Unidentified.DefaultName", {name: game.i18n.localize("DOCUMENT.Card")});
}

export function cardDisplayName(card) {
  return game.system.id === "dnd5e" && !game.user.isGM && !isCardIdentified(card)
    ? unidentifiedCardName(card) : card.name;
}

export function cardDirectionDescription(card, placement) {
  const rotation = cardPlacementRotation(card, placement);
  if (rotation !== 0 && rotation !== 180) return "";
  if (!isCardIdentified(card)) return card.getFlag(MODULE_ID, CARD_FLAGS.unidentifiedDescription) ?? "";
  if (card.face === null) return card.back.text ?? "";
  return rotation === 180 ? card.getFlag(MODULE_ID, CARD_FLAGS.reverseText) ?? "" : card.faces[0]?.text ?? "";
}

export function enrichCardDescription(card, value) {
  return foundry.applications.ux.TextEditor.implementation.enrichHTML(value, {
    relativeTo: card, secrets: false
  });
}

export function hasCardDescription(value) {
  const container = document.createElement("div");
  container.innerHTML = value;
  return !!container.textContent.trim() || !!container.querySelector("img, video, audio, iframe");
}

function parseCardOptions(value) {
  const options = Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/);
  return [...new Set(options.map(option => String(option).trim()).filter(Boolean))];
}

function addDeckOptionField(app, details, key, labelKey, placeholderKey) {
  const flag = CARD_OPTION_FLAGS[key];
  if (!flag || details.querySelector(`[data-advanced-interface-option="${flag}"]`)) return;
  const ownerDocument = details.ownerDocument;
  const field = ownerDocument.createElement("div");
  field.className = "form-group";
  field.dataset.advancedInterfaceOption = flag;
  const label = ownerDocument.createElement("label");
  const input = foundry.applications.elements.HTMLStringTagsElement.create({
    id: `${app.id}-${flag}`,
    name: `flags.${MODULE_ID}.${flag}`,
    value: parseCardOptions(app.document.getFlag(MODULE_ID, flag)),
    placeholder: localize(placeholderKey),
    disabled: !app.isEditable
  });
  label.htmlFor = input.id;
  label.textContent = localize(labelKey);
  const fields = ownerDocument.createElement("div");
  fields.className = "form-fields";
  fields.append(input);
  field.append(label, fields);
  const description = details.querySelector('prose-mirror[name="description"]')?.closest(".form-group");
  const existingOptions = details.querySelectorAll("[data-advanced-interface-option]");
  const lastOption = existingOptions.item(existingOptions.length - 1);
  if (lastOption) lastOption.insertAdjacentElement("afterend", field);
  else if (description) details.insertBefore(field, description);
  else details.append(field);
}

function replaceSelectOptions(input, values, current) {
  const options = [...new Set([...values, current].filter(value => value !== undefined && value !== null))];
  const select = input.ownerDocument.createElement("select");
  for (const attribute of input.attributes) {
    if (!["type", "value", "placeholder", "autocomplete"].includes(attribute.name)) {
      select.setAttribute(attribute.name, attribute.value);
    }
  }
  if (!options.includes("")) select.append(new Option("", ""));
  for (const value of options) select.append(new Option(value, value));
  input.replaceWith(select);
  select.value = current ?? "";
}

function configureCardOptions(app, html) {
  const card = app.document;
  const deck = getCardDeck(card);
  const types = parseCardOptions(deck?.getFlag(MODULE_ID, CARD_OPTION_FLAGS.types));
  const suits = parseCardOptions(deck?.getFlag(MODULE_ID, CARD_OPTION_FLAGS.suits));
  const typeName = `flags.${MODULE_ID}.${CARD_FLAGS.cardType}`;
  const typeInput = html.querySelector(`[name="${typeName}"], [name="type"]`);
  if (typeInput) {
    typeInput.name = typeName;
    replaceSelectOptions(typeInput, types, card.getFlag(MODULE_ID, CARD_FLAGS.cardType));
  }
  if (suits.length) {
    const suitInput = html.querySelector('[name="suit"]');
    if (suitInput) replaceSelectOptions(suitInput, suits, card.suit);
  }
}

function cardSheetState(app) {
  let state = cardSheetStates.get(app);
  if (!state) {
    state = {editing: false, updates: Promise.resolve()};
    cardSheetStates.set(app, state);
  }
  return state;
}

function updateCardField(app, name, value) {
  const state = cardSheetState(app);
  const update = state.updates.then(async () => {
    if (name.startsWith("faces.0.")) {
      const faces = foundry.utils.deepClone(app.document.toObject().faces);
      const needsFace = !faces.length;
      faces[0] ??= {};
      foundry.utils.setProperty(faces[0], name.slice("faces.0.".length), value);
      await app.document.update(needsFace ? {faces, face: 0} : {faces});
    } else if (app.document.documentName === "Card" && name === "rotation" && [0, 180].includes(value)) {
      await app.document.update({rotation: value, [`flags.${MODULE_ID}.${CARD_DIRECTION_FLAG}`]: true});
    } else await app.document.update({[name]: value});
  });
  state.updates = update.then(() => true, error => {
    report(error);
    return false;
  });
  return state.updates;
}

function addCardTextField(app, container, name, label, value) {
  if (container.querySelector(`[name="${name}"]`)) return;
  const group = container.ownerDocument.createElement("div");
  group.className = "form-group";
  const heading = container.ownerDocument.createElement("label");
  heading.textContent = label;
  const fields = container.ownerDocument.createElement("div");
  fields.className = "form-fields";
  const input = container.ownerDocument.createElement("textarea");
  input.name = name;
  input.value = value ?? "";
  input.dataset.advancedInterfaceRichText = "";
  input.disabled = !app.isEditable;
  fields.append(input);
  group.append(heading, fields);
  container.append(group);
}

function prepareCardFront(app, html) {
  const tab = html.querySelector('.tab[data-group="sheet"][data-tab="faces"]');
  const nav = html.querySelector('.sheet-tabs [data-group="sheet"][data-tab="faces"]');
  if (!tab || !nav) return;
  const label = nav.querySelector("span");
  if (label) label.textContent = localize("PlayingCards.Front");
  tab.querySelector(':scope > .form-group')?.remove();
  const list = tab.querySelector(".faces-list");
  const front = list?.querySelector('fieldset[data-index="0"]');
  if (!list) return;
  if (front) {
    for (const other of list.querySelectorAll("fieldset[data-face]")) {
      if (other !== front) other.remove();
    }
    front.querySelector('[data-action="deleteFace"]')?.remove();
    front.querySelector('[name="faces.0.img"]')?.closest(".form-group")?.remove();
    front.querySelector('[name="faces.0.name"]')?.closest(".form-group")?.remove();
    const heading = front.querySelector('[name="faces.0.text"]')?.closest(".form-group")?.querySelector(":scope > label");
    if (heading) heading.textContent = localize("PlayingCards.ForwardDescription");
    front.replaceWith(...front.childNodes);
  } else {
    addCardTextField(app, list, "faces.0.text", localize("PlayingCards.ForwardDescription"), "");
  }
  if (!game.user.isGM && !isCardIdentified(app.document)) {
    list.querySelector('[name="faces.0.text"]')?.closest(".form-group")?.remove();
  } else {
    addCardTextField(app, list, `flags.${MODULE_ID}.${CARD_FLAGS.reverseText}`,
      localize("PlayingCards.ReverseDescription"), app.document.getFlag(MODULE_ID, CARD_FLAGS.reverseText));
  }
}

function prepareCardDescriptions(app, html) {
  const tab = html.querySelector("[data-advanced-interface-description-tab]");
  if (!tab) return;
  html.querySelector('[name="back.img"]')?.closest(".form-group")?.remove();
  html.querySelector('[name="back.name"]')?.closest(".form-group")?.remove();
  const card = app.document;
  const unidentified = !game.user.isGM && !isCardIdentified(card);
  if (unidentified) {
    html.querySelector('prose-mirror[name="description"]')?.closest(".form-group")?.remove();
    html.querySelector('[name="back.text"]')?.closest(".form-group")?.remove();
    addCardTextField(app, tab, `flags.${MODULE_ID}.${CARD_FLAGS.unidentifiedDescription}`,
      game.i18n.localize("DND5E.Description"), card.getFlag(MODULE_ID, CARD_FLAGS.unidentifiedDescription));
    return;
  }
  const backLabel = html.querySelector('[name="back.text"]')?.closest(".form-group")?.querySelector(":scope > label");
  if (backLabel) backLabel.textContent = localize("PlayingCards.BackDescription");
  if (game.user.isGM) {
    addCardTextField(app, tab, `flags.${MODULE_ID}.${CARD_FLAGS.unidentifiedDescription}`,
      game.i18n.localize("DND5E.DescriptionUnidentified"), card.getFlag(MODULE_ID, CARD_FLAGS.unidentifiedDescription));
  }
  addCardTextField(app, tab, `flags.${MODULE_ID}.${CARD_FLAGS.chatDescription}`,
    game.i18n.localize("DND5E.DescriptionChat"), card.getFlag(MODULE_ID, CARD_FLAGS.chatDescription));
}

function resizeCardWindow(app) {
  if (game.system.id === "dnd5e") {
    if (!initializedCardSheets.has(app)) {
      const itemSheet = CONFIG.Item.sheetClasses?.base?.["dnd5e.ItemSheet5e"]?.cls;
      const width = itemSheet?.DEFAULT_OPTIONS?.position?.width ?? app.constructor.DEFAULT_OPTIONS?.position?.width;
      app.options.position.height = "auto";
      app.setPosition({width, height: "auto"});
    }
    return;
  }
  const card = app.document;
  const stack = getCardDeck(card) ?? card.parent;
  const sheet = stack?.sheet;
  if (!sheet) return;
  const position = sheet.position ?? {};
  const defaults = sheet.constructor.DEFAULT_OPTIONS?.position ?? {};
  const bounds = sheet.element?.getBoundingClientRect();
  const dimensions = {};
  const width = bounds?.width || position.width || defaults.width;
  const height = bounds?.height || position.height || defaults.height;
  if (Number.isFinite(width)) dimensions.width = width;
  if (Number.isFinite(height)) {
    dimensions.height = height;
    app.options.position.height = height;
  } else if (height === "auto") dimensions.height = height;
  if (Object.keys(dimensions).length) app.setPosition(dimensions);
}

function prepareTabsDivider(navigation) {
  if (game.system.id !== "dnd5e" || !navigation || navigation.nextElementSibling?.classList.contains("ampersand")) return;
  const divider = navigation.ownerDocument.createElement("hr");
  divider.className = "ampersand";
  navigation.after(divider);
}

function prepareDescriptionTab(html) {
  const details = html.querySelector('.tab[data-group="sheet"][data-tab="details"]');
  const navigation = html.querySelector('.sheet-tabs [data-group="sheet"][data-tab="details"]')?.parentElement;
  if (!details || !navigation) return null;
  const source = details.querySelector(':scope > .form-group prose-mirror[name="description"]');
  let description = html.querySelector('[data-advanced-interface-description-tab]');
  if (source && description) {
    description.remove();
    description = null;
  }
  if (!description) {
    description = details.ownerDocument.createElement("section");
    description.className = "tab advanced-interface-card-description-tab";
    description.dataset.group = "sheet";
    description.dataset.tab = "description";
    description.dataset.advancedInterfaceDescriptionTab = "";
    details.before(description);
  }
  if (!navigation.querySelector('[data-tab="description"]')) {
    const tab = details.ownerDocument.createElement("a");
    tab.dataset.action = "tab";
    tab.dataset.group = "sheet";
    tab.dataset.tab = "description";
    const label = details.ownerDocument.createElement("span");
    label.textContent = game.i18n.localize("DOCUMENT.FIELDS.description.label");
    tab.append(label);
    navigation.prepend(tab);
  }
  prepareTabsDivider(navigation);
  return {details, navigation, description};
}

function prepareCardLayout(app, html, options) {
  const layout = prepareDescriptionTab(html);
  if (!layout) return;
  const {details} = layout;
  if (!initializedCardSheets.has(app)) {
    initializedCardSheets.add(app);
    if (!options?.tab && app.tabGroups.sheet === "details") app.tabGroups.sheet = "description";
  }
  syncDescriptionTab(app, layout);
  if (!details.querySelector(":scope > fieldset[data-advanced-interface-card-details]")) {
    const fieldset = details.ownerDocument.createElement("fieldset");
    fieldset.dataset.advancedInterfaceCardDetails = "";
    const legend = details.ownerDocument.createElement("legend");
    legend.textContent = localize("PlayingCards.CardDetails");
    fieldset.append(legend);
    for (const group of [...details.querySelectorAll(":scope > .form-group")]) {
      if (!group.querySelector('prose-mirror[name="description"]')) fieldset.append(group);
    }
    details.prepend(fieldset);
  }
}

function syncDescriptionTab(app, {details, navigation, description}) {
  const active = app.tabGroups.sheet === "description";
  navigation.querySelector('[data-tab="description"]').classList.toggle("active", active);
  description.classList.toggle("active", active);
  if (active) {
    navigation.querySelector('[data-tab="details"]').classList.remove("active");
    details.classList.remove("active");
  }
}

function decorateCardTextEditor(app, editor) {
  const group = editor.closest(".form-group");
  const label = group?.querySelector(":scope > label");
  if (!group || !label) return;
  const descriptionTab = editor.name === "description"
    ? app.element.querySelector("[data-advanced-interface-description-tab]") : null;
  if (editor.name === "description" && !descriptionTab) {
    report(new Error("The card description tab is unavailable."));
    return;
  }
  const title = label.textContent.trim();
  const header = editor.ownerDocument.createElement("div");
  header.className = "header";
  const heading = editor.ownerDocument.createElement("span");
  heading.textContent = title;
  header.append(heading);
  editor.setAttribute("aria-label", title);
  if (app.isEditable && !editor.disabled) {
    const text = game.i18n.has("DND5E.DescriptionEdit")
      ? game.i18n.format("DND5E.DescriptionEdit", {description: title})
      : localize("PlayingCards.EditDescription", {description: title});
    const button = createButton(editor.ownerDocument, "unbutton control-button", {
      label: text,
      onClick: async () => {
        if (game.system.id !== "dnd5e") {
          editor.addEventListener("open", () => editor.focus(), {once: true});
          editor.open = true;
          return;
        }
        const previous = app.element.querySelector("prose-mirror.advanced-interface-card-editor");
        if (previous) {
          const targetTab = group.closest('.tab[data-group="sheet"]')?.dataset.tab;
          previous.save();
          if (await cardSheetState(app).updates === false) return;
          await app.render();
          if (app.tabGroups.sheet !== targetTab) return;
          const replacement = [...app.element.querySelectorAll("prose-mirror")]
            .find(input => input.name === editor.name);
          replacement?.closest(".advanced-interface-description-block")?.querySelector(".header button")?.click();
          return;
        }
        const tab = group.closest('.tab[data-group="sheet"]');
        if (!tab) throw new Error("The card description editor tab is unavailable.");
        const parent = editor.parentElement;
        const active = foundry.applications.elements.HTMLProseMirrorElement.create({
          name: editor.name,
          value: editor.value,
          compact: true,
          documentUUID: app.document.uuid
        });
        active.classList.add("sized", "advanced-interface-card-editor");
        active.setAttribute("aria-label", title);
        let saving = false;
        active.addEventListener("save", async event => {
          event.preventDefault();
          if (!active.isConnected || saving) return;
          saving = true;
          const value = active.value;
          const saved = value === editor.value || await updateCardField(app, active.name, value);
          if (!saved) {
            saving = false;
            return;
          }
          if (!active.isConnected) return;
          active.remove();
          editor.value = value;
          parent.append(editor);
          tab.classList.remove("advanced-interface-card-editing");
          editor.dispatchEvent(new Event("close"));
        });
        editor.remove();
        tab.classList.add("advanced-interface-card-editing");
        tab.append(active);
        active.focus();
      },
      context: "Card text edit"
    });
    button.setAttribute("aria-label", text);
    button.innerHTML = '<i class="fa-solid fa-feather" inert></i>';
    header.append(button);
  }
  label.replaceWith(header);
  group.classList.remove("form-group", "stacked");
  group.classList.add("card", "advanced-interface-description-block");
  if (descriptionTab) descriptionTab.prepend(group);
}

function addNativeRichTextEditors(app, html, {cardBlocks = false, replaceInactive = false} = {}) {
  const inputs = html.querySelectorAll(
    'prose-mirror[name="description"], textarea[name^="faces."][name$=".text"], textarea[name="back.text"], textarea[data-advanced-interface-rich-text]'
  );
  for (const input of inputs) {
    if (input.hasAttribute("toggled")) continue;
    const replace = () => {
      if (!input.isConnected) return;
      const editor = foundry.applications.elements.HTMLProseMirrorElement.create({
        name: input.name,
        id: input.id,
        value: input.value,
        toggled: true,
        compact: true,
        disabled: !app.isEditable || input.disabled,
        documentUUID: app.document.uuid
      });
      input.closest(".form-group")?.classList.add("stacked", "advanced-interface-rich-text-field");
      input.replaceWith(editor);
      if (cardBlocks) decorateCardTextEditor(app, editor);
      const refresh = async () => {
        const value = editor.value;
        if (cardBlocks) editor.closest(".advanced-interface-description-block")?.classList.toggle("empty", !hasCardDescription(value));
        const enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(value, {
          relativeTo: app.document,
          secrets: app.document.isOwner
        });
        if (editor.isConnected && !editor.open && editor.value === value) {
          editor.querySelector(":scope > .editor-content").innerHTML = enriched;
        }
      };
      editor.addEventListener("close", () => refresh().catch(report));
      refresh().catch(report);
    };
    if (input.tagName === "PROSE-MIRROR" && !input.classList.contains("active") && !replaceInactive) {
      input.addEventListener("open", replace, {once: true});
    } else replace();
  }
}

function styleCardSheet(app) {
  if (game.system.id === "dnd5e") app.element.classList.add("dnd5e2", "titlebar", "advanced-interface-card-sheet");
}

function configureHeaderImage(app, image, {field, getImage, getPickerImage = getImage, getTitle}) {
  image.classList.add("document-image");
  image.src = getImage();
  image.dataset.tooltip = cardSheetState(app).editing && app.isEditable ? "FILES.BrowseTooltip" : "COMMON.Preview";
  image.setAttribute("aria-label", game.i18n.localize(image.dataset.tooltip));
  image.tabIndex = 0;
  image.setAttribute("role", "button");
  if (image.hasAttribute("data-advanced-interface-image")) return;
  image.dataset.advancedInterfaceImage = "";
  const activate = async () => {
    if (cardSheetState(app).editing && app.isEditable) {
      const picker = new foundry.applications.apps.FilePicker.implementation({
        current: getPickerImage(), type: "image",
        callback: path => updateCardField(app, field, path)
      });
      await picker.browse();
    } else {
      await new foundry.applications.apps.ImagePopout({
        src: getImage(), uuid: app.document.uuid, window: {title: getTitle()}
      }).render({force: true});
    }
  };
  image.addEventListener("click", () => activate().catch(report));
  image.addEventListener("keydown", event => {
    if (!["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    activate().catch(report);
  });
}

function styleStackHeader(app) {
  if (game.system.id !== "dnd5e") return;
  const header = app.element.querySelector(".sheet-header");
  if (!header) return;
  let image = header.querySelector(":scope > img");
  if (!image) {
    image = header.ownerDocument.createElement("img");
    header.prepend(image);
  }
  image.alt = app.document.name;
  image.removeAttribute("data-action");
  image.removeAttribute("data-edit");
  configureHeaderImage(app, image, {
    field: "img", getImage: () => app.document.img, getTitle: () => app.document.name
  });
  header.querySelector(':scope > input[name="name"]')?.classList.add("document-name", "uninput");
  prepareTabsDivider(app.element.querySelector("nav.sheet-tabs"));
}

function styleCardHeader(app) {
  if (game.system.id !== "dnd5e") return;
  const header = app.element.querySelector('.sheet-header[data-application-part="header"]');
  const image = header?.querySelector(":scope > img");
  if (image) {
    configureHeaderImage(app, image, {
      field: "faces.0.img",
      getImage: () => app.document.faces[0]?.img || app.document.img,
      getPickerImage: () => app.document.faces[0]?.img ?? "",
      getTitle: () => cardDisplayName(app.document)
    });
  }
  let identity = header?.querySelector(":scope > .advanced-interface-card-identity");
  const name = identity?.querySelector(":scope > input.document-name") ?? header?.querySelector(':scope > input[name="name"]');
  if (name && !identity) {
    identity = header.ownerDocument.createElement("div");
    identity.className = "advanced-interface-card-identity";
    name.before(identity);
    identity.append(name);
  }
  name?.classList.add("document-name", "uninput");
  if (name && !game.user.isGM && !isCardIdentified(app.document)) {
    name.name = `flags.${MODULE_ID}.${CARD_FLAGS.unidentifiedName}`;
    name.value = unidentifiedCardName(app.document);
    const title = app.element.querySelector(".window-title");
    if (title) title.textContent = `${game.i18n.localize("DOCUMENT.Card")}: ${name.value}`;
  }
}

function prepareSheetModeToggle(app) {
  const state = cardSheetState(app);
  const header = app.element.querySelector(".window-header");
  let toggle = header.querySelector(".advanced-interface-card-mode");
  if (app.isEditable && !toggle) {
    toggle = header.ownerDocument.createElement("slide-toggle");
    toggle.classList.add("mode-slider", "advanced-interface-card-mode");
    toggle.addEventListener("pointerdown", event => event.stopPropagation());
    toggle.addEventListener("dblclick", event => event.stopPropagation());
    toggle.addEventListener("change", () => (async () => {
      const editing = toggle.checked;
      for (const editor of app.element.querySelectorAll("prose-mirror[open], prose-mirror.advanced-interface-card-editor")) editor.save();
      if (await state.updates === false) {
        toggle.checked = state.editing;
        return;
      }
      state.editing = editing;
      await app.render();
    })().catch(report));
    header.prepend(toggle);
  } else if (!app.isEditable && toggle) {
    toggle.remove();
    toggle = null;
  }
  if (toggle) {
    toggle.checked = state.editing;
    const label = game.i18n.localize(`DND5E.SheetMode${state.editing ? "Play" : "Edit"}`);
    toggle.dataset.tooltip = label;
    toggle.setAttribute("aria-label", label);
  }
  return state;
}

function prepareCardMode(app) {
  const state = prepareSheetModeToggle(app);
  app.options.form.closeOnSubmit = false;
  app.element.querySelector('[data-application-part="footer"]')?.remove();
  for (const input of app.element.querySelectorAll(".window-content input, .window-content select, .window-content textarea, .window-content file-picker, .window-content button")) {
    if (input.closest("prose-mirror") || input.closest(".advanced-interface-description-block > .header")) continue;
    input.disabled = !app.isEditable || !state.editing || input.hasAttribute("data-advanced-interface-concealed");
  }
  if (!state.listening) {
    state.listening = true;
    app.form.addEventListener("change", event => {
      const input = event.target;
      if (!app.isEditable || !input.name || !input.closest(".window-content")) return;
      if (input.closest("prose-mirror") && input.tagName !== "PROSE-MIRROR") return;
      const data = new foundry.applications.ux.FormDataExtended(app.form).object;
      if (Object.hasOwn(data, input.name)) updateCardField(app, input.name, data[input.name]);
    });
  }
}

function prepareStackMode(app) {
  const state = prepareSheetModeToggle(app);
  const controls = app.element.querySelectorAll(
    '.sheet-header input[name], .tab[data-tab="details"] :is(input[name], select[name], textarea[name], file-picker[name], string-tags[name], prose-mirror[name])'
  );
  for (const control of controls) {
    if (!control.hasAttribute("data-advanced-interface-original-disabled")) {
      control.dataset.advancedInterfaceOriginalDisabled = String(control.disabled);
    }
    control.disabled = !app.isEditable || !state.editing || control.dataset.advancedInterfaceOriginalDisabled === "true";
  }
  if (!state.listening) {
    state.listening = true;
    app.form.addEventListener("change", event => {
      const input = event.target;
      if (!app.isEditable || !state.editing || !input.name) return;
      if (!input.closest('.sheet-header, .tab[data-tab="details"]')) return;
      if (input.closest("prose-mirror") && input.tagName !== "PROSE-MIRROR") return;
      const data = new foundry.applications.ux.FormDataExtended(app.form).object;
      if (Object.hasOwn(data, input.name)) updateCardField(app, input.name, data[input.name]);
    });
  }
}

function prepareCardIdentification(app, html) {
  if (!game.user.isGM || !app.isEditable) return;
  const header = app.element.querySelector(".window-header");
  if (!header.querySelector(".advanced-interface-card-identification")) {
    const button = createButton(header.ownerDocument,
      "header-control pseudo-header-control state-toggle icon fa-solid fa-wand-sparkles advanced-interface-card-identification", {
        onClick: async () => {
          for (const editor of app.element.querySelectorAll("prose-mirror[open], prose-mirror.advanced-interface-card-editor")) editor.save();
          if (await cardSheetState(app).updates === false) return;
          await app.document.update({[`flags.${MODULE_ID}.${CARD_FLAGS.identified}`]: !isCardIdentified(app.document)});
        },
        context: "Card identification"
      });
    header.querySelector('[data-action="toggleControls"]')?.after(button);
  }
  const identified = isCardIdentified(app.document);
  const button = header.querySelector(".advanced-interface-card-identification");
  const label = game.i18n.localize(identified ? "DND5E.Identified" : "DND5E.Unidentified.Title");
  button.dataset.tooltip = label;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", String(identified));
  button.classList.toggle("active", identified);
  const details = html.querySelector('[data-advanced-interface-card-details]');
  if (!details || details.querySelector(`[name="flags.${MODULE_ID}.${CARD_FLAGS.unidentifiedName}"]`)) return;
  const group = details.ownerDocument.createElement("div");
  group.className = "form-group";
  const heading = details.ownerDocument.createElement("label");
  heading.textContent = game.i18n.localize("DND5E.NameUnidentified");
  const fields = details.ownerDocument.createElement("div");
  fields.className = "form-fields";
  const input = details.ownerDocument.createElement("input");
  input.type = "text";
  input.name = `flags.${MODULE_ID}.${CARD_FLAGS.unidentifiedName}`;
  input.value = app.document.getFlag(MODULE_ID, CARD_FLAGS.unidentifiedName) ?? "";
  input.placeholder = unidentifiedCardName(app.document);
  fields.append(input);
  group.append(heading, fields);
  const dimensions = details.querySelector("[data-advanced-interface-card-dimensions]");
  if (dimensions) dimensions.before(group);
  else details.append(group);
}

function prepareCardSymbolicName(app, html) {
  const identity = html.querySelector(".sheet-header > .advanced-interface-card-identity");
  if (!identity) return;
  const name = `flags.${MODULE_ID}.${CARD_FLAGS.symbolicName}`;
  let subtitle = identity.querySelector(":scope > .advanced-interface-card-subtitle");
  if (!subtitle) {
    subtitle = identity.ownerDocument.createElement("div");
    subtitle.className = "advanced-interface-card-subtitle";
    identity.append(subtitle);
  }
  const existing = subtitle.querySelector(`[name="${name}"]`);
  if (!game.user.isGM && !isCardIdentified(app.document)) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const input = identity.ownerDocument.createElement("input");
  input.type = "text";
  input.name = name;
  input.value = app.document.getFlag(MODULE_ID, CARD_FLAGS.symbolicName) ?? "";
  input.placeholder = localize("PlayingCards.CardTitle");
  input.setAttribute("aria-label", input.placeholder);
  subtitle.append(input);
}

function prepareCardDimensions(details, label, hint) {
  const width = details?.querySelector('[name="width"]');
  const group = width?.closest("[data-advanced-interface-card-dimensions]") ?? width?.closest(".form-group");
  if (!group) return;
  group.dataset.advancedInterfaceCardDimensions = "";
  const heading = group.querySelector(":scope > label");
  if (heading && label) heading.textContent = label;
  const rotation = group.querySelector('[name="rotation"]');
  if (rotation) {
    for (const label of rotation.labels) {
      if (group.contains(label)) label.remove();
    }
    rotation.remove();
  }
  const fields = group.querySelector(":scope > .form-fields");
  if (!fields) return;
  group.classList.add("split-group");
  group.classList.remove("slim");
  for (const name of ["width", "height"]) {
    const input = fields.querySelector(`[name="${name}"]`);
    const inputLabel = input && [...input.labels].find(element => fields.contains(element));
    if (!input || !inputLabel || input.closest(".label-top")) continue;
    const subgroup = group.ownerDocument.createElement("div");
    subgroup.className = "form-group label-top";
    const inputFields = group.ownerDocument.createElement("div");
    inputFields.className = "form-fields";
    inputFields.append(input);
    subgroup.append(inputLabel, inputFields);
    fields.append(subgroup);
  }
  if (hint && !group.querySelector(":scope > .hint")) {
    const description = group.ownerDocument.createElement("p");
    description.className = "hint";
    description.textContent = hint;
    group.append(description);
  }
}

function prepareCardAttributes(html) {
  const details = html.querySelector("[data-advanced-interface-card-details]");
  if (!details || details.querySelector("[data-advanced-interface-card-attributes]")) return;
  const suit = details.querySelector('[name="suit"]')?.closest(".form-group");
  const value = details.querySelector('[name="value"]')?.closest(".form-group");
  if (!suit || !value || suit === value) return;
  const group = details.ownerDocument.createElement("div");
  group.className = "form-group split-group";
  group.dataset.advancedInterfaceCardAttributes = "";
  const label = details.ownerDocument.createElement("label");
  label.textContent = game.i18n.localize("DND5E.Attributes");
  const fields = details.ownerDocument.createElement("div");
  fields.className = "form-fields";
  const type = details.querySelector(`[name="flags.${MODULE_ID}.${CARD_FLAGS.cardType}"]`)?.closest(".form-group");
  if (type) type.after(group);
  else suit.before(group);
  for (const field of [value, suit]) {
    field.classList.add("label-top");
    fields.append(field);
  }
  group.append(label, fields);
}

function prepareDeckFooter(app, html) {
  const footer = html.querySelector(':scope > .window-content > footer[data-application-part="footer"]');
  if (!footer) return;
  for (const button of footer.querySelectorAll('button:not([data-control="create"])')) {
    const label = button.textContent.trim();
    button.classList.add("gold-button");
    setButtonTooltip(button, label);
    button.setAttribute("aria-label", label);
  }
  const existing = footer.querySelector('[data-control="create"]');
  if (!app.isEditable) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const label = game.i18n.localize("CARDS.ACTIONS.Create");
  const create = createButton(footer.ownerDocument, "gold-button always-interactive", {label});
  create.dataset.action = "controlCard";
  create.dataset.control = "create";
  create.setAttribute("aria-label", label);
  create.innerHTML = '<i class="fas fa-plus" inert></i>';
  footer.append(create);
}

function updateCardDirection(card, reversed) {
  return card.update({
    rotation: reversed ? 0 : 180, [`flags.${MODULE_ID}.${CARD_DIRECTION_FLAG}`]: true
  });
}

function prepareDeckCards(app, html) {
  const tab = html.querySelector('.tab[data-tab="cards"]');
  const header = tab?.querySelector(":scope > .cards-header");
  const list = tab?.querySelector(":scope > ol[data-cards]");
  if (!header || !list) return;
  let state = deckListStates.get(app);
  if (!state) {
    state = {query: "", expanded: new Set(), scroll: 0, rotations: new Map()};
    deckListStates.set(app, state);
  }
  const doc = tab.ownerDocument;
  const searchLabel = game.i18n.format("SIDEBAR.Search", {
    types: game.i18n.localize("DOCUMENT.CardPlural").toLocaleLowerCase()
  });
  const searchControls = doc.createElement("div");
  searchControls.className = "filter-element";
  searchControls.innerHTML = '<search><input type="text" class="always-interactive"><ul class="unlist controls"></ul></search>';
  const search = searchControls.querySelector("search");
  const input = search.querySelector("input");
  search.setAttribute("aria-label", searchLabel);
  input.placeholder = searchLabel;
  input.setAttribute("aria-label", searchLabel);
  input.value = state.query;
  const searchButtons = search.querySelector(".controls");
  const clearItem = doc.createElement("li");
  const clear = createButton(doc, "unbutton filter-control always-interactive", {
    label: game.i18n.localize("DND5E.FilterClear"),
    onClick: () => {
      input.value = "";
      input.dispatchEvent(new Event("input", {bubbles: true}));
      input.focus();
    }
  });
  clear.setAttribute("aria-label", game.i18n.localize("DND5E.FilterClear"));
  clear.innerHTML = '<i class="fas fa-xmark" inert></i>';
  clearItem.append(clear);
  searchButtons.append(clearItem);
  const section = doc.createElement("section");
  section.className = "items-list advanced-interface-deck-list";
  const group = doc.createElement("div");
  group.className = "items-section card";
  const groupHeader = doc.createElement("div");
  groupHeader.className = "items-header header";
  const heading = doc.createElement("h3");
  heading.className = "item-name";
  heading.textContent = game.i18n.localize("DOCUMENT.CardPlural");
  groupHeader.append(heading);
  const originalSort = header.querySelector('[data-action="toggleSort"]');
  if (originalSort) {
    const label = game.i18n.localize("PLAYLIST.FIELDS.sorting.label");
    const sort = createButton(doc, "unbutton config-button always-interactive advanced-interface-deck-sort", {label});
    sort.dataset.action = "toggleSort";
    sort.setAttribute("aria-label", label);
    const icon = originalSort.querySelector("i")?.cloneNode(true);
    if (icon) {
      icon.inert = true;
      sort.append(icon);
    }
    groupHeader.append(sort);
  }
  list.classList.add("item-list", "unlist");
  header.replaceWith(searchControls, section);
  section.append(group);
  group.append(groupHeader, list);

  const makeControl = (icon, label, onClick) => {
    const button = createButton(doc, "unbutton config-button item-control", {label, onClick, context: "Card control"});
    button.setAttribute("aria-label", label);
    const symbol = doc.createElement("i");
    symbol.className = `fa-solid ${icon}`;
    symbol.inert = true;
    button.append(symbol);
    return button;
  };
  const getCard = row => app.document.cards.get(row.dataset.cardId);
  const toggleExpanded = row => {
    const expanded = row.classList.toggle("collapsed") === false;
    if (expanded) state.expanded.add(row.dataset.cardId);
    else state.expanded.delete(row.dataset.cardId);
    row.querySelector("[data-toggle-description]")?.setAttribute("aria-expanded", String(expanded));
  };
  new game.dnd5e.applications.ContextMenu5e(list, "li[data-card-id]", [
    {
      label: "DND5E.ContextMenuActionEdit", icon: "fa-solid fa-edit",
      visible: () => app.isEditable,
      onClick: (_event, row) => row.querySelector('[data-control="edit"]')?.click()
    },
    {
      label: "DND5E.ContextMenuActionDuplicate", icon: "fa-solid fa-copy",
      visible: () => app.isEditable,
      onClick: (_event, row) => {
        const card = getCard(row);
        if (!card) return;
        card.clone({
          name: game.i18n.format("DOCUMENT.CopyOf", {name: card.name}), drawn: false, origin: null
        }, {save: true, addSource: true}).catch(report);
      }
    },
    {
      label: "DND5E.ContextMenuActionDelete", icon: "fa-solid fa-trash",
      visible: () => app.isEditable,
      onClick: (_event, row) => row.querySelector('[data-control="delete"]')?.click()
    },
    {
      label: "APPLICATION.ACTIONS.Expand", icon: "fa-solid fa-expand",
      visible: row => row.classList.contains("collapsed"),
      onClick: (_event, row) => toggleExpanded(row)
    },
    {
      label: "APPLICATION.ACTIONS.Collapse", icon: "fa-solid fa-compress",
      visible: row => !row.classList.contains("collapsed"),
      onClick: (_event, row) => toggleExpanded(row)
    }
  ], {jQuery: false});

  const rotations = new Map();
  for (const row of list.querySelectorAll(":scope > li[data-card-id]")) {
    const card = getCard(row);
    const image = row.querySelector("img.face");
    if (!card || !image) continue;
    const name = cardDisplayName(card);
    row.className = "item effect collapsible";
    row.classList.toggle("collapsed", !state.expanded.has(card.id));
    row.removeAttribute("role");
    row.removeAttribute("tabindex");
    row.dataset.itemName = name;
    const itemRow = doc.createElement("div");
    itemRow.className = "item-row";
    const identity = doc.createElement("div");
    identity.className = "item-name item-tooltip effect-name";
    const picture = doc.createElement("div");
    picture.className = "item-image gold-icon";
    image.alt = name;
    image.draggable = false;
    const rotation = Math.normalizeDegrees(card.rotation ?? 0);
    const previousRotation = state.rotations.get(card.id);
    rotations.set(card.id, rotation);
    image.style.transform = `rotate(${rotation}deg)`;
    if (previousRotation !== undefined && previousRotation !== rotation
      && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const delta = cardRotationDelta(previousRotation, rotation);
      image.animate([
        {transform: `rotate(${previousRotation}deg)`},
        {transform: `rotate(${previousRotation + delta}deg)`}
      ], {duration: Math.abs(delta) / 90 * 250, easing: "ease-in-out"});
    }
    picture.append(image);
    const title = doc.createElement("div");
    title.className = "name name-stacked";
    const titleText = doc.createElement("span");
    titleText.className = "title";
    titleText.textContent = name;
    title.append(titleText);
    identity.append(picture, title);
    const tooltip = doc.createElement("section");
    tooltip.className = "content";
    const tooltipHeader = doc.createElement("section");
    tooltipHeader.className = "header";
    const tooltipTop = doc.createElement("div");
    tooltipTop.className = "top";
    const tooltipImage = image.cloneNode();
    tooltipImage.removeAttribute("style");
    tooltipImage.className = "advanced-interface-card-preview";
    tooltipTop.append(tooltipImage, title.cloneNode(true));
    tooltipHeader.append(tooltipTop);
    tooltip.append(tooltipHeader);
    identity.dataset.tooltipHtml = tooltip.outerHTML;
    identity.dataset.tooltipClass = "dnd5e2 dnd5e-tooltip item-tooltip document-tooltip";
    identity.dataset.tooltipDirection = "LEFT";
    const controls = doc.createElement("div");
    controls.className = "item-detail effect-controls always-visible";
    if (card.drawn) {
      const recall = makeControl("fa-arrow-rotate-left", localize("PlayingCards.Recall"),
        () => requestCardOperation("recall", {uuid: card.uuid}));
      recall.disabled = !app.isEditable || !!app.document.pack;
      controls.append(recall);
    }
    const reversed = Math.normalizeDegrees(card.rotation ?? 0) === 180;
    const direction = makeControl(reversed ? "fa-arrow-down" : "fa-arrow-up",
      localize(`PlayingCards.${reversed ? "Forward" : "Reverse"}`), () => updateCardDirection(card, reversed));
    direction.disabled = !app.isEditable;
    direction.setAttribute("aria-pressed", String(reversed));
    controls.append(direction);
    for (const [action, icon] of [["edit", "fa-pen-to-square"], ["delete", "fa-trash"]]) {
      const button = makeControl(icon, game.i18n.localize(`CARDS.ACTIONS.${action === "edit" ? "Edit" : "Delete"}`));
      button.dataset.action = "controlCard";
      button.dataset.control = action;
      button.disabled = !app.isEditable;
      controls.append(button);
    }
    const expand = makeControl("fa-expand", game.i18n.localize("DND5E.ToggleDescription"), () => toggleExpanded(row));
    expand.classList.add("always-interactive");
    expand.dataset.toggleDescription = "";
    expand.setAttribute("aria-expanded", String(!row.classList.contains("collapsed")));
    controls.append(expand);
    const more = makeControl("fa-ellipsis-vertical", game.i18n.localize("DND5E.AdditionalControls"), event => {
      const bounds = more.getBoundingClientRect();
      row.dispatchEvent(new PointerEvent("contextmenu", {
        bubbles: true, cancelable: true,
        clientX: event.detail ? event.clientX : bounds.right,
        clientY: event.detail ? event.clientY : bounds.bottom
      }));
    });
    more.classList.add("always-interactive");
    more.dataset.contextMenu = "";
    controls.append(more);
    itemRow.append(identity, controls);
    const description = doc.createElement("div");
    description.className = "item-description collapsible-content";
    description.innerHTML = '<div class="wrapper"><div class="item-summary"><div class="item-properties pills"></div></div></div>';
    const properties = description.querySelector(".item-properties");
    const concealed = !game.user.isGM && !isCardIdentified(card);
    for (const [label, value] of [
      [game.i18n.localize("DOCUMENT.FIELDS.type.label"), card.getFlag(MODULE_ID, CARD_FLAGS.cardType)],
      [game.i18n.localize("CARD.FIELDS.value.label"), card.value],
      [game.i18n.localize("CARD.FIELDS.suit.label"), card.suit]
    ]) {
      const pill = doc.createElement("span");
      pill.className = "tag pill transparent";
      pill.textContent = `${label}: ${concealed || value === null || value === undefined || value === "" ? "—" : value}`;
      properties.append(pill);
    }
    row.replaceChildren(itemRow, description);
  }
  state.rotations = rotations;
  const searchFilter = new foundry.applications.ux.SearchFilter({
    inputSelector: ".filter-element search input",
    contentSelector: "ol[data-cards]",
    initial: state.query,
    callback: (_event, _query, regex, content) => {
      for (const row of content.querySelectorAll(":scope > li[data-card-id]")) {
        row.hidden = !foundry.applications.ux.SearchFilter.testQuery(regex, row.dataset.itemName);
      }
    }
  });
  input.addEventListener("input", () => { state.query = input.value; });
  searchFilter.bind(tab);
  tab.addEventListener("scroll", () => { state.scroll = tab.scrollTop; });
  tab.scrollTop = state.scroll;
}

export function getPlayerHand(user = game.user) {
  const hand = game.cards.get(user.getFlag(MODULE_ID, "playerHand"));
  return hand?.type === "hand" ? hand : null;
}

export async function choosePlayerHand(user = game.user) {
  if (!user.isSelf && !game.user.isGM) throw new Error("You cannot configure another player's hand.");
  const form = document.createElement("div");
  form.className = "standard-form";
  const label = document.createElement("label");
  label.textContent = localize("PlayingCards.PlayerHand");
  const select = document.createElement("select");
  select.name = "hand";
  select.append(new Option(game.i18n.localize("COMMON.None"), ""));
  for (const hand of game.cards) {
    if (hand.type !== "hand" || !hand.isOwner) continue;
    select.append(new Option(hand.name, hand.id));
  }
  select.value = getPlayerHand(user)?.id ?? "";
  select.selectedOptions[0]?.setAttribute("selected", "");
  label.append(select);
  const countLabel = document.createElement("label");
  const count = document.createElement("input");
  count.type = "checkbox";
  count.name = "count";
  count.checked = !!user.getFlag(MODULE_ID, "showCardCount");
  if (count.checked) count.setAttribute("checked", "");
  countLabel.append(count, localize("PlayingCards.ShowCount"));
  form.append(label, countLabel);
  const result = await foundry.applications.api.DialogV2.prompt({
    window: {title: localize("PlayingCards.PlayerHand")},
    content: form.outerHTML,
    ok: {
      label: "SETTINGS.Save",
      callback: (_event, button) => ({
        hand: button.form.elements.hand.value,
        count: button.form.elements.count.checked
      })
    },
    rejectClose: false
  });
  if (!result) return;
  await user.update({
    [`flags.${MODULE_ID}.playerHand`]: result.hand,
    [`flags.${MODULE_ID}.showCardCount`]: result.count
  });
}

function renderHandButtons() {
  for (const root of [ui.players?.element, ...document.querySelectorAll(".advanced-interface-player-window")]) {
    for (const row of root?.querySelectorAll("li.player[data-user-id]") ?? []) {
      row.querySelector(".advanced-interface-player-hand")?.remove();
      const user = game.users.get(row.dataset.userId);
      const hand = user && getPlayerHand(user);
      if (!hand?.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER)) continue;
      const button = createButton(row.ownerDocument, "advanced-interface-player-hand ui-control plain", {
        label: `${localize("PlayingCards.OpenHand")}: ${hand.name}`,
        onClick: () => hand.sheet.render({force: true}), context: "Player hand"
      });
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-cards";
      button.append(icon);
      if (user.getFlag(MODULE_ID, "showCardCount")) {
        const count = document.createElement("span");
        count.textContent = String(hand.availableCards.length);
        button.append(count);
      }
      row.append(button);
    }
  }
}

function registerCardChatAndShuffle() {
  const cardPrototype = foundry.documents.Card.prototype;
  const prepareDerivedData = cardPrototype.prepareDerivedData;
  cardPrototype.prepareDerivedData = function() {
    prepareDerivedData.call(this);
    const deck = getCardDeck(this);
    if (game.system.id === "dnd5e" && deck) this.back.img = deck.img;
  };
  const imageDescriptor = Object.getOwnPropertyDescriptor(cardPrototype, "img");
  Object.defineProperty(cardPrototype, "img", {
    ...imageDescriptor,
    get() {
      const deck = getCardDeck(this);
      if (game.system.id === "dnd5e" && this.face === null && deck) {
        return deck.img || imageDescriptor.get.call(this);
      }
      return imageDescriptor.get.call(this);
    }
  });
  const originalToMessage = cardPrototype.toMessage;
  cardPrototype.toMessage = async function(messageData = {}, options = {}) {
    if (game.system.id !== "dnd5e" || "content" in messageData) {
      return originalToMessage.call(this, messageData, options);
    }
    const identified = isCardIdentified(this);
    const faceDown = this.face === null;
    const description = !identified ? this.getFlag(MODULE_ID, CARD_FLAGS.unidentifiedDescription)
      : faceDown ? this.back.text : this.getFlag(MODULE_ID, CARD_FLAGS.chatDescription) || this.description;
    const name = !identified ? unidentifiedCardName(this)
      : faceDown ? game.i18n.localize("CARD.FIELDS.back.label") : this.name;
    const container = document.createElement("div");
    const header = document.createElement("div");
    header.className = "card-draw flexrow";
    const image = document.createElement("img");
    image.className = "card-face";
    image.src = this.img;
    image.alt = name;
    const title = document.createElement("h4");
    title.className = "card-name";
    title.textContent = name;
    header.append(image, title);
    container.append(header);
    if (description) {
      const body = document.createElement("div");
      body.innerHTML = await enrichCardDescription(this, description);
      container.append(body);
    }
    return originalToMessage.call(this, {...messageData, content: container.innerHTML}, options);
  };

  const stackPrototype = foundry.documents.Cards.prototype;
  const originalShuffle = stackPrototype.shuffle;
  stackPrototype.shuffle = async function(options = {}) {
    const result = await originalShuffle.call(this, options);
    if (this.type === "deck" && options.updateData?.rotation === undefined) {
      const updates = this.cards.filter(card => !card.drawn).map(card => ({
        _id: card.id,
        rotation: foundry.dice.MersenneTwister.random() < 0.5 ? 0 : 180,
        [`flags.${MODULE_ID}.${CARD_DIRECTION_FLAG}`]: true
      }));
      if (updates.length) await this.updateEmbeddedDocuments("Card", updates);
    }
    return result;
  };
}

export function registerCards() {
  registerCardChatAndShuffle();
  const api = game.modules.get(MODULE_ID).api ??= {};
  api.cards = {getPlayerHand, choosePlayerHand};
  Hooks.on("updateCards", (deck, changes) => {
    if (game.system.id !== "dnd5e" || deck.type !== "deck" || !Object.hasOwn(changes, "img")) return;
    for (const stack of game.cards) {
      if (stack === deck) continue;
      const cards = stack.cards.filter(card => card.source === deck);
      for (const card of cards) card.prepareData();
      for (const app of foundry.applications.instances.values()) {
        if (app.document !== stack || !app.element?.isConnected) continue;
        for (const card of cards) {
          if (card.face !== null) continue;
          const image = app.element.querySelector(`li[data-card-id="${card.id}"] img.face`);
          if (image) image.src = card.img;
        }
      }
    }
    canvas.advancedCards?.scheduleRefresh();
  });
  Hooks.on("renderCardsConfig", (app, html) => {
    styleCardSheet(app);
    styleStackHeader(app);
    if (game.system.id === "dnd5e") prepareStackMode(app);
    if (game.system.id === "dnd5e" && !initializedStackSheets.has(app)) {
      initializedStackSheets.add(app);
      const width = CONFIG.Item.sheetClasses?.base?.["dnd5e.ItemSheet5e"]?.cls?.DEFAULT_OPTIONS?.position?.width;
      if (width) app.setPosition({width});
    }
    if (game.system.id === "dnd5e" && app.document.type === "deck") return;
    if (app.document.type === "deck") {
      html.querySelector(".cards-header > .drawn")?.remove();
      html.querySelector(".cards-header > .faces")?.remove();
    }
    for (const row of html.querySelectorAll("ol[data-cards] > li[data-card-id]")) {
      row.querySelector(".advanced-interface-preview-card")?.remove();
      const card = app.document.cards.get(row.dataset.cardId);
      const image = row.querySelector("img.face");
      if (!card || !image) continue;
      const displayName = cardDisplayName(card);
      image.alt = displayName;
      const nameElement = row.querySelector(".name");
      if (nameElement) nameElement.textContent = displayName;
      if (app.document.type === "deck") {
        row.querySelector('[data-control="edit"]')?.remove();
        image.style.transform = `rotate(${card.rotation ?? 0}deg)`;
        const controls = row.querySelector(".controls");
        if (controls) {
          const reversed = Math.normalizeDegrees(card.rotation ?? 0) === 180;
          const label = localize(`PlayingCards.${reversed ? "Forward" : "Reverse"}`);
          const toggle = createButton(row.ownerDocument,
            `icon fa-solid ${reversed ? "fa-arrow-down" : "fa-arrow-up"} advanced-interface-card-direction`, {
              label, context: "Card direction",
              onClick: () => updateCardDirection(card, reversed)
            });
          toggle.disabled = !app.isEditable;
          toggle.setAttribute("aria-label", label);
          toggle.setAttribute("aria-pressed", String(reversed));
          controls.prepend(toggle);
        }
        row.querySelector(".faces")?.remove();
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        row.addEventListener("click", event => {
          if (event.target.closest("a, button, input, select")) return;
          card.sheet.render({force: true}).catch(report);
        });
        row.addEventListener("keydown", event => {
          if (event.target !== row || !["Enter", " "].includes(event.key)) return;
          event.preventDefault();
          card.sheet.render({force: true}).catch(report);
        });
        continue;
      }
      const button = createButton(row.ownerDocument, "advanced-interface-preview-card icon fa-solid fa-eye", {
        label: game.i18n.localize("COMMON.Preview"),
        onClick: () => new foundry.applications.apps.ImagePopout({
          src: card.img, uuid: card.uuid, window: {title: cardDisplayName(card)}
        }).render({force: true}),
        context: "Preview card"
      });
      row.append(button);
    }
  });
  Hooks.on("renderCardDeckConfig", (app, html) => {
    const details = html.querySelector('.tab[data-tab="details"]');
    if (details) {
      if (game.system.id === "dnd5e") {
        prepareCardDimensions(details, null, localize("PlayingCards.DefaultDimensionsHint"));
        const layout = prepareDescriptionTab(html);
        if (layout) syncDescriptionTab(app, layout);
      }
      addDeckOptionField(app, details, "types", "PlayingCards.CardTypes", "PlayingCards.CardTypesPlaceholder");
      addDeckOptionField(app, details, "suits", "PlayingCards.CardSuits", "PlayingCards.CardSuitsPlaceholder");
    }
    addNativeRichTextEditors(app, html, {cardBlocks: game.system.id === "dnd5e", replaceInactive: game.system.id === "dnd5e"});
    if (game.system.id === "dnd5e" && details && !details.querySelector(":scope > fieldset[data-advanced-interface-deck-details]")) {
      const fieldset = details.ownerDocument.createElement("fieldset");
      fieldset.dataset.advancedInterfaceDeckDetails = "";
      const legend = details.ownerDocument.createElement("legend");
      legend.textContent = localize("PlayingCards.DeckDetails");
      fieldset.append(legend);
      for (const key of ["suits", "types"]) {
        const field = details.querySelector(`:scope > [data-advanced-interface-option="${CARD_OPTION_FLAGS[key]}"]`);
        if (field) fieldset.append(field);
      }
      fieldset.append(...details.querySelectorAll(":scope > .form-group"));
      details.prepend(fieldset);
    }
    if (game.system.id === "dnd5e") {
      prepareDeckFooter(app, html);
      prepareDeckCards(app, html);
    }
    else {
      for (const row of html.querySelectorAll("ol[data-cards] > li[data-card-id]")) {
        const card = app.document.cards.get(row.dataset.cardId);
        const checkbox = row.querySelector(".drawn input[type='checkbox']");
        const drawn = row.querySelector(".drawn");
        if (card && checkbox && card.drawn) {
          const button = createButton(row.ownerDocument, "advanced-interface-recall-card icon fa-solid fa-arrow-rotate-left", {
            label: localize("PlayingCards.Recall"),
            onClick: () => requestCardOperation("recall", {uuid: card.uuid}),
            context: "Recall card"
          });
          button.disabled = !app.isEditable || !!app.document.pack;
          button.setAttribute("aria-label", localize("PlayingCards.Recall"));
          row.querySelector(".controls")?.prepend(button);
        }
        drawn?.remove();
      }
    }
  });
  Hooks.on("renderCardConfig", (app, html, _context, options) => {
    styleCardSheet(app);
    styleCardHeader(app);
    resizeCardWindow(app);
    configureCardOptions(app, html);
    prepareCardLayout(app, html, options);
    if (game.system.id === "dnd5e") {
      prepareCardFront(app, html);
      prepareCardDescriptions(app, html);
      prepareCardSymbolicName(app, html);
      prepareCardAttributes(html);
      prepareCardDimensions(html.querySelector('[data-advanced-interface-card-details]'),
        game.i18n.localize("DND5E.Dimensions"));
      prepareCardIdentification(app, html);
    }
    addNativeRichTextEditors(app, html, {cardBlocks: true});
    if (game.system.id === "dnd5e") prepareCardMode(app);
  });
  Hooks.on("renderDialogV2", (_app, html) => {
    const targets = html.querySelector('.form-group-stacked:has(input[type="checkbox"][name="to"])');
    if (!targets || !html.querySelector('input[type="checkbox"][name="down"]')) return;
    html.classList.add("advanced-interface-card-deal");
    targets.classList.replace("form-group-stacked", "form-group");
    const modeLabels = {
      [CONST.CARD_DRAW_MODES.TOP]: localize("PlayingCards.DealFromTop"),
      [CONST.CARD_DRAW_MODES.BOTTOM]: localize("PlayingCards.DealFromBottom"),
      [CONST.CARD_DRAW_MODES.RANDOM]: localize("PlayingCards.DealRandomly")
    };
    for (const option of html.querySelectorAll('select[name="how"] option')) {
      if (modeLabels[option.value]) option.textContent = modeLabels[option.value];
    }
  });
  Hooks.on("getUserContextOptions", (_app, options) => {
    const userForRow = row => game.users.get(row.dataset.userId);
    options.push({
      label: "ADVANCED_INTERFACE.PlayingCards.PlayerHand", icon: "fa-solid fa-cards",
      visible: row => {
        const user = userForRow(row);
        return !!user && (game.user.isGM || user.isSelf);
      },
      onClick: (_event, row) => {
        const user = userForRow(row);
        if (!user) return report(new Error("The selected user no longer exists."));
        return choosePlayerHand(user).catch(report);
      }
    });
  });
  for (const event of ["renderPlayers", "updateUser", "createCard", "deleteCard", "updateCard", "updateCards", "deleteCards"]) {
    Hooks.on(event, renderHandButtons);
  }
  Hooks.on("renderPlayerCardWindow", renderHandButtons);
}