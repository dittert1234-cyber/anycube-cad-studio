# Anycube AI Bridge

This branch adds a controlled browser-side bridge for the CAD workspace.

## Browser API

The authenticated CAD page exposes `window.anycube`:
- `getStatus()`: readiness, busy state, current parameter document and whether a model is built.
- `createPrimitive(parameters?)`: asks the existing OpenCascade worker to build the current primitive or a parameter override.
- `getScreenshot()`: returns a PNG data URL of the current Three.js viewport.

The bridge is installed while the CAD React workspace is mounted and removed on unmount. It does not expose arbitrary Python or JavaScript execution.

## Remote integration boundary

This browser API is the in-page control surface, not yet a remotely reachable MCP server. A future remote MCP gateway must authenticate the user, verify an active workspace session, relay only allow-listed commands to that user's browser session, and return bounded results. Never expose a service-role key, WaveSpeed secret, arbitrary code execution, or an unauthenticated websocket endpoint in the browser.

## First supported workflow

1. Read workspace status.
2. Submit a validated primitive parameter update.
3. Build through the existing OpenCascade worker.
4. Read the resulting status and viewport screenshot.

Complex multi-body CAD, arbitrary CadQuery source, export retrieval, object selection, and remote MCP transport are not included in this first bridge slice.
