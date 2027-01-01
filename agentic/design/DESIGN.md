# Bridgecode app: design guide

Read this before changing anything people see in the app, and update it once a change is built and seen running. It covers the mark, the whites, the setup popup, Settings > Engine, Engine in the message box and the Bridgecode Pixel theme.

## Who it is for

People who direct coding agents for hours at a time, in a dense, dark-first Windows desktop app. What Bridgecode adds should look like part of the app around it.

## The mark

The Π span: an arch, a wider deck and two pillars, drawn from whole pixels. `apps/web/src/bridgecodeMark.ts` holds its shape and `BridgecodeMark` draws it in the current text colour.

- **The gray mark means "this is Bridgecode itself".** The owner approved it at start-up and beside Bridgecode's own activity in a thread, and asked for it wherever Bridgecode speaks or has a place of its own. Use it instead of a generic icon, in the same gray as the icons and text around it. In a menu it brightens when selected, like its neighbours.
- **The bright mark is only for the app's name**, in the title bar. It has 85% opacity there, because a solid shape looks brighter than thin letters of the same colour, and it is centred on the word.
- **In the message box it says whether the engine is here.** Beside the model, lit means installed and dim means not installed. Like the model, it never hides; in a narrow box it keeps only the mark.
- **At start-up** it stands alone at 40% opacity, with no plate.
- **As the app's icon** it is white on a black plate, takes 66% of the width and is centred, with every edge on a whole pixel. `node scripts/generate-bridgecode-icons.mjs` writes every icon file, including 24 px for the Windows taskbar.

## Colour

- One white in the dark theme: `neutral-100` (`#f5f5f5`), for the sidebar, the app's name and thread titles.
- `#fbfbf9` belongs to the icon files and the start-up mark.

## Bridgecode's own screens

They use the app's own parts (`apps/web/src/components/ui`), font and theme colours. Bridgecode adds the gray mark and its words, never a second look. The one exception is the Bridgecode Pixel theme, which the user chooses and which dresses the whole app.

- **The setup popup asks one thing per step**: install, edition, Cheap, council. Cheap and the council start off. It keeps one size from the countdown to the end, so nothing moves under the pointer. Each option says in one line what it changes.
- **Buttons sit at the right**, the main one last, with a gap between them. Only "Skip the rest" is at the left.
- **Settings > Engine is a settings page like the others**: the project menu at the top, one row per choice, its control at the right.
- **One main action at a time.** Install shows where nothing is installed, Apply once a choice changed, Update when the app brings another version. Repair stays beside the engine's health.
- **Engine in the message box is the model menu with other contents**, never a menu inside a menu. The left column holds Engine, Edition, Cheap and Council; the middle holds their options; the right holds the roles. Opening a role puts the models in the middle and their reasoning at the right. Nothing is written before Install or Apply, and closing the menu forgets what was not applied.
- **A model the user chose is marked as theirs** and is one click from the recommended one. The note about it shows while choosing and goes once applied.
- **Never show raw data.** Say what it means; put the engine's own notes behind Details.

## Bridgecode Pixel

The look of the mark for the whole app, in black and white, dark and light. Its colours are a normal theme in `packages/shared/src/themePalettes.ts`; its shapes and type are in `apps/web/src/bridgecodePixel.css`, and no component knows about it.

- One pixel is 2px. Corners lose two or three whole pixels instead of curving.
- What floats has a full line around it and a hard shadow. Panels are solid, whatever the transparency setting.
- Geist Pixel is for reading and Jersey 15 for titles. Code keeps its own font, and a font the user picks wins.
- Colour is left for meaning: warnings, errors, links, changes and the providers' logos.

## Seeing a change without an installer

`node scripts/dev-runner.ts dev --home-dir <empty folder> --no-seed` runs the app from source with its own data. Its header is blue; the released app's is black. Look at both themes. Add `--auto-bootstrap-project-from-cwd=false`, and set `BRIDGECODE_PACKAGE_ROOT` to the full path of `apps/desktop/resources/bridgecode`, to install the engine for real in a throwaway project.

## Seen running

2026-12-31, from source: Engine in the message box installed and not installed, at 1280 and 420 px: Cheap on, a model chosen for a role and applied, back to the recommended one, removed and installed again. Bridgecode Pixel in dark and light: the message box, a reply with a list, a table and code, Settings > Appearance and the setup popup. The council chosen but not applied. Not seen: an open task when removing from this menu, and the theme in the packaged app.

2026-12-23, from source: every popup step, in dark, and in light from the packaged app; Settings > Engine for all projects and for one, in dark, and for one in light; a choice applied for real.

2026-12-23, from source: Settings with Engine at rest and selected, dark and light; the title bar, dark and light; the icon at 16 to 128 px. The new icon on an installed app's desktop and taskbar has not been seen yet.
