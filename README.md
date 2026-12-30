# ai-direction-kit

English | [日本語](README.ja.md)

A collection of Agent Skills for choosing, comparing, and marking up work so you can show AI agents exactly what you want. The tools work offline without external servers or extra packages.

![ai-direction-kit overview](assets/overview-en.png)

## Included Skills

| Skill | Use | Requirements |
|---|---|---|
| `compare-sheet` | Compare three or four options (images, SVGs, animated UI components, or audio) side by side in one `file://` HTML sheet. Put your preferences into words so you and the agent agree on a direction. | None (HTML template) |
| `visual-pin` | Mark up a still image or a single HTML or SVG work with pins and red circles. Get text feedback with coordinates (`%`) and element identifiers. Still images, `<svg>`, and `<canvas>` also support annotated PNG export. | Python 3.8 or later, standard library only |
| `vivid-palette` | Deterministically generate a vivid nine-color OKLCH palette that stays saturated even in the shadows and avoids black (`#000000` and other low-lightness colors) and neutral grays. Output as JSON, CSS variables, or HEX. | Node.js 22 or later, standard library only |

## Installation and Usage

Install skills individually with `npx skills`, or copy or symlink each folder (`skills/<skill-name>`) into `.agents/skills/` or `.claude/skills/`.

```bash
npx skills add suppaela2f/ai-direction-kit@compare-sheet
npx skills add suppaela2f/ai-direction-kit@visual-pin
npx skills add suppaela2f/ai-direction-kit@vivid-palette

cp -r skills/<skill-name> .agents/skills/
```

See `skills/<skill-name>/SKILL.md` for instructions and options. To run the tools directly, use the following scripts or, for `compare-sheet`, copy the template to create a comparison sheet:

- `skills/visual-pin/scripts/build_sheet.py`
- `skills/vivid-palette/scripts/vivid-palette.mjs`
- `skills/compare-sheet/assets/sheet-template.html`

## License

Released under the MIT License (`LICENSE`). Pull requests are not accepted.

## Acknowledgments

The workflow of opening a single HTML feedback sheet in a browser and pasting the feedback text back into a terminal-based agent was inspired by the “red-pen teacher” approach in Masao's article [Why an HTML “Red-Pen Teacher” Made It Easier to Get on the Same Page with AI Agents Than a Barrage of Questions](https://note.com/masa_wunder/n/nf942b6c4818e).
