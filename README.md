# Hot Tip

Select text on any page and a small tooltip pops up above it with **Search** and **Copy**.

- **Search** runs the same "Search *engine* for ..." item you get when you right-click a selection, so it uses your
  **default search engine** and opens in **Glance**, exactly like Zen's own right-click search.
- **Copy** puts the selected text on the clipboard.
- **Pinned items**: add any other right-click action (Select All, Translate, Look Up, Print Selection, ...) to the
  tooltip. See below.

## Pinning right-click items

Three ways, all in the same list:

1. **Quick picks** on the settings page: Select All, Translate selection, Look Up, Print Selection, Search in a Private Window.
2. **Right-click a selection → "Pin to Hot Tip"**: lists the items available for that selection; tick one to pin it
   (tick again to unpin). This is the easiest way to find any item.
3. **Other items** on the settings page: type menu item ids, comma-separated (e.g. `context-cut, context-viewpartialsource-selection`).

How it works: the tooltip makes the page fire a real context-menu event on your selection, runs the chosen item while
Firefox sets the menu up, and cancels the menu so nothing flashes on screen. An item that isn't available for the
current selection shows "Unavailable" on its button.

## Install

Install through [Sine](https://github.com/CosmoCreeper/Sine) by adding this repository, `11moo11/Hot-Tip`, as a mod.
Restart Zen after installing.

## Settings

Open the mod's settings on the Sine mods page. Changes apply instantly. Every setting is also a pref in
`about:config` under `zen.hottip.*`.

| Setting | Pref | Default |
| --- | --- | --- |
| Show the tooltip when text is selected | `enabled` | on |
| Show the Copy button | `showCopy` | on |
| Minimum selection length (characters) | `minLength` | 2 |
| Maximum selection length (characters) | `maxLength` | 500 |
| Open in a new tab if Glance is unavailable | `fallbackToTab` | on |
| Quick pins (Select All, Translate, Look Up, Print, Private search) | `pinSelectAll`, `pinTranslate`, `pinLookUp`, `pinPrint`, `pinPrivateSearch` | off |
| Other pinned item ids | `zen.hottip-pins.ids` (its own namespace) | empty |
| Debug mode | `debug` | off |
| Save the debug log to the Desktop | `logToFile` | on (needs debug) |

The look is in `hot-tip.css` (`#hot-tip-tooltip`), if you want to restyle it.

## Known limits

- Selections inside cross-origin iframes are not detected (the page's frame runs in another process).
- Search needs Zen's Glance-for-search behaviour (Zen setting for right-click search in Glance). If running the menu item
  fails, the mod falls back to building the search URL itself and calling Glance, then to a normal tab (unless you turn that off).
- Pinned items run through the page's context menu, so a page that blocks right-click (`contextmenu` preventDefault) blocks them too.
- Zen opens links in a normal tab instead of Glance when the tab bar is hidden (e.g. compact/little windows); that is Zen's behaviour.

## Troubleshooting

Turn on **Debug mode**, reproduce the problem, and open the Browser Console (`Cmd+Shift+J`). The same log is saved
as `HotTip_log.txt` on your Desktop while debug is on.

## Releasing updates (for contributors)

Sine decides whether a mod needs updating by comparing the `updatedAt` date in `theme.json` with the installed
copy's (the `version` number isn't compared). **Don't put `updatedAt` in `theme.json`**: when it's missing, Sine uses
the repository's last-push time from the GitHub API, so every push is picked up. Sine checks once when the browser
starts, and a changed `.uc.js` only takes effect after a restart.
