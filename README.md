# Advanced Interface

Foundry VTT 14 module for the dnd5e system (verified with 6.0.6).

Install using this manifest URL:

https://github.com/mxeac/advanced-interface/releases/latest/download/module.json

## Targeted updates

Card document hooks refresh the canvas only when the affected card or stack has
a placement in the viewed scene. Scene updates refresh cards only for placement,
grid, or level changes. Related hook requests are combined into one refresh per
animation frame; unrelated changes do not interrupt card gestures or animations.
Actor navigation updates are also combined per frame, and unrelated actor/token
updates skip the module's navigation refresh. Initial renders and canvas changes
still rebuild the required navigation groups.

Directory create-button overlays use `fa-plus`, inset 1 pixel from the top and right.

## Card sheets

Stack sheets use the Settings tab label to match stock Foundry.
The Cards tab uses the `fa-cards-blank` icon.
The Settings content starts 16 pixels below the line beneath the tabs.
Their description toolbar collapses controls into Format only when the expanded
controls no longer fit, retaining Foundry's collapse priorities and editor actions.
Stock sheets and the chat editor keep their existing toolbar behavior.

The Cards tab uses stock-style column headings, compact 48-pixel rows, bold
left-aligned names, and an icon-only Add control. The Drawn column shows Recall
for drawn cards when the user can manage the deck, without a redundant checkbox.
Recall uses `fa-arrow-rotate-left` in the list, gallery, and context menu.
Other viewers see a read-only status checkbox instead.
Search, sorting, card actions, and gallery mode remain available.
The search bar has 16 pixels of spacing above and below it.
The first card row sits 8 pixels below the column header, without an additional top margin.
The card list sits 8 pixels above the bottom controls, without an additional bottom margin.
Face controls use compact stacked carets centered beneath their heading.
The Face and Drawn columns are 56 pixels wide; Type, Suit, and Value each have a 56-pixel minimum.
Type, Suit, and Value headings and cells are centered for consistent visual spacing.
The sort/thumbnail column is 56 pixels wide, with the sort button centered over the thumbnails.
The deck's controls column is 56 pixels wide, with the Add button and edit/delete pair centered.
The Deal Cards dialog places hand/pile choices alongside Deal To and sizes their
checkboxes to match Facedown, without changing the choice labels or dealing behavior.
Its draw modes are labeled Deal from top, Deal from bottom, and Deal randomly.

## Card HUD extensions

Canvas card selection outlines use the thickness of a Medium (one-grid-space) token
regardless of card size, and the same theme-specific active/hover colors as token
selection outlines, including configured player colors.
Outline inner corners match the card HUD buttons' 4-pixel radius and HUD scaling;
outer corners include the outline thickness so both edges remain rounded.
The Flip button uses `fa-cards` to turn cards face up and `fa-cards-blank` to turn them face down.
Its tooltip describes the next action: Turn Face Up or Turn Face Down.
Flipping fades out while squeezing the card image edge-on over 250 ms, swaps its
face while transparent, then fades in while expanding over 250 ms (500 ms total).
There is no midpoint pause. The outline and HUD stay still, and reduced motion
skips the animation.
Left, Right, and Reverse immediately set their orientation; clicking the currently
active orientation returns the card to top-up.
Active orientation controls show Return Upright in their tooltips.
Rotation changes animate along the shortest turn at 250 ms per quarter turn
(500 ms for a half turn), unless reduced motion is enabled.
Rapid orientation changes continue from the current visual angle and angular velocity.
Canvas updates retain existing card containers, sprites, and outlines, preserving
ongoing animations when their targets have not changed.
Turning from left to right uses the clockwise half turn.
Reverse turns clockwise from top-up to top-down, and counterclockwise from
top-down back to top-up.
During rotation the card HUD stays in its starting position and only repositions
once the card stops rotating.
When moving up or down afterward, the HUD eases into place over 250 ms,
unless reduced motion is enabled.
At rest, the card HUD uses the same 4 HUD-scaled pixel edge spacing as the token HUD.

Other modules can add card HUD controls with the `renderAdvancedInterfaceCardHUD` hook:

```js
Hooks.on("renderAdvancedInterfaceCardHUD", (layer, buttons, cardObject) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ui-control icon fa-solid fa-star";
  button.dataset.tooltip = "My Card Action";
  buttons.append(button);
});
```

Hook-added controls are placed after the built-in card HUD controls.
