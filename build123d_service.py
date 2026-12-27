"""Validated build123d CAD API for Anycube. Declarative geometry only; no generated Python execution."""
from __future__ import annotations
import base64, os, tempfile
from pathlib import Path
from typing import Literal
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, model_validator
from build123d import Box, Cylinder, Sphere, Pos, Rot, export_step, export_stl

app = FastAPI(title="Anycube build123d CAD Engine", version="0.2.0")
allowed_origins = [origin.strip() for origin in os.getenv("ANYCUBE_ALLOWED_ORIGINS", "*").split(",") if origin.strip()]
app.add_middleware(CORSMiddleware, allow_origins=allowed_origins, allow_credentials=False,
                   allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

class Part(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    kind: Literal["box", "cylinder", "sphere"]
    position: tuple[float, float, float] = (0, 0, 0)
    rotation: tuple[float, float, float] = (0, 0, 0)
    dimensions: tuple[float, float, float]
    operation: Literal["add", "cut", "intersect"] = "add"

    @model_validator(mode="after")
    def check_dimensions(self):
        if any(value <= 0 or value > 2000 for value in self.dimensions):
            raise ValueError("dimensions must be > 0 and <= 2000 mm")
        if self.kind == "sphere" and not (abs(self.dimensions[0]-self.dimensions[1]) < 1e-6 and abs(self.dimensions[1]-self.dimensions[2]) < 1e-6):
            raise ValueError("sphere dimensions must be equal")
        if self.kind == "cylinder" and abs(self.dimensions[0]-self.dimensions[1]) > 1e-6:
            raise ValueError("cylinder X and Y dimensions must match")
        if any(abs(value) > 5000 for value in self.position):
            raise ValueError("positions are limited to +/-5000 mm")
        if any(abs(value) > 36000 for value in self.rotation):
            raise ValueError("rotations are limited to +/-36000 degrees")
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
    if part.kind == "box": shape = Box(x, y, z)
    elif part.kind == "cylinder": shape = Cylinder(radius=x/2, height=z)
    else: shape = Sphere(radius=x/2)
    px, py, pz = part.position
    rx, ry, rz = part.rotation
    return Pos(px, py, pz) * Rot(rx, ry, rz) * shape

@app.get("/health")
def health():
    return {"status":"ok", "engine":"build123d", "version":"0.2.0",
            "features":["box","cylinder","sphere","rotation","boolean-add","boolean-cut","boolean-intersect"]}

@app.post("/model")
def create_model(request: ModelRequest):
    ids = [part.id for part in request.parts]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Part IDs must be unique")
    try:
        model = None
        for part in request.parts:
            shape = make_part(part)
            if model is None:
                if part.operation != "add":
                    raise ValueError("The first part must use operation 'add'")
                model = shape
            elif part.operation == "add": model = model + shape
            elif part.operation == "cut": model = model - shape
            else: model = model & shape
        if model is None: raise ValueError("No geometry was generated")
        with tempfile.TemporaryDirectory(prefix="anycube-build123d-") as temp_dir:
            step_path, stl_path = Path(temp_dir)/"model.step", Path(temp_dir)/"model.stl"
            export_step(model, str(step_path)); export_stl(model, str(stl_path))
            step_data = base64.b64encode(step_path.read_bytes()).decode("ascii")
            stl_data = base64.b64encode(stl_path.read_bytes()).decode("ascii")
        return {"name":request.name,"units":request.units,"engine":"build123d","part_count":len(request.parts),
                "parts":[{"id":p.id,"kind":p.kind,"operation":p.operation} for p in request.parts],
                "step_base64":step_data,"stl_base64":stl_data}
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CAD generation failed: {exc}") from exc
