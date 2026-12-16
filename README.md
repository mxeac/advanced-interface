# Advanced Interface

Foundry VTT 14 module for the dnd5e system (verified with 6.0.6).

Install using this manifest URL:

https://github.com/mxeac/advanced-interface/releases/latest/download/module.json

In Color Settings, each color picker has a compact checkbox that overrides it with
your Player Color. Overrides are independent for each color and theme; unchecking
a box restores its saved picker color.

Sidebar tab buttons slide into place when a sidepanel closes.
Dragging a tab previews its new position by moving neighboring buttons aside;
when an open panel leaves a dock, neighboring buttons close the gap immediately.
Canceling the drag restores the previous layout.
Open panels reorder as their leading edge crosses a neighboring button, with a
small movement threshold to prevent jitter. Drag previews update once per frame
and use a faster transition than panel closing.
Open sidepanel headers and contents share the same movement timing so they stay
aligned while neighboring tabs move, and when a drag ends or is canceled.
Dragging an open tab away from the tab rows moves its panel with it and leaves
both floating when dropped. Dropping a closed tab away from the rows opens it as
a floating panel. Panels from the bottom row switch to the top-row
orientation when they leave the dock. Drag the tab back to a row to dock it;
floating positions are not retained after reloading.
Floating panels replace Show/Hide with Detach Window and Pin with Close.
The controls fade through on floating and docking, unless reduced motion is enabled.
Both return the tab button to its last dock position and close the floating panel;
Detach Window also opens the panel in a separate browser window.
The returning button fades in after neighboring dock buttons finish making room.

Sidebar popouts use the same content presentation as their corresponding panels.
The dock button can open a sidepanel even while its popout is open.
Different sidepanels can be detached at the same time. To return to the docked
panel, close its detached browser window; detached sidepanels have no reattach button.
Closing a detached sidepanel window cleans up its popout so it can be opened again.
Placeable names retain 8 pixels of space before their controls, like directory names.
Hovering over a truncated sidepanel name shows its full text in a tooltip.
Show/hide controls use an eye for the shown state and a crossed-out eye for the hidden state;
directory visibility controls retain their list icon.
The token HUD places Change Level after its common actions, before additional controls.
Token status icons start at the top of the token, with nine icons per row or more when the token is wider.
Horizontal and vertical spacing remains equal as rows expand.
Actor and Item Quick Navigation include permitted tokens from every floor of the viewed scene.
Their entries remain visible while changing floors within that scene.
Selecting one on another floor reveals that floor, then briefly pauses before panning to the token.
Selecting a token in the Placeables panel follows the same floor-then-pan workflow;
Shift-click retains the normal multi-selection behavior.
Actor Quick Navigation entries include token visibility controls, and token rows in
Placeables include a Quick Navigation toggle.
Sidepanels detached into a browser window automatically grow and shrink as their
contents change, including opening and closing folders. Their browser-window
width is kept at least wide enough for the panel and its scrollbar; height is
capped at the available screen space below the window, with scrolling for longer
contents. This requires a browser that permits popup-window resizing; embedded
browsers may ignore resize requests.
Transient scrollbars are suppressed while a growing window catches up with its
contents; scrollbars remain available when the contents exceed the screen limit.
An overflowing detached panel places its scrollbar beside the header rather
than narrowing its contents.
Automatic sizing preserves the panel's scroll position when folders expand or
collapse and when its controls change the contents.
Quick Navigation expand/collapse controls continue to target their current
browser window after detaching or reattaching a panel.
Clicking a Placeables group header or the calendar header toggles its contents,
just like Quick Navigation, Online/Offline, playlist, volume, and folder headers.
Expand/collapse icons do the same; other header controls retain their own actions.
The Time panel uses dnd5e's calendar increments, default increment, and localized
short labels.
