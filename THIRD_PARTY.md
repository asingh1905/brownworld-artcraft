# Third-party apps and licenses

ArtCraft on BrownWorld hosts the **unmodified web releases** of these open-source apps from [storytold](https://github.com/storytold). No app source or binaries are committed to this repo; they are downloaded at deploy time from each project's GitHub Releases by `scripts/update_upstream_apps.sh`, and you can inspect the license files shipped inside each zip.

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

The host bridge uses the shared [`craft-web-host`](https://github.com/storytold/craft-libs/tree/main/crates/web-host) contract from `storytold/craft-libs` (MIT OR Apache-2.0).

Not included because no web release asset exists: **AniCraft** (latest release has no `anicraft-web-*.zip`); **AutoCraft** (no published release found at the time of writing). The updater only installs apps that ship an official `*-web-*.zip`.

If an upstream app changes its release asset name or removes web builds, update the `APPS` array in `scripts/update_upstream_apps.sh`.
