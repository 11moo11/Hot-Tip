# Hot Tip

Select text on any page and a small tooltip pops up above it with your **Hot Tips**: **Search** and **Copy** by default,
plus any other right-click action you add.

- **Search** runs the same "Search *engine* for ..." item you get when you right-click a selection, so it uses your
  **default search engine** and opens in **Glance**, exactly like Zen's own right-click search.
- **Copy** puts the selected text on the clipboard.
- **Other Hot Tips**: add any other right-click action (Select All, Translate, Look Up, Print Selection, ...). See below.

## Hot Tips (the tooltip buttons)

Everything is on the mod's settings page (Sine → Hot Tip); the right-click menu itself is never changed.

- **Checkboxes**: Search and Copy (both on by default), Select All, Translate selection, Look Up, Print Selection, Search in a Private Window,
  Cut, Paste, View Selection Source, Take Screenshot.
- **Any other item**: type its id in the "Any other right-click item" box, comma-separated. Common ids:

  | Item | id |
  | --- | --- |
  | Select All | `context-selectall` |
  | Cut / Paste | `context-cut` / `context-paste` |
  | Translate Selection | `context-translate-selection` |
  | Look Up | `context-look-up` |
  | Print Selection | `context-print-selection` |
  | View Selection Source | `context-viewpartialsource-selection` |
  | Search in a Private Window | `context-searchselect-private` |
  | Take Screenshot | `context-take-screenshot` |
  | Bookmark This Page | `context-bookmarkpage` |
  | Save Page As | `context-savepage` |

  Any other item works too: Firefox's `browser-context.js` lists every menu item id. The button label is made from the id.

How it works: the tooltip makes the page fire a real context-menu event on your selection, runs the chosen item while
Firefox sets the menu up, and cancels the menu so nothing flashes on screen. An item that isn't available for the
current selection shows "Unavailable" on its button.

## Converters and totals

When the selection contains money, a measurement or several numbers, small chips appear next to your Hot Tips. Click a
chip to copy its value. If the selection has none of these, no chip appears at all.

- **Money** is recognised from a symbol or code: `$25`, `€30,50`, `£1,200.50`, `25 EUR`, `100 euros`, `$5m`, `$2.5k`,
  `C$40`, `A$40`. It converts into the currency set in **Convert money into** (default **Auto**: the currency of your
  system's region). A bare `$` means US dollars. Nothing shows if the amount is already in your currency.
- **Several amounts of money in one currency are added up.** Select a whole checkout summary and you get a `Σ £67.80` chip
  with the total, plus a second chip with that total converted (`≈ $84.75`). If the amounts are already in your currency you
  only get the total. The selection can include labels and other text; only the amounts are used.
- **Different currencies are never added together.** Adding them would be a guess, and it would double count a price that is
  shown twice (`£67.80 ($84.75)`). Instead each currency is handled on its own: its own total (if it has two or more
  amounts) and its own conversion, up to three currencies.
- **A list of numbers is added up** (`Σ 50.5`): a column of figures, or numbers separated by spaces, commas or `+`. The
  selection has to be just numbers. Anything with words or brackets is left alone, so a rating with its review count
  (`4.9 (9)`), `4.9 out of 5`, `page 3 of 12` or `100 - 25` give no total. Times, dates and numbers stuck to words
  (`A4`, `5th`) are ignored too, and one number on its own gives nothing.
- **Measurements** cover length, weight, volume, speed and temperature (`5 km`, `6'2"`, `12 lbs`, `250 mL`, `60 mph`,
  `72°F`). They convert into **Convert measurements into**: Auto (imperial for the US, Liberia and Myanmar, metric
  elsewhere), Metric or Imperial. Nothing shows if the value is already in that system. Only the first measurement is used.
- If a selection has both, whichever comes first wins; money amounts and measurements are never mixed into one total.
- Each has its own on/off checkbox in the **Converters** section (money and money totals, measurements, number sums). If
  you turn them all off, nothing is looked up.
- **Privacy:** measurements and sums are worked out on your machine. For money, the mod downloads a table of exchange
  rates from [open.er-api.com](https://open.er-api.com/) the first time you select an amount and then reuses it for 6
  hours. The request contains nothing about your selection (not the text, not even the currency): it is the same download
  for everyone.

## Choosing and ordering the Hot Tips

The **Hot Tips** part of the settings page is one editor:

- **On the tooltip**: the buttons you have now, left to right. Drag a handle to reorder (or focus it and use the up and
  down arrow keys), and use **x** to remove one.
- **Add a button**: click one to add it to the end.
- **Other right-click item**: type its id (see the list above) and press Add.

The editor is drawn by a second small script, `hot-tip-settings.uc.js`, that Sine runs inside its settings page. If it
does not run for any reason, plain checkboxes and text boxes show up instead and do the same job.

## Keyboard selection

Selecting or extending text with the keyboard (shift+arrows, ctrl+shift+arrows, shift+home/end...) keeps the tooltip
hidden while you do it. It appears about a quarter of a second after you let go of the last modifier key, and goes
away again as soon as you extend the selection further. Ctrl/Cmd+A shows it straight away.

## Summon key and toggle key

By default the tooltip appears whenever you select text. Two settings under **When it appears** change that:

- **Summon key**: hold this while selecting to show the tooltip, e.g. `alt`, `ctrl+shift` or `cmd`. Leave it empty to
  always show it. A plain key works too (`z`, `space`), but modifiers are safer since a plain key also types into the page.
- **Toggle key**: **tap** it (press and let go, with nothing else in between) to turn Hot Tip off or on. It defaults to
  **Same as summon**; type a different key or combo to use a separate one.
  - Tooltip showing: the tap turns Hot Tip **off**. Selecting text shows nothing until you tap again.
  - Off: the tap turns it **on**, and shows the tooltip if text is still selected.
  - On, text selected but no tooltip (say you just closed Glance): the tap brings it back, whatever the length limits.
  - On, nothing selected: the tap turns it off.

  Turning it off is silent; turning it on with nothing selected shows a short "Hot Tip on" note. The off state is shared by all windows and survives a restart.
  Holding the summon key to select is not a tap, and neither is Cmd+C or Alt+Tab. A plain key typed into a text box is
  ignored.
  If the summon key is empty and the toggle key is left as "Same as summon", there is no toggle key, so set one.
  On Windows, tapping Alt by itself can also open the menu bar; choose another key if that gets in the way.

## Install

Install through [Sine](https://github.com/CosmoCreeper/Sine) by adding this repository, `11moo11/Hot-Tip`, as a mod.
Restart Zen after installing.

## Settings

Open the mod's settings on the Sine mods page. Changes apply instantly. Every setting is also a pref in
`about:config` under `zen.hottip.*`.

| Setting | Pref | Default |
| --- | --- | --- |
| Convert money (and total several amounts) / convert measurements / add up several numbers | `convertMoney`, `convertUnits`, `sumNumbers` | on |
| Convert money into | `zen.hottip-text.targetCurrency` (its own namespace) | Auto |
| Convert measurements into | `unitSystem` | Auto (0 = Auto, 1 = Metric, 2 = Imperial) |
| Summon key | `zen.hottip-text.holdKey` (its own namespace) | empty = always show |
| Toggle key | `zen.hottip-text.recallKey` (its own namespace) | Same as summon |
| Minimum selection length (characters) | `minLength` | 2 |
| Maximum selection length (characters) | `maxLength` | 500 |
| Open in a new tab if Glance is unavailable | `fallbackToTab` | on |
| Hot Tips: Search, Copy | `pinSearch`, `pinCopy` | on |
| Hot Tips: Select All, Translate, Look Up, Print, Private search, Cut, Paste, View Source, Screenshot | `pinSelectAll`, `pinTranslate`, `pinLookUp`, `pinPrint`, `pinPrivateSearch`, `pinCut`, `pinPaste`, `pinViewSource`, `pinScreenshot` | off |
| Order of the Hot Tips | `zen.hottip-pins.order` (its own namespace; set by dragging in the editor) | empty (usual order) |
| Other pinned item ids | `zen.hottip-pins.ids` (its own namespace) | empty |
| Debug mode | `debug` | off |
| Save the debug log to the Desktop | `logToFile` | on (needs debug) |

The look is in `hot-tip.css` (`#hot-tip-tooltip`), if you want to restyle it.

## Known limits

- Currency conversion needs an internet connection; if the rate lookup fails, the chip is simply left out.
- Selections inside cross-origin iframes are not detected (the page's frame runs in another process).
- Search needs Zen's Glance-for-search behaviour (Zen setting for right-click search in Glance). If running the menu item
  fails, the mod falls back to building the search URL itself and calling Glance, then to a normal tab (unless you turn that off).
- Pinned items run through the page's context menu, so a page that blocks right-click (`contextmenu` preventDefault) blocks them too.
- Zen opens links in a normal tab instead of Glance when the tab bar is hidden (e.g. compact/little windows); that is Zen's behaviour.

## Troubleshooting

Turn on **Debug mode**, reproduce the problem, and open the Browser Console (`Cmd+Shift+J`). The same log is saved
as `HotTip_log.txt` on your Desktop while debug is on.

## Releasing updates (for contributors)

Mods installed from GitHub through Sine update like this (read from Sine's source, `src/core/manager.sys.mjs`):

1. **Only when Zen starts** (or when you press the check-for-updates button on Sine's settings page), Sine downloads
   `theme.json` from the repo's `main` branch and compares its **`updatedAt`** with the installed copy's. It updates only
   if the repo's is **newer**. The `version` number is not compared.
2. If `theme.json` has no `updatedAt`, Sine fills it in from GitHub's repo `updated_at`. **That field does not change when you
   push commits** (it only moves on things like repo settings changes; `pushed_at` is the one that tracks pushes), so a mod
   without its own `updatedAt` is never offered an update. This repo's `updated_at` stayed frozen on the day of the first
   push while `pushed_at` kept moving.
3. After an update that touches a script (`.uc.js`), Sine shows a toast; the new code runs after a restart.

So every release must move `updatedAt` forward, as a full UTC timestamp (not just a date, so two releases on the same day
both count):

```bash
python3 scripts/release.py --version 0.6.0   # stamps updatedAt and sets the version
node tests/release.test.js                   # fails if code changed without a new updatedAt
git add -A && git commit -m "..." && git push origin HEAD:main
```

Troubleshooting a mod that "doesn't update": check that auto-updates are on in Sine's settings, that the mod's own
auto-update toggle isn't off, that the mod is enabled, then restart Zen (or press check for updates). Reinstalling always
works because it downloads the repo fresh, but it should never be necessary.
