import {MODULE_ID, getInterfaceTheme, themeColorKey} from "./helper.mjs";

const outlines = new WeakMap();
const visibleTokenOverlays = new Set();
const HIGHLIGHT_THICKNESS = 4;
const BAR_WIDTH = 12;
const BAR_GAP = 2;
const BAR_KEYS = ["bar1", "bar2"];
let selectionRingTicker = null;

// document.bar1/bar2 are derived once and stay empty if the actor data wasn't ready then, so resolve them live.
function getBarData(token, key) {
  return token.document.getBarAttribute(key);
}

function getVisibleBars(token) {
  return BAR_KEYS.filter(key => getBarData(token, key)?.max);
}

// Canvas units per HUD CSS pixel, accounting for HUD scaling.
function getHUDUnit() {
  const element = canvas.tokens?.hud?.element;
  if ( element?.isConnected && element.offsetWidth ) {
    return element.getBoundingClientRect().width / element.offsetWidth / canvas.stage.scale.x;
  }
  const scale = canvas.dimensions.uiScale;
  return game.settings.get(MODULE_ID, "fixedHUDSize") ? Math.max(scale, 1 / canvas.stage.scale.x) : scale;
}

export function getTokenBarMetrics(token) {
  const {width, height} = token.document.getSize();
  const outerRadius = getHighlightRadius(width, height);
  // Side-mounted bars leave the HUD directly below the ring.
  return {hudOffset: (outerRadius - height / 2) / getHUDUnit()};
}

export function getTokenBarColor(token, index, data) {
  const fraction = Math.clamp(Number(data.value), 0, data.max) / data.max;
  const colors = token._getBarColors(index, data);
  return Color.mix(colors.empty, colors.full, fraction);
}

// Ring width, bar width, and bar gaps are defined for a 1-grid-space token and scale linearly with token size.
function getTokenSizeFactor(width, height) {
  return Math.max(width, height) / canvas.dimensions.size;
}

function getHighlightWidth(width, height) {
  return HIGHLIGHT_THICKNESS * getTokenSizeFactor(width, height) * canvas.dimensions.uiScale;
}

// The ring's outer edge is aligned to this radius.
function getHighlightRadius(width, height) {
  const radius = Math.max(width, height) / 2;
  // A regular hexagon's apothem is sqrt(3)/2 of its circumradius.
  return canvas.grid.isHexagonal ? radius * Math.sqrt(3) / 2 : radius;
}

function getEffectOutline(texture) {
  let outline = outlines.get(texture);
  if ( outline ) return outline;
  const sprite = new PIXI.Sprite(texture);
  let image;
  try {
    image = canvas.app.renderer.extract.canvas(sprite);
  } finally {
    sprite.destroy();
  }
  const mask = document.createElement("canvas");
  mask.width = mask.height = 72;
  const context = mask.getContext("2d");
  for ( let y = -6; y <= 6; y++ ) {
    for ( let x = -6; x <= 6; x++ ) {
      if ( x * x + y * y <= 36 ) context.drawImage(image, 6 + x, 6 + y, 60, 60);
    }
  }
  context.globalCompositeOperation = "destination-out";
  context.drawImage(image, 6, 6, 60, 60);
  context.globalCompositeOperation = "source-in";
  context.fillStyle = "#000000";
  context.fillRect(0, 0, 72, 72);
  outline = PIXI.Texture.from(mask);
  outlines.set(texture, outline);
  return outline;
}

function syncVisibleTokenOverlays() {
  for (const token of visibleTokenOverlays) {
    const ring = token._selectionRing;
    const position = token.mesh?.position;
    if (!ring || ring.destroyed || !position) {
      visibleTokenOverlays.delete(token);
      continue;
    }
    if (ring.position.x !== position.x || ring.position.y !== position.y) {
      ring.position.copyFrom(position);
    }
    const overlay = token._selectionRingOverlay;
    if (overlay?.parent === token) {
      const x = position.x - token.x;
      const y = position.y - token.y;
      if (overlay.position.x !== x || overlay.position.y !== y) overlay.position.set(x, y);
    }
    token._syncBarsPosition();
  }
}

export function registerTokenEffects() {
  Hooks.on("canvasReady", () => {
    const ticker = canvas.app?.ticker;
    if (!ticker || ticker === selectionRingTicker) return;
    selectionRingTicker?.remove(syncVisibleTokenOverlays);
    selectionRingTicker = ticker;
    // Run after normal-priority movement animations, but before canvas rendering.
    ticker.add(syncVisibleTokenOverlays, undefined, PIXI.UPDATE_PRIORITY.LOW + 1);
  });
  Hooks.on("canvasTearDown", () => {
    selectionRingTicker?.remove(syncVisibleTokenOverlays);
    selectionRingTicker = null;
    visibleTokenOverlays.clear();
  });

  const Base = CONFIG.Token.objectClass;
  CONFIG.Token.objectClass = class AdvancedInterfaceToken extends Base {
    _refreshSize() {
      super._refreshSize();
      this._refreshNameplate();
      this._syncSelectionRing();
    }

    _refreshPosition() {
      super._refreshPosition();
      this._syncSelectionRing();
    }

    _refreshElevation() {
      super._refreshElevation();
      this._syncSelectionRing();
    }

    _refreshNameplate() {
      super._refreshNameplate();
      const {width, height} = this.document.getSize();
      const scale = canvas.dimensions.uiScale;
      const ringTop = height / 2 - getHighlightRadius(width, height);
      this.nameplate.anchor.set(0.5, 1);
      this.nameplate.position.set(width / 2, ringTop - 2 * scale);
    }

    _refreshBorder() {
      this.border.clear();
      this._syncSelectionRing();
    }

    // Keep the ring in the primary group just below its token mesh.
    _syncSelectionRing() {
      const primary = canvas.primary;
      if (!primary || !this.mesh || !this.border) return;
      if (this._selectionRing?.destroyed) this._selectionRing = null;
      this._selectionRing ??= new PIXI.Graphics();
      const ring = this._selectionRing;
      const added = ring.parent !== primary;
      if (added) primary.addChild(ring);

      this._selectionRingOverlay ??= new PIXI.Graphics();
      const overlay = this._selectionRingOverlay;
      const overlayAdded = overlay.parent !== this;
      if (overlayAdded) this.addChild(overlay);

      const {width, height} = this.document.getSize();
      const radius = getHighlightRadius(width, height);
      const lineWidth = getHighlightWidth(width, height);
      if (ring._highlightRadius !== radius || ring._highlightLineWidth !== lineWidth) {
        ring.clear().lineStyle({
          width: lineWidth,
          color: 0xFFFFFF, alpha: 1, alignment: 0
        }).drawCircle(0, 0, radius);
        ring._highlightRadius = radius;
        ring._highlightLineWidth = lineWidth;
      }
      if (overlay._highlightRadius !== radius || overlay._highlightLineWidth !== lineWidth) {
        overlay.clear().lineStyle({
          width: lineWidth,
          color: 0xFFFFFF, alpha: 1, alignment: 0
        }).drawCircle(0, 0, radius);
        overlay._highlightRadius = radius;
        overlay._highlightLineWidth = lineWidth;
      }

      const position = this.mesh.position;
      if (ring.position.x !== position.x || ring.position.y !== position.y) {
        ring.position.copyFrom(position);
      }
      const overlayX = position.x - this.x;
      const overlayY = position.y - this.y;
      if (overlay.position.x !== overlayX || overlay.position.y !== overlayY) {
        overlay.position.set(overlayX, overlayY);
      }
      this._syncBarsPosition();

      const elevation = this.mesh.elevation ?? this.document.elevation ?? 0;
      const sortLayer = this.mesh.sortLayer ?? primary.constructor.SORT_LAYERS.TOKENS;
      const sort = this.mesh.sort ?? this.document.sort ?? 0;
      const zIndex = (this.mesh.zIndex ?? this.zIndex ?? 0) - 0.5;
      const sortChanged = added || ring.elevation !== elevation || ring.sortLayer !== sortLayer
        || ring.sort !== sort || ring.zIndex !== zIndex;
      if (sortChanged) {
        ring.elevation = elevation;
        ring.sortLayer = sortLayer;
        ring.sort = sort;
        ring.zIndex = zIndex;
        primary.sortDirty = true;
      }

      if (ring.alpha !== 1) ring.alpha = 1;
      if (ring.tint !== this.border.tint) ring.tint = this.border.tint;
      if (overlay.alpha !== 0.35) overlay.alpha = 0.35;
      if (overlay.tint !== this.border.tint) overlay.tint = this.border.tint;
      if (overlay.eventMode !== "none") overlay.eventMode = "none";
      if (overlay.zIndex !== Infinity) {
        overlay.zIndex = Infinity;
        this.sortDirty = true;
      }
      const visible = !!this._selectionRingVisible;
      if (ring.visible !== visible) ring.visible = visible;
      if (overlay.visible !== visible) overlay.visible = visible;
      if (visible || this.bars?.visible) visibleTokenOverlays.add(this);
      else visibleTokenOverlays.delete(this);
      if (ring.eventMode !== "none") ring.eventMode = "none";
    }

    _syncBarsPosition() {
      if (!this.bars || !this.mesh) return;
      const {width, height} = this.document.getSize();
      // Hex token centers can differ from their bounding-box centers.
      const x = this.mesh.position.x - this.x - width / 2;
      const y = this.mesh.position.y - this.y - height / 2;
      if (this.bars.position.x !== x || this.bars.position.y !== y) this.bars.position.set(x, y);
    }

    drawBars() {
      if ( !this.actor ) return;
      BAR_KEYS.forEach((key, index) => {
        const bar = this.bars[key];
        const data = getBarData(this, key);
        if ( !data?.max ) {
          bar.clear();
          return bar.visible = false;
        }
        this._drawBar(index, bar, data);
        bar.visible = true;
      });
    }

    _drawBar(index, bar, data) {
      this._syncBarsPosition();
      const value = Number(data.value);
      const pct = Math.clamp(value, 0, data.max) / data.max;
      const {width, height} = this.document.getSize();
      const scale = canvas.dimensions.uiScale;
      const color = getTokenBarColor(this, index, data);
      const outerRadius = getHighlightRadius(width, height);
      const sizeFactor = getTokenSizeFactor(width, height);
      const barWidth = BAR_WIDTH * sizeFactor * scale;
      const gap = BAR_GAP * sizeFactor * scale;
      const slot = getVisibleBars(this).indexOf(BAR_KEYS[index]);
      const barHeight = outerRadius * 2;
      const fillHeight = barHeight * pct;

      bar.clear();
      bar.beginFill(0x000000, 0.5).drawRect(0, 0, barWidth, barHeight);
      bar.beginFill(color, 1.0).drawRect(0, barHeight - fillHeight, barWidth, fillHeight);
      bar.endFill();
      bar.position.set(width / 2 + outerRadius + gap + slot * (barWidth + gap),
        height / 2 - outerRadius);
    }

    // Preserve Foundry's per-token display rules across depth and sort refreshes.
    _refreshBarsVisibility() {
      this.bars.visible = !!this.actor && !this.document.isSecret && this._canViewMode(this.document.displayBars);
      this.bars.alpha = this.hover ? 1 : game.settings.get(MODULE_ID, "displayBarsOpacity");
    }

    _refreshVisibility() {
      super._refreshVisibility();
      this._refreshBarsVisibility();
    }

    _refreshState() {
      super._refreshState();
      this._refreshBarsVisibility();
      this.border.zIndex = Infinity;
      this.bars.zIndex = Infinity;
      this._selectionRingVisible = this.border.visible;
      this.border.visible = false;
      const colorKey = this.hover || !this.controlled ? "tokenRingHoverColor" : "tokenRingActiveColor";
      this.border.tint = Number(game.settings.get(MODULE_ID, themeColorKey(colorKey, getInterfaceTheme())));
      this.zIndex = this.isPreview ? 3 : this.hover ? 2 : this.controlled ? 1 : 0;
      this.mesh.zIndex = this.zIndex;
      this.effects.alpha = this.document.alpha;
      this._syncSelectionRing();
    }

    _destroy(options) {
      visibleTokenOverlays.delete(this);
      if (this._selectionRingOverlay && !this._selectionRingOverlay.destroyed) {
        this._selectionRingOverlay.parent?.removeChild(this._selectionRingOverlay);
        this._selectionRingOverlay.destroy();
      }
      this._selectionRingOverlay = null;
      if (this._selectionRing && !this._selectionRing.destroyed) {
        this._selectionRing.parent?.removeChild(this._selectionRing);
        this._selectionRing.destroy();
      }
      this._selectionRing = null;
      super._destroy(options);
    }

    _refreshMesh() {
      super._refreshMesh();
      this.effects.alpha = this.document.alpha;
    }

    _refreshEffects() {
      super._refreshEffects();
      this.effects.alpha = this.document.alpha;
      const bg = this.effects.bg.clear();
      const s = canvas.dimensions.uiScale;
      for ( const effect of this.effects.children ) {
        if ( effect === bg || effect === this.effects.overlay ) continue;
        const texture = getEffectOutline(effect.texture);
        const matrix = new PIXI.Matrix().scale(24 * s / texture.width, 24 * s / texture.height)
          .translate(effect.x - 2 * s, effect.y - 2 * s);
        bg.beginTextureFill({ texture, matrix, alpha: 0.4 })
          .drawRect(effect.x - 2 * s, effect.y - 2 * s, 24 * s, 24 * s).endFill();
      }
    }
  };
}
