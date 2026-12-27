# Anycube build123d prototype

This is an isolated proof of concept. It does not replace the current
Replicad/OpenCascade.js browser engine and does not change the main app.

## What it tests

- A Python service using build123d (OpenCascade-based).
- One or multiple independently positioned solids in one model.
- STEP and STL export.
- A validated JSON request instead of executing AI-generated Python.

Supported prototype parts: `box`, `cylinder`, and `sphere`.
All dimensions and positions are in millimetres. Parts are separate solids
inside a compound; this first test does not fuse touching parts.

## Run locally

Use a Python environment supported by build123d, then:

```bash
python -m pip install -r requirements-build123d.txt
uvicorn build123d_service:app --host 127.0.0.1 --port 8000
```

Check `http://127.0.0.1:8000/health`.

## Example request

POST this JSON to `http://127.0.0.1:8000/model`:

```json
{
  "schema": "anycube.build123d",
  "version": 1,
  "name": "Comic hero blockout",
  "units": "mm",
  "parts": [
    {"id": "head", "kind": "sphere", "position": [0, 0, 48], "dimensions": [22, 22, 22]},
    {"id": "torso", "kind": "box", "position": [0, 0, 20], "dimensions": [24, 14, 34]},
    {"id": "left_arm", "kind": "cylinder", "position": [-18, 0, 22], "dimensions": [8, 8, 28]},
    {"id": "right_arm", "kind": "cylinder", "position": [18, 0, 22], "dimensions": [8, 8, 28]}
  ]
}
```

The response contains Base64-encoded `step` and `stl` files. Decode these
in the client and load the STL for preview; preserve STEP for CAD exchange.

## Important limitations

- This is a technical integration test, not yet a full organic character modeller.
- No fillets, threads, holes, lofts, sweeps, mesh sculpting, or image-to-CAD yet.
- The API must be deployed as a separate Python service before a browser app can call it.
- Do not expose this prototype publicly without authentication, request limits,
  file-size limits, and a restricted CORS origin.
- Never execute arbitrary Python code returned by an AI model.
