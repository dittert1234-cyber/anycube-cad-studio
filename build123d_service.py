"""Isolated build123d prototype API for Anycube CAD Studio.

This service accepts a small, validated assembly description and returns
STEP/STL files. It deliberately does not execute AI-generated Python code.
"""
from __future__ import annotations

import base64
import os
import tempfile
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, model_validator

from build123d import Box, Compound, Cylinder, Sphere, Pos, export_step, export_stl

app = FastAPI(title="Anycube build123d Prototype", version="0.1.0")

allowed_origins = os.getenv("ANYCUBE_ALLOWED_ORIGINS", "*").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class Part(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    kind: Literal["box", "cylinder", "sphere"]
    position: tuple[float, float, float] = (0, 0, 0)
    # Box: X/Y/Z dimensions. Cylinder: diameter in X, height in Z.
    # Sphere: diameter in X/Y/Z; all three values must match.
    dimensions: tuple[float, float, float] | None = None

    @model_validator(mode="after")
    def check_dimensions(self):
        if self.dimensions is None:
            raise ValueError("dimensions are required")
        if any(value <= 0 for value in self.dimensions):
            raise ValueError("all dimensions must be greater than zero")
        if self.kind == "sphere" and not (
            abs(self.dimensions[0] - self.dimensions[1]) < 1e-6
            and abs(self.dimensions[1] - self.dimensions[2]) < 1e-6
        ):
            raise ValueError("sphere dimensions must be equal (diameter, diameter, diameter)")
        return self


class ModelRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    schema_name: Literal["anycube.build123d"] = Field(default="anycube.build123d", alias="schema")
    version: Literal[1] = 1
    name: str = Field(default="Anycube model", max_length=120)
    units: Literal["mm"] = "mm"
    parts: list[Part] = Field(min_length=1, max_length=100)


def make_part(part: Part):
    x, y, z = part.dimensions
    if part.kind == "box":
        shape = Box(x, y, z)
    elif part.kind == "cylinder":
        if abs(x - y) > 1e-6:
            raise ValueError(f"{part.id}: cylinder X and Y dimensions must match (diameter)")
        shape = Cylinder(radius=x / 2, height=z)
    else:
        shape = Sphere(radius=x / 2)
    px, py, pz = part.position
    return Pos(px, py, pz) * shape


@app.get("/health")
def health():
    return {"status": "ok", "engine": "build123d", "version": "0.1.0"}


@app.post("/model")
def create_model(request: ModelRequest):
    ids = [part.id for part in request.parts]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Part IDs must be unique")

    try:
        shapes = [make_part(part) for part in request.parts]
        model = shapes[0] if len(shapes) == 1 else Compound(children=shapes)

        with tempfile.TemporaryDirectory(prefix="anycube-build123d-") as temp_dir:
            step_path = Path(temp_dir) / "model.step"
            stl_path = Path(temp_dir) / "model.stl"
            export_step(model, str(step_path))
            export_stl(model, str(stl_path))
            step_data = base64.b64encode(step_path.read_bytes()).decode("ascii")
            stl_data = base64.b64encode(stl_path.read_bytes()).decode("ascii")

        return {
            "name": request.name,
            "units": request.units,
            "engine": "build123d",
            "part_count": len(shapes),
            "parts": [{"id": part.id, "kind": part.kind} for part in request.parts],
            "step_base64": step_data,
            "stl_base64": stl_data,
        }
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CAD generation failed: {exc}") from exc


# Restricted Python CAD subset. This is intentionally not general-purpose Python:
# no imports, loops, function definitions, file/network access, or Python builtins.
import ast
import math
from build123d import Align, Axis, Box, Cylinder, Sphere, Pos, Rot, Compound, Mode

MAX_CODE_LENGTH = 24000
MAX_AST_NODES = 1800
SAFE_CALLS = {
    "Box": Box, "Cylinder": Cylinder, "Sphere": Sphere,
    "Pos": Pos, "Rot": Rot, "Compound": Compound,
}
SAFE_CONSTANTS = {"Align": Align, "Axis": Axis, "Mode": Mode, "math": math}
SAFE_BINOPS = (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow)
SAFE_UNARYOPS = (ast.UAdd, ast.USub)
SAFE_NODES = (
    ast.Module, ast.Assign, ast.Expr, ast.Name, ast.Load, ast.Store,
    ast.Constant, ast.Tuple, ast.List, ast.Dict, ast.BinOp, ast.UnaryOp,
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.UAdd, ast.USub,
    ast.Call, ast.keyword, ast.Attribute,
)

def validate_cad_code(source: str):
    if len(source) > MAX_CODE_LENGTH:
        raise ValueError(f"CAD-Code darf maximal {MAX_CODE_LENGTH} Zeichen lang sein.")
    tree = ast.parse(source, mode="exec")
    nodes = list(ast.walk(tree))
    if len(nodes) > MAX_AST_NODES:
        raise ValueError("CAD-Code ist zu komplex.")
    for node in nodes:
        if not isinstance(node, SAFE_NODES):
            raise ValueError(f"Nicht erlaubte Python-Anweisung: {type(node).__name__}")
        if isinstance(node, ast.Name):
            if node.id.startswith("_") or node.id in {"open", "exec", "eval", "compile", "globals", "locals", "getattr", "setattr", "delattr", "input", "print", "help", "dir", "vars"}:
                raise ValueError("Nicht erlaubter Bezeichner im CAD-Code.")
        if isinstance(node, ast.Attribute):
            if node.attr.startswith("_") or node.attr not in {"length", "area", "volume", "faces", "edges", "vertices", "solids", "shells", "wires", "bounding_box", "center", "center_of_mass", "is_valid", "wrapped", "sort_by", "filter_by", "translate", "rotate", "mirror", "move", "moved", "located", "locate"}:
                raise ValueError(f"Nicht erlaubter Objektzugriff: {node.attr}")
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name):
                if node.func.id not in SAFE_CALLS and node.func.id not in {"abs", "min", "max", "round"}:
                    raise ValueError(f"Nicht erlaubter Funktionsaufruf: {node.func.id}")
            elif isinstance(node.func, ast.Attribute):
                if node.func.attr not in {"translate", "rotate", "mirror", "move", "moved", "located", "locate", "sort_by", "filter_by"}:
                    raise ValueError(f"Nicht erlaubter Methodenaufruf: {node.func.attr}")
            else:
                raise ValueError("Nur freigegebene CAD-Funktionsaufrufe sind erlaubt.")
        if isinstance(node, ast.BinOp) and not isinstance(node.op, SAFE_BINOPS):
            raise ValueError("Nicht erlaubter Operator.")
        if isinstance(node, ast.UnaryOp) and not isinstance(node.op, SAFE_UNARYOPS):
            raise ValueError("Nicht erlaubter Vorzeichenoperator.")
    return tree

@app.post("/code")
def execute_cad_code(payload: dict):
    source = payload.get("code")
    name = payload.get("name", "Anycube CAD Code")
    if not isinstance(source, str) or not source.strip():
        raise HTTPException(status_code=400, detail="CAD-Code fehlt.")
    if not isinstance(name, str) or len(name) > 120:
        raise HTTPException(status_code=400, detail="Ungültiger Modellname.")
    try:
        tree = validate_cad_code(source)
        scope = {
            "__builtins__": {},
            **SAFE_CALLS,
            **SAFE_CONSTANTS,
            "abs": abs, "min": min, "max": max, "round": round,
        }
        exec(compile(tree, "<anycube-cad>", "exec"), scope, scope)
        model = scope.get("result") or scope.get("model") or scope.get("part")
        if model is None:
            candidates = [value for key, value in scope.items() if not key.startswith("_") and hasattr(value, "wrapped")]
            if candidates:
                model = candidates[-1]
        if model is None or not hasattr(model, "wrapped"):
            raise ValueError("Der CAD-Code muss ein Build123d-Modell in 'result', 'model' oder 'part' erzeugen.")
        if hasattr(model, "is_valid") and not model.is_valid:
            raise ValueError("Die erzeugte CAD-Geometrie ist ungültig.")
        with tempfile.TemporaryDirectory(prefix="anycube-cad-code-") as temp_dir:
            step_path = Path(temp_dir) / "model.step"
            stl_path = Path(temp_dir) / "model.stl"
            export_step(model, str(step_path))
            export_stl(model, str(stl_path))
            step_data = base64.b64encode(step_path.read_bytes()).decode("ascii")
            stl_data = base64.b64encode(stl_path.read_bytes()).decode("ascii")
        return {
            "name": name, "units": "mm", "engine": "build123d-python-subset",
            "step_base64": step_data, "stl_base64": stl_data,
            "valid": True, "message": "CAD-Code erfolgreich ausgeführt und exportiert."
        }
    except (SyntaxError, ValueError, TypeError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=f"CAD-Code-Prüfung/Ausführung: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CAD-Ausführung fehlgeschlagen: {exc}") from exc
