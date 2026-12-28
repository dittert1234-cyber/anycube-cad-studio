"""Anycube CadQuery geometry service (first integration milestone).

This API intentionally accepts a validated feature document, not arbitrary Python.
A separate isolated execution runner is required before accepting user/AI Python scripts.
"""
from __future__ import annotations

import base64
import os
import tempfile
from pathlib import Path
from typing import Literal

import cadquery as cq
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, model_validator

app = FastAPI(title="Anycube CadQuery Engine", version="0.1.0")
origins = os.getenv("ANYCUBE_ALLOWED_ORIGINS", "*").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

class Feature(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    kind: Literal["box", "cylinder", "sphere"]
    dimensions: tuple[float, float, float]
    position: tuple[float, float, float] = (0, 0, 0)

    @model_validator(mode="after")
    def validate_dimensions(self):
        if any(not (0 < value <= 2000) for value in self.dimensions):
            raise ValueError("Maße müssen größer 0 und höchstens 2000 mm sein.")
        if self.kind == "sphere" and max(self.dimensions) - min(self.dimensions) > 1e-6:
            raise ValueError("Kugel benötigt drei gleiche Durchmesser.")
        if self.kind == "cylinder" and abs(self.dimensions[0] - self.dimensions[1]) > 1e-6:
            raise ValueError("Zylinder benötigt gleiche X- und Y-Durchmesser.")
        if any(abs(value) > 5000 for value in self.position):
            raise ValueError("Position außerhalb des erlaubten Bauraums.")
        return self

class ModelRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    name: str = Field(default="Anycube Modell", max_length=120)
    units: Literal["mm"] = "mm"
    features: list[Feature] = Field(min_length=1, max_length=60)

def build_feature(feature: Feature):
    x, y, z = feature.dimensions
    if feature.kind == "box":
        shape = cq.Workplane("XY").box(x, y, z, centered=(True, True, True))
    elif feature.kind == "cylinder":
        shape = cq.Workplane("XY").cylinder(z, x / 2)
    else:
        shape = cq.Workplane("XY").sphere(x / 2)
    px, py, pz = feature.position
    return shape.translate((px, py, pz))

@app.get("/health")
def health():
    return {"status": "ok", "engine": "cadquery", "version": "0.1.0", "python_code_execution": False}

@app.post("/model")
def create_model(request: ModelRequest):
    ids = [item.id for item in request.features]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Feature-IDs müssen eindeutig sein.")
    try:
        shapes = [build_feature(item) for item in request.features]
        compound = cq.Compound.makeCompound([shape.val() for shape in shapes])
        if not compound.isValid():
            raise ValueError("CadQuery meldet eine ungültige Geometrie.")
        with tempfile.TemporaryDirectory(prefix="anycube-cadquery-") as directory:
            step_path = Path(directory) / "model.step"
            stl_path = Path(directory) / "model.stl"
            cq.exporters.export(compound, str(step_path), exportType="STEP")
            cq.exporters.export(compound, str(stl_path), exportType="STL", tolerance=0.08, angularTolerance=0.1)
            step_data = base64.b64encode(step_path.read_bytes()).decode("ascii")
            stl_data = base64.b64encode(stl_path.read_bytes()).decode("ascii")
        return {
            "name": request.name, "units": "mm", "engine": "CadQuery",
            "feature_count": len(shapes), "valid": True,
            "step_base64": step_data, "stl_base64": stl_data,
            "message": "CadQuery-Geometrie erfolgreich geprüft und exportiert."
        }
    except (ValueError, RuntimeError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CadQuery-Berechnung fehlgeschlagen: {exc}") from exc
