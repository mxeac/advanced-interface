import {MODULE_ID} from "./helper.mjs";

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;
const enabledKey = "pipPulseEnabled";
const durationKey = "pipPulseDuration";

function syncPipSettings() {
  const sidebar = ui.sidebar?.element;
  if (!sidebar) return;
  sidebar.classList.toggle("advanced-interface-pulsing-pips", game.settings.get(MODULE_ID, enabledKey));
  sidebar.style.setProperty("--advanced-interface-pip-pulse-duration", `${game.settings.get(MODULE_ID, durationKey)}s`);
}

class PipSettings extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "advanced-interface-pip-settings",
    classes: ["form", "advanced-interface-settings"],
    tag: "form",
    position: {width: 520},
    actions: {resetDefaults: PipSettings.#resetDefaults},
    form: {handler: PipSettings.#onSubmit, closeOnSubmit: true},
    window: {contentClasses: ["standard-form"], title: "ADVANCED_INTERFACE.PipSettings.Name"}
  };

  static PARTS = {
    config: {template: "modules/advanced-interface/templates/pip-settings.hbs"},
    footer: {template: "templates/generic/form-footer.hbs"}
  };

  async _prepareContext(options = {}) {
    return {
      enabled: options.resetDefaults
        ? game.settings.settings.get(`${MODULE_ID}.${enabledKey}`).default : game.settings.get(MODULE_ID, enabledKey),
      duration: {
        field: game.settings.settings.get(`${MODULE_ID}.${durationKey}`).type,
        value: options.resetDefaults
          ? game.settings.settings.get(`${MODULE_ID}.${durationKey}`).default : game.settings.get(MODULE_ID, durationKey)
      },
      buttons: [
        {type: "button", action: "resetDefaults", icon: "fa-solid fa-rotate-left", label: "SETTINGS.Reset"},
        {type: "submit", icon: "fa-solid fa-save", label: "SETTINGS.Save"}
      ]
    };
  }

  static #resetDefaults() {
    return this.render({resetDefaults: true});
  }

  static async #onSubmit(_event, _form, formData) {
    const duration = Number(formData.object[durationKey]);
    game.settings.settings.get(`${MODULE_ID}.${durationKey}`).type.validate(duration, {strict: true});
    await game.settings.set(MODULE_ID, durationKey, duration);
    await game.settings.set(MODULE_ID, enabledKey, formData.object[enabledKey]);
  }
}

export function registerPipSettings() {
  game.settings.registerMenu(MODULE_ID, "pipMenu", {
    name: "ADVANCED_INTERFACE.PipSettings.Name",
    hint: "ADVANCED_INTERFACE.PipSettings.Hint",
    label: "ADVANCED_INTERFACE.PipSettings.Label",
    icon: "fa-solid fa-circle",
    restricted: false,
    type: PipSettings
  });
  game.settings.register(MODULE_ID, enabledKey, {
    name: "ADVANCED_INTERFACE.PipSettings.Enabled",
    scope: "client",
    config: false,
    type: Boolean,
    default: true,
    onChange: syncPipSettings
  });
  game.settings.register(MODULE_ID, durationKey, {
    name: "ADVANCED_INTERFACE.PipSettings.Duration",
    scope: "client",
    config: false,
    type: new foundry.data.fields.NumberField({required: true, nullable: false, min: 0.5, max: 5, step: 0.5, initial: 3}),
    onChange: syncPipSettings
  });
  Hooks.on("renderSidebar", syncPipSettings);
  Hooks.once("ready", syncPipSettings);
}
