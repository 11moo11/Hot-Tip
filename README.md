# Hot Tip

Select text on any page and a small tooltip pops up above it with **Search** and **Copy**.

- **Search** looks the selection up with your **default search engine** (Settings → Search) and opens the result in
  **Glance**, so you get a quick peek without leaving the page. In a private window it uses your private-window engine.
- **Copy** puts the selected text on the clipboard.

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
| Debug mode | `debug` | off |
| Save the debug log to the Desktop | `logToFile` | on (needs debug) |

The look is in `hot-tip.css` (`#hot-tip-tooltip`), if you want to restyle it.

## Known limits

- Selections inside cross-origin iframes are not detected (the page's frame runs in another process).
- Glance must be enabled in Zen. If it isn't available, Search opens a normal tab (unless you turn that off).
- Zen opens links in a normal tab instead of Glance when the tab bar is hidden (e.g. compact/little windows); that is Zen's behaviour.

## Troubleshooting

Turn on **Debug mode**, reproduce the problem, and open the Browser Console (`Cmd+Shift+J`). The same log is saved
as `HotTip_log.txt` on your Desktop while debug is on.

## Releasing updates (for contributors)

Sine decides whether a mod needs updating by comparing the `updatedAt` date in `theme.json` with the installed
copy's (the `version` number isn't compared). **Don't put `updatedAt` in `theme.json`**: when it's missing, Sine uses
the repository's last-push time from the GitHub API, so every push is picked up. Sine checks once when the browser
starts, and a changed `.uc.js` only takes effect after a restart.
