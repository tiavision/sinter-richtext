# Vendored for development

- `sinter-markdown/`: `@tiaforge-ui/sinter-markdown` as on [sinter's](https://github.com/tiaforge/sinter) main at
  commit 8995aa5, for the `lines` of its parser's tokens, which `<rt-visual>` needs and 0.25.0 does not have. Not in
  the published package. Once a sinter release has it, depend on that version in `package.json` (and name it in
  `peerDependencies`), and delete this folder.
