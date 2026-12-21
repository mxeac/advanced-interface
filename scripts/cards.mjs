import {MODULE_ID, createButton, localize, reportError} from "./helper.mjs";
import {requestCardOperation} from "./card-operations.mjs";

const report = reportError("Cards");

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

export function registerCards() {
  const api = game.modules.get(MODULE_ID).api ??= {};
  api.cards = {getPlayerHand, choosePlayerHand};
  Hooks.on("renderCardsConfig", (app, html) => {
    for (const row of html.querySelectorAll("ol[data-cards] > li[data-card-id]")) {
      row.querySelector(".advanced-interface-preview-card")?.remove();
      const card = app.document.cards.get(row.dataset.cardId);
      if (!card || !row.querySelector("img.face")) continue;
      const button = createButton(row.ownerDocument, "advanced-interface-preview-card icon fa-solid fa-eye", {
        label: game.i18n.localize("COMMON.Preview"),
        onClick: () => new foundry.applications.apps.ImagePopout({
          src: card.img, uuid: card.uuid, window: {title: card.name}
        }).render({force: true}),
        context: "Preview card"
      });
      row.append(button);
    }
  });
  Hooks.on("renderCardDeckConfig", (app, html) => {
    for (const row of html.querySelectorAll("ol[data-cards] > li[data-card-id]")) {
      const card = app.document.cards.get(row.dataset.cardId);
      const checkbox = row.querySelector(".drawn input[type='checkbox']");
      if (!card || !checkbox) continue;
      if (!card.drawn) {
        checkbox.remove();
        continue;
      }
      if (!app.isEditable || app.document.pack) continue;
      const button = createButton(row.ownerDocument, "advanced-interface-recall-card icon fa-solid fa-arrow-rotate-left", {
        label: localize("PlayingCards.Recall"),
        onClick: () => requestCardOperation("recall", {uuid: card.uuid}),
        context: "Recall card"
      });
      checkbox.replaceWith(button);
    }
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