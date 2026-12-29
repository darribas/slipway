# What works in slides with q2 2.0.55

Written by `node quarto/progress/check.mjs --record`; don't edit. The checks are in
[features.mjs](features.mjs). All of them pass with Quarto 1.

| Feature | Works |
|---|---|
| Title slide: title, subtitle, author, date | yes |
| Title slide background (`title-slide-attributes`) | no |
| Section title slides are centred vertically | no |
| Columns | yes |
| Incremental lists | yes |
| Pauses (`. . .`) | no |
| Fragment classes | yes |
| Footnotes and asides at the bottom of the slide | yes |
| Tabsets | yes |
| Callouts: icon beside the title, title once | no |
| Tables, with captions and cross-references | yes |
| Absolute positioning | yes |
| Includes | yes |
| Citations and bibliography | yes |
| Code: highlighting and line steps | yes |
| Maths | yes |
| Mermaid diagrams | yes |
| Slide backgrounds: colour, image, video | yes |
| Video from image syntax (`![](v.mp4)`) | no |
| Video shortcode | yes |
| `kbd` shortcode shows the key once | no |
| Theme variables and rules (SCSS) | yes |
| A theme can fill the page through a slide's class (Imago's `.dark`) | no |
| Lua filters | yes |
| Extensions (a shortcode from `_extensions/`) | yes |
| Footer and slide number | yes |
| Speaker notes view | no |
| Slide menu | no |
| Search | no |
| Zoom (alt-click) | no |
| Option `transition` | yes |
| Option `loop` | no |
| Option `auto-slide` | no |
| One self-contained file (`embed-resources`) | no |
| The default theme brings its font instead of fetching it | no |
