# FlyEnv Markdown renderer

The renderer and its plugins come from `src/render/util/markdown` in FlyEnv at `e19d13e1104f303faae0b9c634b6c69188bb6996`. The sources were converted to JavaScript with Node's `stripTypeScriptTypes` and local imports use explicit `.mjs` extensions. See the [FlyEnv license](LICENSE).

The image plugin keeps URL schemes and percent encoding intact so FlyADE can resolve project-relative images through its file preview API.
