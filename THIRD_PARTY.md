# Third-party apps, logos and licenses

ArtCraft on BrownWorld hosts the **unmodified web releases** of these open-source apps from [storytold](https://github.com/storytold). No app binaries/source are stored in this repo; they are downloaded from GitHub Releases by `scripts/update_upstream_apps.sh`. License files ship inside each release zip.

| App | Upstream | Web release asset | License |
| --- | --- | --- | --- |
| PdfCraft | [storytold/pdfcraft](https://github.com/storytold/pdfcraft) | `pdfcraft-web-*.zip` | MIT OR Apache-2.0 |
| WordCraft | [storytold/wordcraft](https://github.com/storytold/wordcraft) | `wordcraft-web-*.zip` | MIT OR Apache-2.0 |
| GridCraft | [storytold/gridcraft](https://github.com/storytold/gridcraft) | `gridcraft-web-*.zip` | MIT OR Apache-2.0 |
| DeckCraft | [storytold/deckcraft](https://github.com/storytold/deckcraft) | `deckcraft-web-*.zip` | MIT OR Apache-2.0 |
| PhotoCraft | [storytold/photocraft](https://github.com/storytold/photocraft) | `photocraft-web-*.zip` | MIT OR Apache-2.0 |
| VectorCraft | [storytold/vectorcraft](https://github.com/storytold/vectorcraft) | `vectorcraft-web-*.zip` | MIT OR Apache-2.0 |
| LightCraft | [storytold/lightcraft](https://github.com/storytold/lightcraft) | `lightcraft-web-*.zip` | MIT OR Apache-2.0 |
| DesignCraft | [storytold/designcraft](https://github.com/storytold/designcraft) | `designcraft-web-*.zip` | MIT OR Apache-2.0 |
| FigCraft | [storytold/figcraft](https://github.com/storytold/figcraft) | `figcraft-web-*.zip` | MIT OR Apache-2.0 |
| EffectCraft | [storytold/effectcraft](https://github.com/storytold/effectcraft) | `effectcraft-web-*.zip` | MIT OR Apache-2.0 |
| FilmCraft | [storytold/filmcraft](https://github.com/storytold/filmcraft) | `filmcraft-web-*.zip` | MIT OR Apache-2.0 |
| SoundCraft | [storytold/soundcraft](https://github.com/storytold/soundcraft) | `soundcraft-web-*.zip` | MIT OR Apache-2.0 |
| CADCraft | [storytold/cadcraft](https://github.com/storytold/cadcraft) | `cadcraft-web-*.zip` | MIT OR Apache-2.0 |

Not included because no official web asset exists in the latest release: **AniCraft** (no `anicraft-web-*.zip`), **AutoCraft** (no published release found).

## Official app logos (`public/app-icons/`)

Fetched from upstream repository icon assets and normalized to 128px PNG or SVG for the host cards. Source paths:

- `pdfcraft.png` ← `storytold/pdfcraft: assets/app-icon/pdfcraft-1024.png`
- `wordcraft.png` ← `storytold/wordcraft: assets/app-icon/wordcraft-1024.png`
- `gridcraft.png` ← `storytold/gridcraft: assets/app-icon/gridcraft-1024.png`
- `deckcraft.png` ← `storytold/deckcraft: assets/app-icon/deckcraft-1024.png`
- `photocraft.png` ← `storytold/photocraft: assets/app-icon/photocraft-1024.png`
- `vectorcraft.png` ← `storytold/vectorcraft: assets/app-icon/vectorcraft-1024.png`
- `lightcraft.png` ← `storytold/lightcraft: assets/app-icon/lightcraft-1024.png`
- `designcraft.png` ← `storytold/designcraft: assets/app-icon/designcraft-1024.png`
- `figcraft.png` ← `storytold/figcraft: assets/app-icon/figcraft-1024.png`
- `cadcraft.png` ← `storytold/cadcraft: assets/app-icon/cadcraft-1024.png`
- `effectcraft.svg` ← `storytold/effectcraft: apps/effectcraft-web/web/favicon.svg`
- `filmcraft.png` ← `storytold/filmcraft: assets/app-icon/filmcraft` / web favicon (normalized)
- `soundcraft.svg` ← `storytold/soundcraft: assets/app-icon/icon.svg`

Upstream app icons are part of those MIT/Apache-2.0 projects and are used for identification of the unmodified hosted apps. The host bridge contract is [`storytold/craft-libs` `craft-web-host`](https://github.com/storytold/craft-libs/tree/main/crates/web-host) (MIT OR Apache-2.0).

## Host code

The host page (HTML/CSS/JS), Express server, OAuth/session/Drive bridge, streaming upload queue, updater scripts and tests are original code by Anshuman Singh (MIT, see [LICENSE](../LICENSE)).
