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
