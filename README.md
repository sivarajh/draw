# Draw

**Live: https://sivarajh.github.io/draw/**

A drawing tool for diagrams and flowcharts. Name your diagram, build it from
flowchart shapes and connectors, and download it as a PNG, an SVG, or an
editable `.json` file.

No build step and no dependencies — open `index.html` in a browser.

```
git clone <this repo> && cd draw
open index.html          # or: python3 -m http.server && visit localhost:8000
```

## What it does

**Shapes** — process, start/end, decision, input/output, database, document,
preparation, ellipse, rectangle, note, and plain text labels. Click to drop one
at its default size, or drag to size it as you place it.

**Connectors** — hover any shape to reveal its four connection ports, then drag
from a port to another shape. Connectors bind to the shapes they touch and
follow them when the shapes move or resize. Routing can be elbow, straight, or
curved, with arrowheads on either end, and each connector can carry a label.

**Editing** — select, multi-select (shift-click or marquee), move, resize from
any of eight handles, duplicate, reorder, and delete. Full undo/redo history.
Double-click anything to label it. Freehand pen for annotation.

**Animation** — set connectors flowing to show direction of travel, and press
**Play** (or `A`) to walk the diagram through: each shape lights up in turn and a
token travels the links between them, following the flow from its start shapes.
Speed is adjustable, and the walkthrough is part of what you download.

**Canvas** — grid with optional snapping, pan (hold space or drag with the
middle button), zoom (ctrl+scroll, or the zoom bar), and fit-to-screen.

**Naming and saving** — the name in the title bar names the file you download.
Work is kept in the browser's local storage, so a reload picks up where you left
off.

## Downloading

| Format | Use it for |
| ------ | ---------- |
| **PNG** | Sharing and embedding. Rendered at 2× for crisp text. |
| **SVG** | Vector output for print, docs, or further editing elsewhere. |
| **Animated SVG** | The walkthrough and the flowing links, as a self-contained vector file that loops in any browser. No JavaScript — plain SMIL, so it animates wherever SVG does. |
| **Animated video** | A `.webm` recording of one loop, for slides and chat apps that will not animate an SVG. |
| **JSON** | Reopening the diagram here later — the editable source. |

Exports are cropped to the diagram's contents with a small margin, on a white or
transparent background (your choice in the side panel). Open a `.json` again
with the folder button, or by dropping the file onto the canvas.

Shapes are described once as SVG path data and rendered through `Path2D` on
canvas and as `<path>` elements in the SVG export, so the exported file matches
what is on screen.

## Keyboard

| Key | Action |
| --- | ------ |
| `V` `C` `X` `P` | Select · connector · text · pen |
| `R` `T` `D` `I` `B` `M` `H` `O` `K` `N` | Process · start/end · decision · input/output · database · document · preparation · ellipse · rectangle · note |
| `Enter` / double-click | Edit the label of the selected item |
| `Esc` | Finish editing, clear the selection |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / redo |
| `Ctrl+A` · `Ctrl+D` · `Ctrl+C`/`V` | Select all · duplicate · copy/paste |
| `Del` | Delete selection (and any connectors attached to it) |
| Arrows / `Shift`+arrows | Nudge by 1px / by one grid step |
| `Ctrl+S` | Download the editable `.json` |
| `A` | Play / stop the walkthrough |
| `G` | Toggle the grid |
| Hold `Space` | Pan · `Ctrl`+scroll to zoom · `Ctrl+0` for 100% |

## Files

| File | Contents |
| ---- | -------- |
| `index.html` | Page structure — toolbar, canvas, side panel |
| `styles.css` | All styling |
| `app.js` | Geometry, rendering, interaction, and export |
| `.github/workflows/deploy.yml` | Publishes the site to GitHub Pages |

## Deployment

Every push runs a sanity check on the three site files; pushes to the default
branch also publish them to GitHub Pages. There is nothing to build — the
workflow copies `index.html`, `styles.css`, and `app.js` into the artifact and
deploys it. You can also trigger a deploy by hand from the Actions tab
(*Deploy to GitHub Pages* → *Run workflow*).

The workflow asks GitHub to enable Pages on first run. If your account
disallows that, set **Settings → Pages → Source** to **GitHub Actions** once and
re-run the job.

