import {MODULE_ID, getConfiguredColor, getInterfaceTheme, localize, sidebarDocuments, themeColorKey} from "./helper.mjs";

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;

const colors = [
  {key: "tokenRingActiveColor", name: "TokenRingActive", initial: {dark: "#ff3f00", light: "#ee9b3a"}},
  {key: "tokenRingHoverColor", name: "TokenRingHover", initial: {dark: "#4f4fff", light: "#3a8dee"}},
  {key: "activeColor", name: "Active", initial: {dark: "#ff3f00", light: "#ee9b3a"}, variable: "--advanced-interface-configured-active"},
  {key: "hoverColor", name: "Hover", initial: {dark: "#4f4fff", light: "#3a8dee"}, variable: "--advanced-interface-configured-hover"}
];
const opacityKey = "displayBarsOpacity";
const themes = ["dark", "light"];

export function syncDocumentColors(doc) {
  for (const {key, variable} of colors) {
    if (!variable) continue;
    for (const theme of themes) {
      doc.documentElement.style.setProperty(`${variable}-${theme}`, getConfiguredColor(key, theme));
    }
  }
}

function syncAppearance() {
  if (!game.ready) return;
  for (const doc of sidebarDocuments()) syncDocumentColors(doc);
  canvas.tokens?.setAllRenderFlags({refreshState: true});
  Hooks.callAll("advancedInterfaceAppearanceChanged");
}

function watchInterfaceTheme() {
  let theme = getInterfaceTheme();
  const observer = new MutationObserver(() => {
    const current = getInterfaceTheme();
    if (current === theme) return;
    theme = current;
    canvas.tokens?.setAllRenderFlags({refreshState: true});
    Hooks.callAll("advancedInterfaceAppearanceChanged");
  });
  observer.observe(document.body, {attributes: true, attributeFilter: ["class"]});
  const interfaceElement = document.getElementById("interface");
  if (interfaceElement) observer.observe(interfaceElement, {attributes: true, attributeFilter: ["class"]});
}

class ColorSettings extends HandlebarsApplicationMixin(ApplicationV2) {
  #scrollObserver;

  static DEFAULT_OPTIONS = {
    id: "advanced-interface-colors",
    classes: ["form", "advanced-interface-settings"],
    tag: "form",
    position: {width: 520},
    actions: {
      resetDefaults: ColorSettings.#resetDefaults,
      configureUser: event => {
        event.preventDefault();
        event.stopPropagation();
        return game.user.sheet.render({force: true});
      }
    },
    form: {handler: ColorSettings.#onSubmit, closeOnSubmit: true},
    window: {contentClasses: ["standard-form"], title: "ADVANCED_INTERFACE.ColorSettings.Name"}
  };

  static PARTS = {
    config: {template: "modules/advanced-interface/templates/color-settings.hbs"},
    footer: {template: "templates/generic/form-footer.hbs"}
  };

  async _prepareContext(options = {}) {
    return {
      themes: themes.map(theme => ({
        label: localize(`ColorSettings.${theme === "dark" ? "DarkTheme" : "LightTheme"}`),
        hint: localize("ColorSettings.UsePlayerColorHint"),
        hintId: `advanced-interface-colors-${theme}-hint`,
        colors: colors.map(({key, name}) => {
          const settingKey = themeColorKey(key, theme);
          const playerColorKey = `${settingKey}UsePlayerColor`;
          const setting = game.settings.settings.get(`${MODULE_ID}.${settingKey}`);
          return {
            key: settingKey,
            label: localize(`ColorSettings.${name}`),
            field: setting.type,
            value: options.resetDefaults ? setting.default : game.settings.get(MODULE_ID, settingKey),
            playerColorKey,
            playerColorLabel: localize("ColorSettings.UsePlayerColor"),
            usePlayerColor: options.resetDefaults
              ? game.settings.settings.get(`${MODULE_ID}.${playerColorKey}`).default
              : game.settings.get(MODULE_ID, playerColorKey)
          };
        })
      })),
      opacity: {
        key: opacityKey,
        label: localize("ColorSettings.DisplayBarsOpacity"),
        hint: localize("ColorSettings.DisplayBarsOpacityHint"),
        field: new foundry.data.fields.NumberField({required: true, nullable: false, min: 0, max: 100, step: 1}),
        value: Math.round((options.resetDefaults
          ? game.settings.settings.get(`${MODULE_ID}.${opacityKey}`).default
          : game.settings.get(MODULE_ID, opacityKey)) * 100)
      },
      buttons: [
        {type: "button", action: "resetDefaults", icon: "fa-solid fa-rotate-left", label: "SETTINGS.Reset"},
        {type: "submit", icon: "fa-solid fa-save", label: game.i18n.localize("SETTINGS.Save")}
      ]
    };
  }

  static #resetDefaults() {
    return this.render({resetDefaults: true});
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    for (const group of this.element.querySelectorAll(".form-group")) {
      for (const input of group.querySelectorAll("[aria-label]")) input.removeAttribute("aria-label");
    }
    this.#scrollObserver?.disconnect();
    const section = this.element.querySelector('[data-application-part="config"]');
    const updateScrollbar = () => {
      section.classList.remove("has-scrollbar");
      section.classList.toggle("has-scrollbar", section.scrollHeight > section.clientHeight);
    };
    this.#scrollObserver = new ResizeObserver(updateScrollbar);
    this.#scrollObserver.observe(section);
    for (const child of section.children) this.#scrollObserver.observe(child);
    updateScrollbar();
  }

  _onClose(options) {
    this.#scrollObserver?.disconnect();
    super._onClose(options);
  }

  static async #onSubmit(_event, _form, formData) {
    for (const theme of themes) {
      for (const {key} of colors) {
        const settingKey = themeColorKey(key, theme);
        await game.settings.set(MODULE_ID, settingKey, formData.object[settingKey]);
        const playerColorKey = `${settingKey}UsePlayerColor`;
        await game.settings.set(MODULE_ID, playerColorKey, formData.object[playerColorKey]);
      }
    }
    await game.settings.set(MODULE_ID, opacityKey, Number(formData.object[opacityKey]) / 100);
  }
}

export function registerColorSettings() {
  game.settings.registerMenu(MODULE_ID, "colorMenu", {
    name: "ADVANCED_INTERFACE.ColorSettings.Name",
    hint: "ADVANCED_INTERFACE.ColorSettings.Hint",
    label: "ADVANCED_INTERFACE.ColorSettings.Label",
    icon: "fa-solid fa-palette",
    restricted: false,
    type: ColorSettings
  });
  for (const {key, name, initial} of colors) {
    for (const theme of themes) {
      const settingKey = themeColorKey(key, theme);
      const defaultColor = initial[theme];
      game.settings.register(MODULE_ID, settingKey, {
        name: `ADVANCED_INTERFACE.ColorSettings.${name}`,
        scope: "client",
        config: false,
        type: new foundry.data.fields.ColorField({required: true, nullable: false, initial: defaultColor}),
        onChange: syncAppearance
      });
      game.settings.register(MODULE_ID, `${settingKey}UsePlayerColor`, {
        name: "ADVANCED_INTERFACE.ColorSettings.UsePlayerColor",
        scope: "client",
        config: false,
        type: Boolean,
        default: false,
        onChange: syncAppearance
      });
    }
  }
  game.settings.register(MODULE_ID, opacityKey, {
    name: "ADVANCED_INTERFACE.ColorSettings.DisplayBarsOpacity",
    scope: "client",
    config: false,
    type: new foundry.data.fields.AlphaField({required: true, nullable: false, initial: 0.35, step: 0.01}),
    onChange: syncAppearance
  });
  Hooks.once("ready", () => {
    syncAppearance();
    watchInterfaceTheme();
  });
  Hooks.on("renderAbstractSidebarTab", (_app, element) => syncDocumentColors(element.ownerDocument));
  Hooks.on("updateUser", (user, changes) => {
    if (user.id === game.user.id && Object.hasOwn(changes, "color")) syncAppearance();
  });
}
