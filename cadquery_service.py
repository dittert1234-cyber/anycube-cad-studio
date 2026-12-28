"""Anycube staged CadQuery service: constrained parametric solids, booleans and exports."""
from __future__ import annotations
import base64, os, tempfile, zipfile, io
from pathlib import Path
from typing import Literal
import cadquery as cq
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, model_validator

app = FastAPI(title="Anycube CadQuery Engine", version="0.3.0")
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("ANYCUBE_ALLOWED_ORIGINS", "*").split(","),
                   allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

class Feature(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(default="Bauteil", max_length=120)
    kind: Literal["box", "rounded_box", "capsule", "cylinder", "sphere", "cone", "torus", "extruded_profile"]
    dimensions: tuple[float, float, float]
    position: tuple[float, float, float] = (0, 0, 0)
    operation: Literal["add", "union", "cut", "intersect", "separate"] = "separate"
    stage_note: str = Field(default="", max_length=500)
    corner_radius: float | None = Field(default=None, gt=0, le=500)
    profile: list[tuple[float, float]] | None = Field(default=None, min_length=3, max_length=300)

    @model_validator(mode="after")
    def validate_dimensions(self):
        if any(not (0 < value <= 2000) for value in self.dimensions):
            raise ValueError("Maße müssen größer 0 und höchstens 2000 mm sein.")
        if self.kind == "sphere" and max(self.dimensions) - min(self.dimensions) > 1e-6:
            raise ValueError("Kugel benötigt drei gleiche Durchmesser.")
        if self.kind == "cylinder" and abs(self.dimensions[0] - self.dimensions[1]) > 1e-6:
            raise ValueError("Zylinder benötigt gleiche X- und Y-Durchmesser.")
        if self.kind == "rounded_box":
            radius = self.corner_radius or min(self.dimensions) * 0.12
            if radius * 2 >= min(self.dimensions):
                raise ValueError("Eckenradius muss kleiner als die halbe kleinste Kantenlänge sein.")
        if self.kind == "capsule" and (abs(self.dimensions[0] - self.dimensions[1]) > 1e-6 or self.dimensions[2] < self.dimensions[0]):
            raise ValueError("Kapsel benötigt gleiche X/Y-Durchmesser und eine Z-Länge mindestens so groß wie den Durchmesser.")
        if self.kind == "torus" and self.dimensions[1] >= self.dimensions[0]:
            raise ValueError("Beim Torus muss der Rohrdurchmesser kleiner als der Außendurchmesser sein.")
        if self.kind == "extruded_profile":
            if self.profile is None or len(self.profile) < 3:
                raise ValueError("Ein extrudiertes Profil benötigt mindestens drei 2D-Punkte.")
            if any(not (-2000 <= x <= 2000 and -2000 <= y <= 2000) for x, y in self.profile):
                raise ValueError("Profilpunkte müssen innerhalb ±2000 mm liegen.")
        if any(abs(value) > 5000 for value in self.position):
            raise ValueError("Position außerhalb des erlaubten Bauraums.")
        return self

class ModelRequest(BaseModel):
    name: str = Field(default="Anycube Modell", max_length=120)
    units: Literal["mm"] = "mm"
    features: list[Feature] = Field(min_length=1, max_length=60)

def build_feature(f: Feature):
    x, y, z = f.dimensions
    if f.kind == "box":
        shape = cq.Workplane("XY").box(x, y, z, centered=True)
    elif f.kind == "rounded_box":
        radius = f.corner_radius or min(x, y, z) * 0.12
        shape = cq.Workplane("XY").box(x, y, z, centered=True).edges().fillet(radius)
    elif f.kind == "capsule":
        radius = x / 2
        straight = max(0, z - x)
        if straight > 1e-6:
            shape = cq.Workplane("XY").cylinder(straight, radius, centered=True)
            shape = shape.union(cq.Workplane("XY").sphere(radius).translate((0, 0, straight / 2)))
            shape = shape.union(cq.Workplane("XY").sphere(radius).translate((0, 0, -straight / 2)))
        else:
            shape = cq.Workplane("XY").sphere(radius)
    elif f.kind == "cylinder":
        shape = cq.Workplane("XY").cylinder(z, x / 2, centered=True)
    elif f.kind == "sphere":
        shape = cq.Workplane("XY").sphere(x / 2)
    elif f.kind == "cone":
        shape = cq.Workplane("XY").cone(z, x / 2, y / 2, centered=True)
    elif f.kind == "torus":
        shape = cq.Workplane("XY").torus(x / 2 - y / 2, y / 2)
    else:
        shape = cq.Workplane("XY").polyline(f.profile).close().extrude(z).translate((0, 0, -z / 2))
    return shape.translate(f.position)

def export_3mf(parts) -> bytes:
    vertices, triangles = [], []
    for part in parts:
        mesh_vertices, mesh_faces = part.val().tessellate(0.08, 0.1)
        offset = len(vertices)
        vertices.extend(mesh_vertices)
        triangles.extend((int(a) + offset, int(b) + offset, int(c) + offset) for a, b, c in mesh_faces)
    vertex_xml = "".join(f'<vertex x="{v.x:.6f}" y="{v.y:.6f}" z="{v.z:.6f}"/>' for v in vertices)
    triangle_xml = "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in triangles)
    model_xml = ('<?xml version="1.0" encoding="UTF-8"?>'
      '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
      '<resources><object id="1" type="model"><mesh><vertices>' + vertex_xml +
      '</vertices><triangles>' + triangle_xml + '</triangles></mesh></object></resources>'
      '<build><item objectid="1"/></build></model>')
    content_types = ('<?xml version="1.0" encoding="UTF-8"?>'
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
      '</Types>')
    relationships = ('<?xml version="1.0" encoding="UTF-8"?>'
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
      '</Relationships>')
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", relationships)
        archive.writestr("3D/3dmodel.model", model_xml)
    return buffer.getvalue()

def source_for(features: list[Feature], name: str) -> str:
    lines = ["import cadquery as cq", "", f"# {name}", "parts = []"]
    for i, f in enumerate(features, 1):
        x, y, z = f.dimensions
        if f.kind == "box":
            expr = f'cq.Workplane("XY").box({x:g}, {y:g}, {z:g}, centered=True)'
        elif f.kind == "rounded_box":
            radius = f.corner_radius or min(x, y, z) * 0.12
            expr = f'cq.Workplane("XY").box({x:g}, {y:g}, {z:g}, centered=True).edges().fillet({radius:g})'
        elif f.kind == "capsule":
            radius = x / 2
            straight = max(0, z - x)
            if straight > 1e-6:
                expr = f'cq.Workplane("XY").cylinder({straight:g}, {radius:g}, centered=True).union(cq.Workplane("XY").sphere({radius:g}).translate((0,0,{straight/2:g}))).union(cq.Workplane("XY").sphere({radius:g}).translate((0,0,{-straight/2:g})))'
            else:
                expr = f'cq.Workplane("XY").sphere({radius:g})'
        elif f.kind == "cylinder":
            expr = f'cq.Workplane("XY").cylinder({z:g}, {x / 2:g}, centered=True)'
        elif f.kind == "sphere":
            expr = f'cq.Workplane("XY").sphere({x / 2:g})'
        elif f.kind == "cone":
            expr = f'cq.Workplane("XY").cone({z:g}, {x / 2:g}, {y / 2:g}, centered=True)'
        elif f.kind == "torus":
            expr = f'cq.Workplane("XY").torus({x / 2 - y / 2:g}, {y / 2:g})'
        else:
            expr = f'cq.Workplane("XY").polyline({f.profile!r}).close().extrude({z:g}).translate((0, 0, {-z / 2:g}))'
        lines += [f"# Schritt {i}: {f.name}", f"part_{i} = ({expr}).translate(({f.position[0]:g}, {f.position[1]:g}, {f.position[2]:g}))"]
        if i == 1 or f.operation == "separate":
            lines.append(f"parts.append(part_{i})")
        elif f.operation == "cut":
            lines.append(f"parts[0] = parts[0].cut(part_{i})")
        elif f.operation == "intersect":
            lines.append(f"parts[0] = parts[0].intersect(part_{i})")
        else:
            lines.append(f"parts[0] = parts[0].union(part_{i})")
    lines += ["", "result = cq.Compound.makeCompound([part.val() for part in parts])",
              'cq.exporters.export(result, "modell.stl")',
              'cq.exporters.export(result, "modell.step")']
    return "\n".join(lines)

@app.get("/health")
def health():
    return {"status": "ok", "engine": "cadquery", "version": "0.3.0",
            "python_code_execution": False, "staged_construction": True,
            "features": ["box", "rounded_box", "capsule", "cylinder", "sphere", "cone", "torus", "extruded_profile"],
            "operations": ["separate", "union", "cut", "intersect"]}

@app.post("/model")
def create_model(request: ModelRequest):
    ids = [f.id for f in request.features]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Feature-IDs müssen eindeutig sein.")
    try:
        parts, steps = [], []
        for index, feature in enumerate(request.features, 1):
            shape = build_feature(feature)
            if not shape.val().isValid():
                raise ValueError(f"Ungültige Geometrie in Schritt {index}: {feature.name}")
            if not parts or feature.operation == "separate":
                parts.append(shape)
            elif feature.operation == "cut":
                parts[0] = parts[0].cut(shape)
            elif feature.operation == "intersect":
                parts[0] = parts[0].intersect(shape)
            else:
                parts[0] = parts[0].union(shape)
            if not parts or not all(p.val().isValid() for p in parts):
                raise ValueError(f"Ungültige Geometrie nach Schritt {index}: {feature.name}")
            steps.append({"index": index, "id": feature.id, "name": feature.name,
                          "kind": feature.kind, "operation": feature.operation,
                          "note": feature.stage_note or f"{feature.name} berechnet und geprüft.",
                          "valid": True})
        compound = cq.Compound.makeCompound([p.val() for p in parts])
        if not compound.isValid():
            raise ValueError("CadQuery meldet eine ungültige Gesamtgeometrie.")
        with tempfile.TemporaryDirectory(prefix="anycube-cadquery-") as directory:
            step_path, stl_path = Path(directory) / "model.step", Path(directory) / "model.stl"
            cq.exporters.export(compound, str(step_path), exportType="STEP")
            cq.exporters.export(compound, str(stl_path), exportType="STL", tolerance=0.08, angularTolerance=0.1)
            step_data = base64.b64encode(step_path.read_bytes()).decode("ascii")
            stl_data = base64.b64encode(stl_path.read_bytes()).decode("ascii")
        three_mf_data = base64.b64encode(export_3mf(parts)).decode("ascii")
        return {"name": request.name, "units": "mm", "engine": "CadQuery",
                "feature_count": len(request.features), "body_count": len(parts), "valid": True,
                "steps": steps, "cadquery_code": source_for(request.features, request.name),
                "step_base64": step_data, "stl_base64": stl_data, "three_mf_base64": three_mf_data,
                "message": f"{len(steps)} Konstruktionsschritte mit CadQuery geprüft und exportiert."}
    except (ValueError, RuntimeError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CadQuery-Berechnung fehlgeschlagen: {exc}") from exc
