# Bridgecode app: design guide

Read this before changing anything people see in the app, and update it once a change is built and seen running. It is provisional: it covers the mark and the whites. The setup popup and Settings > Engine are not settled yet.

## Who it is for

People who direct coding agents for hours at a time, in a dense, dark-first Windows desktop app. What Bridgecode adds should look like part of the app around it.

## The mark

The Π span: an arch, a wider deck and two pillars, drawn from whole pixels. `apps/web/src/bridgecodeMark.ts` holds its shape and `BridgecodeMark` draws it in the current text colour.

- **The gray mark means "this is Bridgecode itself".** The owner approved it at start-up and beside Bridgecode's own activity in a thread, and asked for it wherever Bridgecode speaks or has a place of its own. Use it instead of a generic icon, in the same gray as the icons and text around it. In a menu it brightens when selected, like its neighbours.
- **The bright mark is only for the app's name**, in the title bar. It has 85% opacity there, because a solid shape looks brighter than thin letters of the same colour, and it is centred on the word.
- **At start-up** it stands alone at 40% opacity, with no plate.
- **As the app's icon** it is white on a black plate, takes 66% of the width and is centred, with every edge on a whole pixel. `node scripts/generate-bridgecode-icons.mjs` writes every icon file, including 24 px for the Windows taskbar.

## Colour

- One white in the dark theme: `neutral-100` (`#f5f5f5`), for the sidebar, the app's name and thread titles.
- `#fbfbf9` belongs to the icon files and the start-up mark.

## Seeing a change without an installer

`node scripts/dev-runner.ts dev --home-dir <empty folder> --no-seed` runs the app from source with its own data. Its header is blue; the released app's is black. Look at both themes.

## Seen running

2026-12-23, from source: Settings with Engine at rest and selected, dark and light; the title bar, dark and light; the icon at 16 to 128 px. The new icon on an installed app's desktop and taskbar has not been seen yet.
