# Vecode integration notes

The upstream Vecode JavaScript source and its Minc frontend design skill are preserved in this folder under their original MIT license.

PONYX3 currently applies an adapted set of design-quality instructions from the Vecode design skill to the Open Vibe Coding agent through `src/integrations/vecode/design-guidelines.ts`.

The original plugin registry (`js/plugins.js`) is retained as a reference. Its file-injection runtime has not been copied into the Open Vibe project model because Open Vibe uses a typed project/session tool architecture; a direct unreviewed copy would create a second, disconnected file mutation system. Port each plugin into typed modules and tests before exposing it as an executable Tools control.
