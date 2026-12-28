"""Anycube staged CadQuery service.

Accepts a constrained parametric feature plan (never arbitrary Python), builds
one feature at a time, validates each intermediate solid, and returns a real
CadQuery source listing plus STL/STEP exports for the current stage.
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

app = FastAPI(title="Anycube CadQuery Engine", version="0.2.0")
origins = os.getenv("ANYCUBE_ALLOWED_ORIGINS", "*").split(",")
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False,
                   allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

class Feature(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(default="Bauteil", max_length=120)
    kind: Literal["box", "cylinder", "sphere"]
    dimensions: tuple[float, float, float]
    position: tuple[float, float, float] = (0, 0, 0)
    operation: Literal["add", "separate"] = "add"
    stage_note: str = Field(default="", max_length=500)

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
    return shape.translate(feature.position)

def source_for(features: list[Feature], name: str) -> str:
    lines = ["import cadquery as cq", "", f"# {name}", "parts = []"]
    for i, f in enumerate(features, 1):
        x, y, z = f.dimensions
        if f.kind == "box":
            expr = f'cq.Workplane("XY").box({x:g}, {y:g}, {z:g})'
        elif f.kind == "cylinder":
            expr = f'cq.Workplane("XY").cylinder({z:g}, {x / 2:g})'
        else:
            expr = f'cq.Workplane("XY").sphere({x / 2:g})'
        lines += [f"# Schritt {i}: {f.name}", f"part_{i} = ({expr}).translate(({f.position[0]:g}, {f.position[1]:g}, {f.position[2]:g}))", f"parts.append(part_{i})"]
    lines += ["", "result = cq.Compound.makeCompound([part.val() for part in parts])",
              '# Export: cq.exporters.export(result, "modell.stl")',
              '# Export: cq.exporters.export(result, "modell.step")']
    return "\n".join(lines)

@app.get("/health")
def health():
    return {"status": "ok", "engine": "cadquery", "version": "0.2.0",
            "python_code_execution": False, "staged_construction": True}

@app.post("/model")
def create_model(request: ModelRequest):
    ids = [item.id for item in request.features]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Feature-IDs müssen eindeutig sein.")
    try:
        built = []
        steps = []
        for index, feature in enumerate(request.features, 1):
            shape = build_feature(feature)
            if not shape.val().isValid():
                raise ValueError(f"Ungültige Geometrie in Schritt {index}: {feature.name}")
            built.append(shape)
            steps.append({"index": index, "id": feature.id, "name": feature.name,
                          "kind": feature.kind, "note": feature.stage_note or f"{feature.name} berechnet und geprüft.",
                          "valid": True})
        compound = cq.Compound.makeCompound([shape.val() for shape in built])
        if not compound.isValid():
            raise ValueError("CadQuery meldet eine ungültige Gesamtgeometrie.")
        with tempfile.TemporaryDirectory(prefix="anycube-cadquery-") as directory:
            step_path, stl_path = Path(directory) / "model.step", Path(directory) / "model.stl"
            cq.exporters.export(compound, str(step_path), exportType="STEP")
            cq.exporters.export(compound, str(stl_path), exportType="STL", tolerance=0.08, angularTolerance=0.1)
            step_data = base64.b64encode(step_path.read_bytes()).decode("ascii")
            stl_data = base64.b64encode(stl_path.read_bytes()).decode("ascii")
        return {"name": request.name, "units": "mm", "engine": "CadQuery",
                "feature_count": len(built), "valid": True, "steps": steps,
                "cadquery_code": source_for(request.features, request.name),
                "step_base64": step_data, "stl_base64": stl_data,
                "message": f"{len(steps)} Konstruktionsschritte mit CadQuery geprüft und exportiert."}
    except (ValueError, RuntimeError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CadQuery-Berechnung fehlgeschlagen: {exc}") from exc
