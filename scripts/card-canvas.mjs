import {MODULE_ID, createButton, getConfiguredColor, getInterfaceTheme, hasRelevantChanges, localize, reportError, setButtonTooltip} from "./helper.mjs";
import {cardDimensions, cardPlacementRotation, cardRotationDelta, cardSortOrder, getCardDeck, placementsFor, requestCardOperation, registerCardOperations} from "./card-operations.mjs";
import {decorateIconButtons} from "./interface-components.mjs";
import {snapCanvasPoint} from "./grid-snapping.mjs";
import {getHighlightWidth} from "./token-effects.mjs";
import {cardDirectionDescription, enrichCardDescription, hasCardDescription} from "./cards.mjs";

const report = reportError("Card canvas");

function fitCardTexture(texture, width, height) {
  const scale = Math.min(width / texture.width, height / texture.height);
  return {width: texture.width * scale, height: texture.height * scale};
}

export function registerCardCanvas() {
  registerCardOperations();
  class AdvancedCardLayer extends foundry.canvas.layers.InteractionLayer {
    static get layerOptions() {
      return {...super.layerOptions, name: "advancedCards", zIndex: 600};
    }

    get hookName() { return "AdvancedCardLayer"; }
    objects = null;
    selected = new Set();
    hud = null;
    hudAnimation = null;
    generation = 0;
    refreshFrame = null;
    gesture = null;
    lastRightClick = null;
    moveListener = event => this.moveGesture(event);
    upListener = event => this.endGesture(event);
    cancelListener = () => {
      this.cancelGesture();
      this.positionHUD();
    };

    static prepareSceneControls() {
      return {
        name: "advancedCards", title: "ADVANCED_INTERFACE.PlayingCards.Controls",
        icon: "fa-solid fa-cards", layer: "advancedCards", order: 65, activeTool: "select",
        onChange: (_event, active) => { if (active) canvas.advancedCards.activate(); },
        tools: {
          select: {name: "select", order: 0, title: "ADVANCED_INTERFACE.PlayingCards.Select", icon: "fa-solid fa-expand", interaction: true, control: true},
          snap: {...this.FORCE_SNAP_VERTICES, order: 1},
          clear: {
            name: "clear", order: 10, title: "ADVANCED_INTERFACE.PlayingCards.Clear", icon: "fa-solid fa-trash", button: true,
            visible: game.user.isGM,
            onChange: async () => {
              if (await foundry.applications.api.DialogV2.confirm({
                window: {title: localize("PlayingCards.Clear")},
                content: `<p>${localize("PlayingCards.ConfirmClear")}</p>`
              })) await requestCardOperation("clear", {sceneId: canvas.scene.id});
            }
          }
        }
      };
    }

    async _draw(options) {
      await super._draw(options);
      this.objects = this.addChild(new PIXI.Container());
      await this.refresh();
    }

    async _tearDown(options) {
      this.cancelScheduledRefresh();
      this.generation++;
      this.cancelGesture();
      for (const object of this.objects?.children ?? []) {
        foundry.canvas.animation.CanvasAnimation.terminateAnimation(object.rotationAnimation);
        foundry.canvas.animation.CanvasAnimation.terminateAnimation(object.flipAnimation);
      }
      this.closeHUD();
      this.selected.clear();
      this.objects = null;
      await super._tearDown(options);
    }

    _activate() {
      if (this.objects) this.objects.visible = true;
    }

    _deactivate() {
      this.cancelGesture();
      this.selected.clear();
      this.closeHUD();
      this.refreshSelection();
      if (this.objects) this.objects.visible = !!game.settings.get(MODULE_ID, "layerDisplay").advancedCards;
    }

    cancelScheduledRefresh() {
      if (this.refreshFrame !== null) cancelAnimationFrame(this.refreshFrame);
      this.refreshFrame = null;
    }

    scheduleRefresh() {
      if (!this.objects || !canvas.scene || this.refreshFrame !== null) return;
      const scene = canvas.scene;
      this.generation++;
      this.refreshFrame = requestAnimationFrame(() => {
        this.refreshFrame = null;
        if (this.objects && canvas.scene === scene) this.refresh().catch(report);
      });
    }

    async refresh() {
      this.cancelScheduledRefresh();
      if (!this.objects || !canvas.scene) return;
      if (this.gesture) this.cancelGesture();
      const generation = ++this.generation;
      const scene = canvas.scene;
      const existing = new Map(this.objects.children.map(object => [object.placement.id, object]));
      const entries = [];
      for (const placement of placementsFor(scene)) {
        if (scene.levels.size > 1 && canvas.level) {
          const level = scene.levels.get(placement.level) ?? canvas.inferLevelFromElevation(placement.elevation ?? 0);
          if (level && level.id !== canvas.level.id) continue;
        }
        if (placement.hidden && !game.user.isGM) continue;
        const card = fromUuidSync(placement.uuid);
        if (!card || (card.parent?.type === "deck" && card.drawn)) continue;
        placement.rotation = cardPlacementRotation(card, placement);
        const stack = card.parent ?? card;
        const available = card.documentName === "Cards" && placement.faceDown
          ? card.availableCards.toSorted((first, second) => first.sort - second.sort) : [];
        const source = available.at(-1)?.img ?? card.img ?? foundry.documents.Cards.DEFAULT_ICON;
        let texture;
        const previous = existing.get(placement.id);
        if (previous?.imageSource === source) texture = previous.targetTexture;
        else {
          try {
            texture = await foundry.canvas.loadTexture(source || foundry.documents.Cards.DEFAULT_ICON);
          } catch (error) {
            console.warn("Advanced Interface | Could not load card image", source, error);
            texture = PIXI.Texture.WHITE;
          }
        }
        entries.push({placement, card, stack, texture, source});
      }
      if (generation !== this.generation || !this.objects || scene !== canvas.scene) return;
      const ids = new Set(entries.map(entry => entry.placement.id));
      for (const object of this.objects.children.slice()) {
        if (ids.has(object.placement.id)) continue;
        foundry.canvas.animation.CanvasAnimation.terminateAnimation(object.rotationAnimation);
        foundry.canvas.animation.CanvasAnimation.terminateAnimation(object.flipAnimation);
        object.destroy({children: true});
      }
      entries.sort((first, second) => (first.placement.elevation ?? 0) - (second.placement.elevation ?? 0)
        || first.placement.sort - second.placement.sort);
      let hudNeedsRefresh = false;
      const animations = [];
      for (const [index, {placement, card, stack, texture, source}] of entries.entries()) {
        const previous = existing.get(placement.id);
        const faceDown = card.documentName === "Cards" ? !!placement.faceDown : card.face === null;
        const {width, height} = cardDimensions(card, scene);
        const rotationChanged = !!previous && previous.placement.rotation !== placement.rotation;
        const sourceChanged = !!previous && previous.imageSource !== source;
        const sizeChanged = !!previous && (previous.cardWidth !== width || previous.cardHeight !== height);
        const flipChanged = !!previous && (previous.faceDown !== faceDown
          || (previous.flipAnimation && (sourceChanged || sizeChanged)));
        const imageSize = fitCardTexture(texture, width, height);
        const previousSize = previous && fitCardTexture(previous.image.texture, width, height);
        const previousFullSize = previous && fitCardTexture(
          previous.image.texture, previous.cardWidth, previous.cardHeight
        );
        const from = previous && {
          angle: previous.angle, faceDown: previous.faceDown, texture: previous.image.texture,
          width: previousSize.width * previous.image.width / previousFullSize.width, height: previousSize.height,
          hudPosition: previous.rotationHUDPosition ?? previous.flipHUDPosition ?? this.getHUDPosition(placement.id)
        };
        if (this.hud?.dataset.cardId === placement.id && previous) {
          hudNeedsRefresh ||= JSON.stringify(previous.placement) !== JSON.stringify(placement)
            || previous.card !== card || previous.faceDown !== faceDown || sourceChanged || sizeChanged;
        }
        const object = previous ?? new PIXI.Container();
        if (!previous) {
          object.eventMode = "static";
          object.hitArea = new PIXI.Rectangle(-width / 2, -height / 2, width, height);
          const image = new PIXI.Sprite(texture);
          image.anchor.set(0.5);
          object.image = object.addChild(image);
          object.border = object.addChild(new PIXI.Graphics());
          object.border.eventMode = "none";
          object.hover = false;
          object.on("pointerover", () => {
            if (!this.active || !(object.card.parent ?? object.card).isOwner) return;
            object.hover = true;
            this.refreshSelection();
          });
          object.on("pointerout", () => {
            object.hover = false;
            this.refreshSelection();
          });
          object.on("pointerdown", event => {
            const {placement, card, cardWidth: width, cardHeight: height} = object;
            const stack = card.parent ?? card;
            const texture = object.image.texture;
            if (!this.active || event.button !== 0 || !stack.isOwner) return;
            event.stopPropagation();
            this.lastRightClick = null;
            const shift = event.shiftKey || event.nativeEvent?.shiftKey;
            if (!shift && !this.selected.has(placement.id)) this.selected.clear();
            if (shift && this.selected.has(placement.id)) this.selected.delete(placement.id);
            else this.selected.add(placement.id);
            this.refreshSelection();
            this.openHUD(placement.id);
            if (placement.locked) {
              if (card.documentName !== "Cards") return;
              const preview = this.addChild(new PIXI.Sprite(texture));
              preview.anchor.set(0.5);
              const size = fitCardTexture(texture, width, height);
              preview.width = size.width;
              preview.height = size.height;
              preview.position.copyFrom(object.position);
              preview.alpha = 0.6;
              preview.eventMode = "none";
              this.gesture = {origin: event.getLocalPosition(this), drawFrom: placement.id, preview,
                x: object.x, y: object.y, objects: []};
              this.listenForGesture();
              return;
            }
            this.gesture = {
              origin: event.getLocalPosition(this),
              objects: this.controlled.filter(entry => !entry.placement.locked).map(entry => ({object: entry, x: entry.x, y: entry.y}))
            };
            this.listenForGesture();
          });
          object.on("rightclick", event => {
            const {placement, card} = object;
            const stack = card.parent ?? card;
            if (!this.active || !stack.isOwner) return;
            event.stopPropagation();
            const now = performance.now();
            if (this.lastRightClick?.id === placement.id && now - this.lastRightClick.time < 350) {
              this.lastRightClick = null;
              this.closeHUD();
              card.sheet.render({force: true}).catch(report);
              return;
            }
            this.lastRightClick = {id: placement.id, time: now};
            this.selected.clear();
            this.selected.add(placement.id);
            this.refreshSelection();
            this.openHUD(placement.id);
          });
          this.objects.addChild(object);
        }
        object.placement = placement;
        object.card = card;
        object.faceDown = faceDown;
        object.imageSource = source;
        object.targetTexture = texture;
        object.position.set(placement.x, placement.y);
        object.zIndex = placement.sort;
        object.alpha = placement.hidden ? 0.4 : 1;
        object.cursor = stack.isOwner ? "pointer" : "default";
        object.cardWidth = width;
        object.cardHeight = height;
        object.imageWidth = imageSize.width;
        object.imageHeight = imageSize.height;
        object.hitArea.width = width;
        object.hitArea.height = height;
        object.hitArea.x = -width / 2;
        object.hitArea.y = -height / 2;
        if (!object.rotationAnimation && !rotationChanged) object.angle = placement.rotation;
        if (!object.flipAnimation && !flipChanged) {
          if (object.image.texture !== texture) object.image.texture = texture;
          object.image.width = imageSize.width;
          object.image.height = imageSize.height;
        }
        this.objects.setChildIndex(object, index);
        if (rotationChanged || flipChanged) animations.push({object, from, rotationChanged, flipChanged});
      }
      for (const id of this.selected) if (!ids.has(id)) this.selected.delete(id);
      this.refreshSelection();
      if (this.hud && !ids.has(this.hud.dataset.cardId)) this.closeHUD();
      else if (hudNeedsRefresh) this.openHUD(this.hud.dataset.cardId);
      else if (this.hud) {
        const selected = this.objects.children.find(object => object.placement.id === this.hud.dataset.cardId);
        if (selected) this.refreshHUDState(selected);
        if (!this.hudAnimation) this.positionHUD();
      }
      this.objects.visible = this.active || !!game.settings.get(MODULE_ID, "layerDisplay").advancedCards;
      for (const {object, from, rotationChanged, flipChanged} of animations) {
        if (rotationChanged) this.animateRotation(object, from.angle, from.hudPosition).catch(report);
        if (flipChanged) this.animateFlip(object, from).catch(report);
      }
    }

    async animateFlip(object, previous) {
      const image = object.image;
      const texture = object.targetTexture ?? image.texture;
      const swap = previous.faceDown !== object.faceDown || previous.texture.baseTexture !== texture.baseTexture;
      const animation = foundry.canvas.animation.CanvasAnimation;
      const previousAnimation = object.flipAnimation;
      const name = object.flipAnimation = Symbol("Advanced Interface card flip");
      animation.terminateAnimation(previousAnimation);
      object.flipHUDPosition = previous.hudPosition;
      try {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        image.texture = previous.texture;
        image.width = previous.width;
        image.height = previous.height;
        if (swap) {
          const collapsed = await animation.animate([
            {parent: image, attribute: "width", to: 0}
          ], {name, duration: 250, easing: "easeInOutCosine"});
          if (!collapsed || object.destroyed) return;
        }
        image.texture = texture;
        image.width = swap ? 0 : previous.width;
        image.height = object.imageHeight;
        await animation.animate([
          {parent: image, attribute: "width", to: object.imageWidth}
        ], {name, duration: 250, easing: "easeInOutCosine"});
      } finally {
        if (!object.destroyed && object.flipAnimation === name) {
          image.texture = texture;
          image.width = object.imageWidth;
          image.height = object.imageHeight;
          delete object.flipAnimation;
          delete object.flipHUDPosition;
          this.positionHUD({animate: true});
        }
      }
    }

    async animateRotation(object, from, hudPosition) {
      const target = object.placement.rotation;
      const delta = cardRotationDelta(from, target);
      const animation = foundry.canvas.animation.CanvasAnimation;
      const velocity = object.rotationAnimation ? object.rotationVelocity ?? 0 : 0;
      const previousAnimation = object.rotationAnimation;
      const name = object.rotationAnimation = Symbol("Advanced Interface card rotation");
      animation.terminateAnimation(previousAnimation);
      if (!delta || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        object.angle = target;
        object.rotationVelocity = 0;
        delete object.rotationAnimation;
        delete object.rotationHUDPosition;
        this.positionHUD({animate: true});
        return;
      }
      object.angle = from;
      object.rotationHUDPosition = hudPosition ?? this.getHUDPosition(object.placement.id);
      const duration = Math.abs(delta) / 90 * 250;
      const slope = velocity * duration / delta;
      // Preserve angular velocity when retargeting, then ease to a stop at the new orientation.
      const easing = velocity ? progress => (slope - 2) * progress ** 3
        + (3 - 2 * slope) * progress ** 2 + slope * progress : animation.easeInOutCosine;
      const completed = await animation.animate([
        {parent: object, attribute: "angle", from, to: from + delta}
      ], {
        name, duration, easing,
        ontick: (_elapsed, state) => {
          const progress = Math.min(state.time / duration, 1);
          const rate = velocity ? 3 * (slope - 2) * progress ** 2 + 2 * (3 - 2 * slope) * progress + slope
            : Math.PI / 2 * Math.sin(Math.PI * progress);
          object.rotationVelocity = delta * rate / duration;
          this.positionHUD();
        }
      });
      if (!object.destroyed && object.rotationAnimation === name) {
        if (completed) object.angle = target;
        object.rotationVelocity = 0;
        delete object.rotationAnimation;
        delete object.rotationHUDPosition;
        this.positionHUD({animate: true});
      }
    }

    get controlled() {
      return (this.objects?.children ?? []).filter(object => this.selected.has(object.placement.id));
    }

    refreshSelection() {
      if (!this.objects || !canvas.dimensions) return;
      const theme = getInterfaceTheme();
      const radius = 4 * (game.settings.get(MODULE_ID, "fixedHUDSize")
        ? Math.max(canvas.dimensions.uiScale, 1 / canvas.stage.scale.x) : canvas.dimensions.uiScale);
      const width = getHighlightWidth(canvas.dimensions.size, canvas.dimensions.size);
      for (const object of this.objects?.children ?? []) {
        object.border.clear();
        if (!this.active) object.hover = false;
        if (!this.selected.has(object.placement.id) && !object.hover) continue;
        const colorKey = object.hover ? "tokenRingHoverColor" : "tokenRingActiveColor";
        object.border.lineStyle({
          width,
          color: Number(getConfiguredColor(colorKey, theme)), alignment: 0
        })
          .drawRoundedRect(-object.cardWidth / 2, -object.cardHeight / 2, object.cardWidth, object.cardHeight, radius + width);
      }
    }

    moveGesture(event) {
      if (!this.gesture) return;
      const global = new PIXI.Point();
      canvas.app.renderer.events.mapPositionToPoint(global, event.clientX, event.clientY);
      const current = this.toLocal(global);
      if (this.gesture.preview) {
        let point = {x: this.gesture.x + current.x - this.gesture.origin.x, y: this.gesture.y + current.y - this.gesture.origin.y};
        point = snapCanvasPoint(point, {shiftKey: event.shiftKey});
        this.gesture.preview.position.set(point.x, point.y);
      }
      for (const {object, x, y} of this.gesture.objects) {
        let point = {x: x + current.x - this.gesture.origin.x, y: y + current.y - this.gesture.origin.y};
        point = snapCanvasPoint(point, {shiftKey: event.shiftKey});
        object.position.set(point.x, point.y);
      }
      this.updateTransferPreview();
      this.positionHUD();
    }

    updateTransferPreview() {
      const gesture = this.gesture;
      if (!gesture) return;
      const transfer = game.modules.get("advanced-drag-and-drop");
      const moved = gesture.preview
        ? Math.hypot(gesture.preview.x - gesture.x, gesture.preview.y - gesture.y) > 2
        : gesture.objects.some(({object, x, y}) => Math.hypot(object.x - x, object.y - y) > 2);
      if (!moved || !transfer?.active || !transfer.api?.isTransferHeld?.() || !transfer.api?.createTransferPreview) {
        this.clearTransferPreview();
        return;
      }
      if (!gesture.transferPreview) {
        const container = transfer.api.createTransferPreview();
        const entries = [];
        gesture.transferPreview = {container, entries};
        try {
          for (const object of gesture.preview ? [gesture.preview] : gesture.objects.map(entry => entry.object)) {
            const renderer = canvas.app.renderer;
            const bounds = object.getBounds().clone();
            const texture = PIXI.RenderTexture.create({width: bounds.width, height: bounds.height,
              resolution: renderer.resolution, multisample: renderer.multisample});
            let image;
            try {
              renderer.render(object, {renderTexture: texture,
                transform: new PIXI.Matrix().translate(-bounds.x, -bounds.y), skipUpdateTransform: true, blit: true});
              image = renderer.extract.canvas(texture);
            } finally { texture.destroy(true); }
            entries.push({object, image, renderable: object.renderable});
            container.append(image);
            object.renderable = false;
          }
        } catch (error) {
          this.clearTransferPreview();
          report(error);
          return;
        }
      }
      const rect = canvas.app.view.getBoundingClientRect();
      for (const {object, image} of gesture.transferPreview.entries) {
        const bounds = object.getBounds();
        Object.assign(image.style, {left: `${bounds.x + rect.left}px`, top: `${bounds.y + rect.top}px`,
          width: `${bounds.width}px`, height: `${bounds.height}px`});
      }
    }

    clearTransferPreview() {
      const preview = this.gesture?.transferPreview;
      if (!preview) return;
      for (const {object, renderable} of preview.entries) if (!object.destroyed) object.renderable = renderable;
      preview.container.remove();
      this.gesture.transferPreview = null;
    }

    transferTarget(event) {
      const element = document.elementFromPoint(event.clientX, event.clientY);
      if (!element) return null;
      const sheet = [...foundry.applications.instances.values()].filter(app => app.rendered
        && app.document?.documentName === "Cards" && app.element?.contains(element))
        .sort((first, second) => first.element.contains(second.element) ? 1 : -1)[0];
      if (sheet) return {destinationId: sheet.document.id};
      const row = element.closest('.cards-sidebar .directory-item[data-entry-id], [data-tab="cards"] .directory-item[data-entry-id]');
      if (row && game.cards.get(row.dataset.entryId)) return {destinationId: row.dataset.entryId};
      if (element !== canvas.app.view && !element.closest("#board")) return null;
      const global = new PIXI.Point();
      canvas.app.renderer.events.mapPositionToPoint(global, event.clientX, event.clientY);
      for (const object of [...(this.objects?.children ?? [])].reverse()) {
        if (this.selected.has(object.placement.id) || object.card.documentName !== "Cards") continue;
        const point = object.toLocal(global);
        if (Math.abs(point.x) <= object.cardWidth / 2 && Math.abs(point.y) <= object.cardHeight / 2) {
          return {targetId: object.placement.id};
        }
      }
      return null;
    }

    endGesture(event) {
      if (!this.gesture) return;
      if (this.gesture.drawFrom) {
        const {drawFrom: id, preview, x, y} = this.gesture;
        const data = {id, sceneId: canvas.scene.id, x: preview.x, y: preview.y};
        const moved = Math.hypot(preview.x - x, preview.y - y) > 2;
        this.cancelGesture(false);
        if (moved) requestCardOperation("draw", data).catch(report);
        return;
      }
      const objects = this.gesture.objects.map(({object, x, y}) => ({
        id: object.placement.id, x: object.x, y: object.y, moved: Math.hypot(object.x - x, object.y - y) > 2
      }));
      const sceneId = canvas.scene.id;
      const transfer = game.modules.get("advanced-drag-and-drop");
      if (event && objects.some(entry => entry.moved) && transfer?.active && transfer.api?.isTransferHeld?.()) {
        const target = this.transferTarget(event);
        this.cancelGesture();
        this.positionHUD();
        if (!target) {
          ui.notifications.warn(localize("PlayingCards.InvalidTransferTarget"));
          return;
        }
        requestCardOperation("transfer", {sceneId, ids: objects.map(entry => entry.id), ...target})
          .catch(error => { report(error); this.refresh().catch(report); });
        return;
      }
      this.cancelGesture(false);
      (async () => {
        for (const entry of objects) if (entry.moved) await requestCardOperation("move", {sceneId, ...entry});
      })().catch(error => { report(error); this.refresh().catch(report); });
    }

    listenForGesture() {
      document.addEventListener("pointermove", this.moveListener);
      document.addEventListener("pointerup", this.upListener, {once: true});
      document.addEventListener("pointercancel", this.cancelListener);
      document.defaultView.addEventListener("blur", this.cancelListener);
    }

    cancelGesture(restore = true) {
      this.clearTransferPreview();
      this.gesture?.preview?.destroy();
      if (restore) for (const {object, x, y} of this.gesture?.objects ?? []) object.position.set(x, y);
      this.gesture = null;
      document.removeEventListener("pointermove", this.moveListener);
      document.removeEventListener("pointerup", this.upListener);
      document.removeEventListener("pointercancel", this.cancelListener);
      document.defaultView.removeEventListener("blur", this.cancelListener);
    }

    openHUD(id) {
      this.closeHUD();
      const object = this.objects?.children.find(entry => entry.placement.id === id);
      if (!object) return;
      const hud = document.createElement("div");
      hud.className = "advanced-interface-card-hud";
      hud.dataset.cardId = id;
      hud.setAttribute("role", "toolbar");
      const buttons = document.createElement("div");
      buttons.className = "advanced-interface-card-hud-buttons";
      const elevation = document.createElement("input");
      elevation.type = "number";
      elevation.step = "any";
      elevation.value = String(object.placement.elevation ?? 0);
      elevation.dataset.tooltip = game.i18n.localize("DOCUMENT.FIELDS.elevation.label");
      elevation.addEventListener("change", () => {
        (async () => {
          for (const selected of [...this.selected]) {
            await requestCardOperation("elevation", {sceneId: canvas.scene.id, id: selected, elevation: Number(elevation.value)});
          }
        })().catch(report);
      });
      buttons.append(elevation);
      const cardStack = object.card.documentName === "Cards";
      const faceDown = cardStack ? object.placement.faceDown : object.card.face === null;
      const levels = game.user.isGM && canvas.scene.levels.size > 1 ? canvas.scene.levels.reverseSorted : [];
      const levelMenu = levels.length ? document.createElement("div") : null;
      let levelButton;
      if (levelMenu) {
        levelMenu.className = "advanced-interface-card-level-menu";
        levelMenu.id = `advanced-interface-card-level-menu-${id}`;
        levelMenu.setAttribute("role", "menu");
        levelMenu.hidden = true;
        const currentLevel = canvas.scene.levels.get(object.placement.level)
          ?? canvas.inferLevelFromElevation(object.placement.elevation ?? 0);
        for (const level of levels) {
          const option = document.createElement("button");
          option.type = "button";
          option.textContent = level.name;
          option.setAttribute("role", "menuitemradio");
          option.setAttribute("aria-checked", String(level.id === currentLevel?.id));
          option.addEventListener("click", () => {
            levelMenu.hidden = true;
            levelButton?.setAttribute("aria-expanded", "false");
            const selected = [...this.selected];
            (async () => {
              for (const id of selected) {
                await requestCardOperation("level", {sceneId: canvas.scene.id, id, levelId: level.id});
              }
            })().catch(report);
          });
          levelMenu.append(option);
        }
        levelMenu.addEventListener("keydown", event => {
          if (event.key !== "Escape") return;
          levelMenu.hidden = true;
          levelButton?.setAttribute("aria-expanded", "false");
          levelButton?.focus();
        });
      }
      const actions = [
        ["sort", "fa-bring-forward", null],
        [object.placement.locked ? "unlock" : "lock", object.placement.locked ? "fa-lock" : "fa-lock-open", object.placement.locked ? "Unlock" : "Lock"],
        ["settings", "fa-gear", "Settings"],
        ...(game.user.isGM ? [["hide", object.placement.hidden ? "fa-eye-slash" : "fa-eye", object.placement.hidden ? "ShowCard" : "HideCard"]] : []),
        ["remove", "fa-trash", "Remove"],
        ...(!cardStack ? [["info", "fa-circle-info", "ShowDescription"]] : []),
        ["flip", faceDown ? "fa-cards" : "fa-cards-blank", faceDown ? "TurnFaceUp" : "TurnFaceDown"],
        ...(cardStack && object.card.type !== "hand" ? [["shuffle", "fa-shuffle", "CARDS.ACTIONS.Shuffle"]] : []),
        ["rotateLeft", "fa-rotate-left", "RotateLeft"],
        ["rotateRight", "fa-rotate-right", "RotateRight"],
        ["reverse", "fa-rotate", "Reverse"],
        ...(levelMenu ? [["level", "fa-layer-group", "HUD.ChangeLevel"]] : [])
      ];
      for (const [action, icon, key] of actions) {
        const labelKey = key?.includes(".") ? key : key ? `ADVANCED_INTERFACE.PlayingCards.${key}` : "HUD.ToFrontOrBack";
        const button = createButton(document, `ui-control icon fa-solid ${icon}`, {
          label: game.i18n.localize(labelKey), context: "Card action",
          onClick: async () => {
            if (action === "level") {
              levelMenu.hidden = !levelMenu.hidden;
              button.setAttribute("aria-expanded", String(!levelMenu.hidden));
              return;
            }
            if (levelMenu) {
              levelMenu.hidden = true;
              levelButton?.setAttribute("aria-expanded", "false");
            }
            if (action === "settings") {
              object.card.sheet.render({force: true}).catch(report);
              return;
            }
            if (action === "info") {
              const description = cardDirectionDescription(object.card, object.placement);
              if (!hasCardDescription(description)) return;
              const content = await enrichCardDescription(object.card, description);
              await foundry.documents.ChatMessage.implementation.create({content});
              return;
            }
            if (action === "sort") {
              const order = cardSortOrder(placementsFor(canvas.scene), this.selected);
              if (order) for (const id of order.ids) await requestCardOperation(order.action, {sceneId: canvas.scene.id, id});
              return;
            }
            for (const selected of [...this.selected]) await requestCardOperation(action, {sceneId: canvas.scene.id, id: selected});
            const placement = placementsFor(canvas.scene).find(entry => entry.id === id);
            if (placement) this.refreshHUDState(object, placement);
          }
        });
        button.dataset.cardAction = action;
        if (action === "level") {
          levelButton = button;
          button.setAttribute("aria-expanded", "false");
          button.setAttribute("aria-haspopup", "menu");
          button.setAttribute("aria-controls", levelMenu.id);
        }
        const state = action === "flip" ? faceDown
          : action === "hide" ? object.placement.hidden : ["lock", "unlock"].includes(action) ? object.placement.locked : undefined;
        if (state !== undefined) button.setAttribute("aria-pressed", String(state));
        buttons.append(button);
      }
      hud.append(buttons);
      if (levelMenu) hud.append(levelMenu);
      document.body.append(hud);
      this.hud = hud;
      this.refreshHUDState(object);
      const coreControls = new Set(buttons.children);
      Hooks.callAll("renderAdvancedInterfaceCardHUD", this, buttons, object);
      buttons.append(...[...buttons.children].filter(control => !coreControls.has(control)));
      this.positionHUD();
      decorateIconButtons(hud);
    }

    refreshHUDState(object, placement = object.placement) {
      if (this.hud?.dataset.cardId !== placement.id) return;
      const rotation = cardPlacementRotation(object.card, placement);
      for (const [action, angle, key] of [
        ["rotateLeft", 270, "RotateLeft"], ["rotateRight", 90, "RotateRight"], ["reverse", 180, "Reverse"]
      ]) {
        const button = this.hud.querySelector(`[data-card-action="${action}"]`);
        if (!button) continue;
        const active = rotation === angle;
        button.setAttribute("aria-pressed", String(active));
        setButtonTooltip(button, localize(`PlayingCards.${active ? action === "reverse" ? "Forward" : "ReturnUpright" : key}`));
      }
      const flip = this.hud.querySelector('[data-card-action="flip"]');
      if (flip) {
        const faceDown = object.card.documentName === "Cards" ? !!placement.faceDown : object.card.face === null;
        flip.classList.toggle("fa-cards", faceDown);
        flip.classList.toggle("fa-cards-blank", !faceDown);
        flip.setAttribute("aria-pressed", String(faceDown));
        setButtonTooltip(flip, localize(`PlayingCards.${faceDown ? "TurnFaceUp" : "TurnFaceDown"}`));
      }
      const info = this.hud.querySelector('[data-card-action="info"]');
      if (info) info.disabled = !hasCardDescription(cardDirectionDescription(object.card, placement));
      decorateIconButtons(this.hud);
    }

    getHUDPosition(id) {
      if (this.hud?.dataset.cardId !== id) return;
      const {left, top} = this.hud.getBoundingClientRect();
      return {left: `${left}px`, top: `${top}px`};
    }

    positionHUD({animate = false} = {}) {
      if (!this.hud) return;
      const object = this.objects?.children.find(entry => entry.placement.id === this.hud.dataset.cardId);
      if (!object) return this.closeHUD();
      const previousTop = animate ? this.hud.getBoundingClientRect().top : undefined;
      this.hudAnimation?.cancel();
      this.hudAnimation = null;
      const zoom = canvas.stage.scale.x;
      const scale = zoom * (game.settings.get(MODULE_ID, "fixedHUDSize")
        ? Math.max(canvas.dimensions.uiScale, 1 / zoom) : canvas.dimensions.uiScale);
      this.hud.style.transform = `scale(${scale})`;
      const heldPosition = object.rotationHUDPosition ?? object.flipHUDPosition;
      if (heldPosition) {
        this.hud.style.left = heldPosition.left;
        this.hud.style.top = heldPosition.top;
        return;
      }
      const bounds = object.getBounds();
      const rect = canvas.app.view.getBoundingClientRect();
      const bottom = bounds.y + bounds.height;
      const width = this.hud.offsetWidth * scale;
      const height = this.hud.offsetHeight * scale;
      this.hud.style.left = `${Math.max(4, Math.min(innerWidth - width - 4, bounds.x + rect.left + bounds.width / 2 - width / 2))}px`;
      this.hud.style.top = `${Math.max(4, Math.min(innerHeight - height - 4, bottom + rect.top + 4 * scale))}px`;
      if (animate && Math.abs(parseFloat(this.hud.style.top) - previousTop) > 0.01
        && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const animation = this.hudAnimation = this.hud.animate([
          {top: `${previousTop}px`}, {top: this.hud.style.top}
        ], {duration: 250, easing: "ease-out"});
        animation.onfinish = () => {
          if (this.hudAnimation === animation) this.hudAnimation = null;
        };
      }
    }

    closeHUD() {
      this.hudAnimation?.cancel();
      this.hudAnimation = null;
      this.hud?.remove();
      this.hud = null;
    }
    _onClickLeft() { this.lastRightClick = null; this.selected.clear(); this.refreshSelection(); this.closeHUD(); }
    _onClickRight() { this._onClickLeft(); }
    _onDismissKey() { this._onClickLeft(); return true; }
    _onSelectAllKey() {
      for (const object of this.objects?.children ?? []) if ((object.card.parent ?? object.card).isOwner) this.selected.add(object.placement.id);
      this.refreshSelection();
      return true;
    }
    _onDeleteKey() {
      const sceneId = canvas.scene.id;
      Promise.all([...this.selected].map(id => requestCardOperation("remove", {sceneId, id}))).catch(report);
      return true;
    }
    _onDragLeftDrop(event) {
      const {origin, destination} = event.interactionData;
      if (!origin || !destination) return;
      this.selected.clear();
      for (const object of this.objects?.children ?? []) {
        if (!(object.card.parent ?? object.card).isOwner) continue;
        if (object.x >= Math.min(origin.x, destination.x) && object.x <= Math.max(origin.x, destination.x)
          && object.y >= Math.min(origin.y, destination.y) && object.y <= Math.max(origin.y, destination.y)) this.selected.add(object.placement.id);
      }
      this.refreshSelection();
    }
  }
  CONFIG.Canvas.layers.advancedCards = {group: "interface", layerClass: AdvancedCardLayer};
  Hooks.once("ready", () => queueMicrotask(() => {
    game.modules.get("advanced-drag-and-drop")?.api?.onTransferChange?.(() => canvas.advancedCards?.updateTransferPreview());
  }));
  Hooks.on("dropCanvasData", (_canvas, data) => {
    if (!["Card", "Cards"].includes(data.type)) return;
    const point = snapCanvasPoint(data, {shiftKey: game.keyboard.isModifierActive("SHIFT")});
    requestCardOperation("place", {uuid: data.uuid, sceneId: canvas.scene.id, levelId: canvas.level?.id, ...point})
      .then(() => canvas.advancedCards.activate()).catch(report);
    return false;
  });
  const refreshForScene = (scene, changes) => {
    if (scene !== canvas.scene || !hasRelevantChanges(changes, [`flags.${MODULE_ID}.cardPlacements`, "grid", "levels"])) return;
    canvas.advancedCards?.scheduleRefresh();
  };
  const refreshForCard = document => {
    const scene = canvas.scene;
    if (!scene) return;
    const stack = document.parent ?? document;
    if (!placementsFor(scene).some(placement => placement.uuid === document.uuid || placement.uuid === stack.uuid
      || (document.documentName === "Cards" && (placement.uuid.startsWith(`${document.uuid}.Card.`)
        || getCardDeck(fromUuidSync(placement.uuid)) === document)))) return;
    canvas.advancedCards?.scheduleRefresh();
  };
  Hooks.on("updateScene", refreshForScene);
  for (const event of ["createCard", "updateCard", "deleteCard", "updateCards", "deleteCards"]) {
    Hooks.on(event, refreshForCard);
  }
  Hooks.on("canvasPan", () => { canvas.advancedCards?.positionHUD(); canvas.advancedCards?.refreshSelection(); });
  document.addEventListener("pointerdown", event => {
    const layer = canvas.advancedCards;
    if (event.target.closest(".advanced-interface-card-hud")) {
      if (layer) layer.lastRightClick = null;
      return;
    }
    if (!event.target.closest("#board")) {
      if (layer) layer.lastRightClick = null;
      layer?.closeHUD();
    }
  });
  Object.assign(game.modules.get(MODULE_ID).api.cards, {
    place: (card, data = {}) => {
      const scene = game.scenes.get(data.sceneId ?? canvas.scene?.id);
      return requestCardOperation("place", {...data, sceneId: scene?.id,
        levelId: data.levelId ?? (scene === canvas.scene ? canvas.level?.id : scene?.initialLevel?.id), uuid: card.uuid});
    },
    action: (action, data) => requestCardOperation(action, {sceneId: canvas.scene?.id, ...data}),
    placements: (scene = canvas.scene) => placementsFor(scene)
  });
}