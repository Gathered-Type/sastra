---
paths:
  - "components/**"
  - "app/**/*.tsx"
  - "app/globals.css"
description: "Build interactive UI from UI SDK through the components/ui wrappers"
---

# UI SDK

Follow `AGENTS.md` → "UI components (UI SDK)" and the `ui-sdk` skill.

- Read `node_modules/@ui-sdk/react/docs/llms.txt`, then the page for each
  component you use. The installed docs match the pinned version.
- Feature code imports `@/components/ui/*`. Only `components/ui/*` imports
  `@ui-sdk/react/<component>`. Add a missing wrapper before using a new
  component.
- Do not hand-roll a listbox, menu, dialog, tabs, switch, slider, radio group,
  toolbar, tree, combobox, or disclosure. Do not add another headless library.
- Popups render in the top layer with no Portal or Positioner. Watch for nested
  `<form>` elements when a dialog holds a form.
- Style with `data-slot` and state attributes; animate with
  `data-starting-style` and `data-ending-style`.
- Every control has an accessible name. Mark destructive, paying, and sending
  controls with `data-agent-confirm`.
