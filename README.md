# Advanced Interface

Reworks Foundry Virtual Tabletop's sidebar, canvas controls, card tools, and supporting interface for the dnd5e system.

## Requirements

- Foundry Virtual Tabletop 14
- dnd5e 6.0.6 or later

## Installation

Use this manifest URL in Foundry's module installer:

https://github.com/mxeac/advanced-interface/releases/latest/download/module.json

Enable **Advanced Interface** in the world and reload the world.

## Features

### Sidebar Workspace

The Foundry sidebar becomes a flexible multi-panel workspace.

- Open multiple sidebar panels at once.
- Reorder, hide, show, pin, and unpin sidebar tabs.
- Position panels on the left, center, or right.
- Float panels and move them independently.
- Keep each panel and its tab together when overlapping other panels.
- Open supported panels in detached windows.
- Preserve docked panel positions and visibility per user.
- Right-click a card header with an Options button to open its menu instead of cycling the panel's pin and visibility.
- Drop documents or folders in their matching directories, including onto the header of a bottom-docked directory to move them to the root.
- Preview folder and document drop positions without changing Foundry's sorting behavior.
- Scroll a directory by dragging near or beyond its edges.
- Reset the entire sidebar layout from the Settings panel.

Additional panels provide notifications, player controls, world time, volume controls, scene controls, and placeables.

### Interface Panels

The module adds focused controls for commonly used interface tasks:

- Search and navigate actor and item directories.
- View actors that can be controlled on the current scene.
- Switch Quick Navigation between alphabetical and manual sorting; drag entries in manual mode to save a personal, scene-specific order.
- Sort the Online and Offline player groups alphabetically or drag players into a personal manual order.
- Open the primary party sheet directly from the interface.
- Activate, deactivate, or stop viewing scenes from their entries.
- Clear captured notifications from the Notifications panel.
- Mute, unmute, and adjust playlist volume.
- Move world time forward or backward and set an exact calendar date.
- Keep selected placeable layers visible while working on another layer.

Notification pips can be configured to pulse for a custom duration.

### Playing Cards

Truncated text shows its full contents in a tooltip. In dnd5e, the deck's Cards tab supports searching, image previews on hover, expandable card attributes, and editing through row controls or the right-click menu. Direction controls animate cards between forward and reverse. Drawn cards have a recall button. Deck actions and card creation are available at the bottom of the Cards tab.

- Set the available card types and suits in each deck's Details tab. Card type selections are stored as module flags, separate from Foundry's document types.
- Card sheets have a play/edit toggle and save changes automatically. The card header includes an optional Title separate from the card's main name. Click their front image to preview it in play mode or choose an image in edit mode. Their Description tab includes unidentified and chat descriptions; the Front tab provides forward and reverse descriptions, and the Back tab has a back description. Card and deck descriptions use a feather button to open an item-style editor, then save to return to the sheet.
- Card stacks use the same play/edit toggle and automatic saving. Click a stack's image to preview it in play mode or choose an image in edit mode. A deck's image is also its shared card-back image, including for cards drawn into a hand or pile.
- The GM can mark cards unidentified and set an unidentified name. For players and chat, unidentified cards show only their unidentified description; this controls presentation, not access to underlying document data.
- Shuffling a deck randomizes each available card's forward or reversed direction. Deck and canvas direction changes stay synchronized, while sideways canvas rotations remain independent. The canvas card HUD can post the appropriate front or back description to chat; sideways cards and empty descriptions have a disabled information button.
- Deck, hand, pile, and card windows use the dnd5e visual theme when that system is active.
- In dnd5e, card windows use the item sheet's width and size their height to the active tab.
- Use the dnd5e-style deal dialog with top, bottom, and random draw modes.
- Configure Player Hand shortcuts from player cards, including floating cards.
- Place individual cards on the active canvas.
- Flip, rotate, reverse, lock, hide, recall, and remove canvas cards.
- Lay out a grid, triangle, or circle of cards from a source stack.
- Assign a scene's default destination pile for canvas cards.
- Use an **Allocate Card** region behavior to route placed cards to a specific pile.

Canvas cards use their own dimensions when set, otherwise their source deck's defaults (or their current stack's defaults when they have no source deck). They preserve image proportions and animate face changes and rotations while retaining their selection and HUD controls.

### Canvas and Scene Controls

- Show a theme-matched backdrop when no scene is being viewed.
- Use a fixed-size zoom control for scene navigation.
- Toggle a fixed HUD and token control size.
- Keep canvas HUDs positioned below tokens and status effects.
- Cycle scene-control tools with an expanded wall, drawing, or region type column.
- Temporarily deactivate a scene-control tool without changing the active control group.
- Toggle wall, drawing, lighting, sound, region, note, and card-layer visibility by right-clicking their layer tab.
- Keep configured grid snapping behavior available from the scene controls.

### Token and HUD Improvements

- Configure token ring colors and player-color overrides.
- Adjust token resource-bar opacity.
- Display readable foreground colors on token HUD resource bars.
- Reposition and wrap token HUD controls consistently.
- Add a quick-navigation toggle to token HUDs.
- Add an artwork rotation offset to token configuration.
- Keep token rings above token artwork when configured.
- Add door controls sized consistently with the interface.

Token resource bars remain visible at normal opacity while their token is hovered.

### Chat and Combat

- Jump to the newest chat message quickly.
- Preserve popouts and detached interface panels.
- Improve chat formatting controls and message actions.
- Hide or show combatants through tracker context menus.
- Keep animated initiative changes visible.
- Add compact combat and encounter controls that remain consistent with the sidebar layout.

### Calendar and Time

Advanced Interface includes a fixed-calendar presentation for dnd5e-compatible world calendars.

- Display the current date and time in the interface.
- Advance or reverse time.
- Open the calendar.
- Change to an exact date, hour, and minute.
- Protect the world from invalid or unrepresentable calendar dates.

### Client Customization

The following settings are stored per client or per user, depending on the setting:

- Dark- and light-theme interface colors
- Active and hover colors
- Token ring colors
- Optional player-color use
- Token resource-bar opacity
- Notification pip pulsing
- Sidebar order, position, pinning, and visibility
- Fixed HUD and door-control sizes
- Scene-control layer display

## Permissions

Most interface, layout, and visual settings apply only to the current client or user. Users must still have the normal Foundry ownership and permissions required to edit documents, cards, tokens, scenes, region behaviors, and other world data. Canvas card operations and deck recall require an active GM; scene-wide card layouts require GM access.
