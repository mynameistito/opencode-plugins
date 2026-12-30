# @mynameistito/opencode-force-input

## 1.1.24

### Patch Changes

- 33b8297: Update Force Input to the OpenCode 2.7.0 plugin API.

## 1.1.23

### Patch Changes

- de66349: Update the OpenCode plugin SDK to 2.6.4 and align the terminal UI peers with OpenTUI 0.9.19 and Solid 1.9.21.

## 1.1.22

### Patch Changes

- e94273b: Update the OpenCode plugin SDK to 2.6.3 while retaining the existing OpenTUI peer versions.

## 1.1.21

### Patch Changes

- 95f5a43: Update workspace tooling and OpenTUI dependencies
- 81fa8f8: Update @opencode/plugin to 2.2.5
- f7e83a8: Update @opencode/plugin to 2.2.0

## 1.1.20

### Patch Changes

- 1a911f2: Update @opencode/plugin to 2.1.4

## 1.1.19

### Patch Changes

- 621c51b: Use OpenCode 2.1.3 theme tokens in the prompt hint

## 1.1.18

### Patch Changes

- 1ddd965: Use the OpenTUI-compatible solid-js 1.9.12 version.

## 1.1.17

### Patch Changes

- a92f44e: Mount footer UI through OpenTUI's renderer and register force-submit bindings once during setup

## 1.1.16

### Patch Changes

- 3a4dc61: Update @opencode/plugin to 2.1.2

## 1.1.15

### Patch Changes

- 31a1271: Update @opencode/plugin to 2.1.1

## 1.1.14

### Patch Changes

- 8c5fd87: Update @opencode/plugin to 2.0.31
- 930a4ae: bump all pkgs

## 1.1.13

### Patch Changes

- 1b48b49: Update @opencode/plugin to 2.0.29

## 1.1.12

### Patch Changes

- 495780e: Update @opencode/plugin to 2.0.27

## 1.1.11

### Patch Changes

- 7a8ae96: Update @opencode/plugin to 2.0.26

## 1.1.10

### Patch Changes

- 20eef87: Update @opencode/plugin to 2.0.23

## 1.1.9

### Patch Changes

- fbf09c1: Update @opencode/plugin to 2.0.22

## 1.1.8

### Patch Changes

- 8b86d65: chore: Migrate to @opencode/plugin@2.0.21

## 1.1.7

### Patch Changes

- 07b8ceb: Add complete TSDoc coverage to the force-input package
- 1d8ac74: Refresh shared workspace tooling used to validate the plugin
- 369b015: chore: Migrate to @opencode/plugin@2.0.18
- f9deb00: Updated @opencode/plugin to 2.0.20
- de6ca28: Updated @opencode/plugin to 2.0.19

## 1.1.6

### Patch Changes

- c5e8d3d: Update package.json metadata and added tsconfig.json schema's
- 88c6991: Document shell-specific commands for clearing cached plugin packages before reinstalling.

## 1.1.5

### Patch Changes

- 169339d: Align solid-js with @opentui/solid's peer dependency to fix npm installs for both plugins.

## 1.1.4

### Patch Changes

- e85beb5: chore: Migrate to @opencode/plugin@2.0.16

## 1.1.3

### Patch Changes

- a75eb61: - Update workspace dependencies and fix the force-input test lint error
  - @opencode/plugin@2.0.14
- 42f2da3: Align force-input tests and TypeScript settings with the repository's Ultracite checks.

## 1.1.2

### Patch Changes

- 2cd6cb3: chore: Migrate to @opencode/plugin@2.0.11
- 091e12f: Align the plugin with the shared TypeScript workspace tooling.

## 1.1.1

### Patch Changes

- e35ef83: Updated @opencode/plugin to 2.0.10
- 15f375e: chore: Migrate to @opencode/plugin@2.08
- 968dd53: Centralize shared OpenTUI, Solid, Effect, and OpenCode plugin dependency versions in the workspace Bun catalog.
- 5b9f242: Migrate package tests to Vitest.

## 1.1.0

### Minor Changes

- d550b82: Add a state-aware composer hint for Enter and Ctrl+Enter, enabled by default and disableable with the hint plugin option.

## 1.0.8

### Patch Changes

- 968da7f: Remount force-submit keymap layers with the prompt footer so Ctrl+Enter remains active across TUI context changes.
- 8e00db7: Declare OpenTUI and Solid runtime peers required by the lifecycle-owned keymap component.

## 1.0.7

### Patch Changes

- d3d2086: Register the force-submit keymap layer within the TUI provider context.

## 1.0.6

### Patch Changes

- 464d128: Register force-submit bindings once during setup

## 1.0.5

### Patch Changes

- f3dcc21: Remove unused Node type dependency.

## 1.0.4

### Patch Changes

- 63d2765: Move force-input plugin entrypoint to src/index.ts

## 1.0.3

### Patch Changes

- d5930f1: Complete npm metadata and improve package discoverability keywords.

## 1.0.2

### Patch Changes

- ff8c6ae: chore: update ultracite
- 2e79adf: Share TypeScript compiler settings across the workspace and include root scripts in the workspace typecheck.

## 1.0.1

### Patch Changes

- 9e04b8d: Fix Ultracite diagnostics across plugin and release scripts
- c723818: Expose `opencode-force-input` only as a TUI plugin so it no longer appears as a server plugin.

## 1.0.0-beta.6

### Patch Changes

- 06f1453: Register the v2 Ctrl+Enter keymap from the prompt footer so it remains active when the sidebar is hidden.

## 1.0.0-beta.5

### Patch Changes

- 4083b95: Register force-submit even when the sidebar is hidden.

## 1.0.0-beta.4

### Patch Changes

- 1143b86: Make the force-submit keymap active while the prompt is focused.

## 1.0.0-beta.3

### Patch Changes

- e008560: Register the force-submit keymap inside the v2 TUI provider lifecycle.

## 1.0.0-beta.2

### Patch Changes

- 5428987: Activate the v2 keymap bindings for the force-submit commands.

## 1.0.0-beta.1

### Patch Changes

- b513182: Fix the OpenCode v2 package manifest so the server and TUI plugin entrypoints load correctly.

## 1.0.0-beta.0

### Major Changes

- 035c229: Add the OpenCode v2-compatible plugin implementation for the beta release line.

## 0.1.2

### Patch Changes

- ac696f4: bumped pkgs

## 0.1.1

### Patch Changes

- fc3a978: add changeset, add release pipeline
