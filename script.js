import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";
import { OrbitControls } from "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/geometries/RoundedBoxGeometry.js";
import { LatheGeometry } from "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";
import { Brush, Evaluator, SUBTRACTION } from "https://esm.sh/three-bvh-csg@0.0.17?external=three";

// Anycube CAD Studio v0.9.0 – Abrundungen und Fasen für alle Grundkörper
console.info('Anycube CAD Studio v0.9.0');
const viewport = document.getElementById("viewport");
const canvas = document.getElementById("cadCanvas");
const engineStatus = document.getElementById("engineStatus");
const selectionText = document.getElementById("selectionText");
const objectType = document.getElementById("objectType");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111820);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
camera.position.set(6, 5, 7);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.set(0, 0.8, 0);
controls.minDistance = 2;
controls.maxDistance = 30;

scene.add(new THREE.HemisphereLight(0xdceeff, 0x26313b, 2.1));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
keyLight.position.set(5, 9, 6);
keyLight.castShadow = true;
scene.add(keyLight);

const grid = new THREE.GridHelper(20, 20, 0x557080, 0x293844);
grid.position.y = -0.015;
scene.add(grid);
const axes = new THREE.AxesHelper(3.2);
scene.add(axes);

const baseMaterial = new THREE.MeshStandardMaterial({
  color: 0x39aabd, metalness: 0.22, roughness: 0.38
});

let currentMesh = null;
let currentShape = "box";
let holes = [];
let editingHoleIndex = null;
let edgeTreatment = { type: "none", amount: 2 };
// Separate, orange inner-wall sleeves make every bore visible in the 3D view.
let holeVisuals = [];
const holeVisualMaterial = new THREE.MeshStandardMaterial({
  color: 0xff8a24, emissive: 0x7a2d00, emissiveIntensity: 0.28,
  metalness: 0.12, roughness: 0.42, side: THREE.DoubleSide
});
function clearHoleVisuals() {
  for (const visual of holeVisuals) {
    scene.remove(visual);
    visual.geometry.dispose();
    if (visual.material !== holeVisualMaterial) visual.material.dispose();
  }
  holeVisuals = [];
}
const csgEvaluator = new Evaluator();
csgEvaluator.useGroups = false;
csgEvaluator.consolidateGroups = false;
const shapeNames = { box: "Quader", cylinder: "Zylinder", sphere: "Kugel" };
const dimensionInputs = {
  width: document.getElementById("widthInput"),
  depth: document.getElementById("depthInput"),
  height: document.getElementById("heightInput")
};
const dimensionStatus = document.getElementById("dimensionStatus");
const MM_TO_SCENE = 0.02; // 100 mm entsprechen 2 Einheiten in der 3D-Szene

function readDimensions() {
  const values = {
    width: Number(dimensionInputs.width.value),
    depth: Number(dimensionInputs.depth.value),
    height: Number(dimensionInputs.height.value)
  };
  for (const [key, value] of Object.entries(values)) {
    if (!Number.isFinite(value) || value < 1 || value > 2000) {
      dimensionStatus.textContent = "Bitte Maße zwischen 1 und 2000 mm eingeben.";
      dimensionStatus.style.color = "#f0a070";
      return null;
    }
  }
  dimensionStatus.textContent = "Maße werden direkt auf das 3D-Modell angewendet.";
  dimensionStatus.style.color = "";
  return values;
}

function applyStoredHoles() {
  clearHoleVisuals();
  if (!currentMesh || holes.length === 0) return;
  const dims = readDimensions();
  if (!dims) return;
  const size = { x: dims.width * MM_TO_SCENE, y: dims.height * MM_TO_SCENE, z: dims.depth * MM_TO_SCENE };
  const center = { x: 0, y: size.y / 2, z: 0 };
  for (const hole of holes) {
    const axis = hole.direction[0].toLowerCase();
    const sign = hole.direction[1] === "+" ? 1 : -1;
    const other = axis === "x" ? ["y","z"] : axis === "y" ? ["x","z"] : ["x","y"];
    const pos = {
      x: hole.x * MM_TO_SCENE - size.x/2,
      y: hole.y * MM_TO_SCENE,
      z: hole.z * MM_TO_SCENE - size.z/2
    };
    const radius = hole.diameter * MM_TO_SCENE / 2;
    const axisHalf = size[axis] / 2;
    const maxAxis = center[axis] + sign * axisHalf;
    let surface = maxAxis;
    if (currentShape === "sphere") {
      const rx=size.x/2, ry=size.y/2, rz=size.z/2;
      const q = (pos.x/rx)**2 + (pos.y-center.y)**2/ry**2 + (pos.z/rz)**2;
      const component = axis === "x" ? (pos.y-center.y)**2/ry**2 + (pos.z/rz)**2 :
        axis === "y" ? (pos.x/rx)**2 + (pos.z/rz)**2 :
        (pos.x/rx)**2 + (pos.y-center.y)**2/ry**2;
      if (component >= 1) throw new Error("Die Bohrposition liegt außerhalb der Kugel.");
      const rAxis = axis === "x" ? rx : axis === "y" ? ry : rz;
      surface = center[axis] + sign * rAxis * Math.sqrt(1-component);
    } else if (currentShape === "cylinder" && axis !== "y") {
      const r = Math.min(size.x,size.z)/2;
      const radialOther = axis === "x" ? pos.z : pos.x;
      if (Math.abs(radialOther) + radius > r || pos.y < 0 || pos.y > size.y) {
        throw new Error("Die seitliche Bohrung liegt außerhalb der Zylinderfläche.");
      }
      surface = sign * Math.sqrt(Math.max(0, r*r-radialOther*radialOther));
    } else if (currentShape === "cylinder" && axis === "y") {
      const r=Math.min(size.x,size.z)/2;
      if (Math.hypot(pos.x,pos.z)+radius>r) throw new Error("Die Bohrung liegt außerhalb der Kreisfläche.");
    } else {
      for (const k of other) {
        // Eingaben X/Z werden ab linker bzw. vorderer Kante gemessen.
        // Die Three.js-Geometrie ist auf X/Z jedoch um den Ursprung zentriert.
        const edgePosition = (k === "y") ? pos[k] : pos[k] + size[k] / 2;
        if (edgePosition < radius || edgePosition > size[k] - radius) {
          throw new Error("Die Bohrposition liegt außerhalb der Bauteilfläche.");
        }
      }
    }
    const cutLength = hole.type === "through" ? Math.max(size.x,size.y,size.z)*2+0.1 : hole.depth*MM_TO_SCENE;
    if (hole.type === "blind" && cutLength <= 0) throw new Error("Ungültige Sacklochtiefe.");
    const startPoint = { ...pos, [axis]: surface };
    const cutterCenter = { ...startPoint, [axis]: surface - sign * cutLength/2 };
    const cutterGeometry = new THREE.CylinderGeometry(radius,radius,cutLength,96);
    cutterGeometry.clearGroups();
    const cutterMaterial = new THREE.MeshBasicMaterial();
    const cutter = new Brush(cutterGeometry,cutterMaterial);
    cutter.position.set(cutterCenter.x, cutterCenter.y, cutterCenter.z);
    if (axis === "x") cutter.rotation.z = Math.PI/2;
    if (axis === "z") cutter.rotation.x = Math.PI/2;
    cutter.updateMatrixWorld(true);
    const targetGeometry=currentMesh.geometry.clone();
    targetGeometry.clearGroups();
    const target=new Brush(targetGeometry,currentMesh.material);
    target.position.copy(currentMesh.position);
    target.quaternion.copy(currentMesh.quaternion);
    target.scale.copy(currentMesh.scale);
    target.updateMatrixWorld(true);
    const result=csgEvaluator.evaluate(target,cutter,SUBTRACTION);
    const old=currentMesh.geometry;
    currentMesh.geometry=result.geometry;
    currentMesh.position.copy(result.position);
    currentMesh.quaternion.copy(result.quaternion);
    currentMesh.scale.copy(result.scale);
    currentMesh.geometry.computeVertexNormals();

    // Farbige Innenwand innerhalb des echten CSG-Lochs (keine Abdeckscheibe).
    const visualLength = hole.type === "through" ? size[axis] : cutLength;
    const visualCenter = { ...pos, [axis]: hole.type === "through" ? center[axis] : surface - sign * cutLength / 2 };
    const visualGeometry = new THREE.CylinderGeometry(radius * 0.965, radius * 0.965, visualLength * 0.985, 64, 1, true);
    const visual = new THREE.Mesh(visualGeometry, holeVisualMaterial.clone());
    visual.userData.holeIndex = holeVisuals.length;
    if (editingHoleIndex === visual.userData.holeIndex) {
      visual.material.color.setHex(0xffd34e);
      visual.material.emissive.setHex(0x9a6500);
      visual.material.emissiveIntensity = 0.65;
    }
    visual.position.set(visualCenter.x, visualCenter.y, visualCenter.z);
    if (axis === "x") visual.rotation.z = Math.PI / 2;
    if (axis === "z") visual.rotation.x = Math.PI / 2;
    visual.renderOrder = 2;
    scene.add(visual);
    holeVisuals.push(visual);

    old.dispose(); targetGeometry.dispose(); cutterGeometry.dispose(); cutterMaterial.dispose();
  }
}
function createShape(type) {
  clearHoleVisuals();
  const dimensions = readDimensions();
  if (!dimensions) return;

  if (currentMesh) {
    scene.remove(currentMesh);
    currentMesh.geometry.dispose();
    currentMesh.material.dispose();
  }

  if (type !== currentShape) holes = [];
  currentShape = type;

  const width = dimensions.width * MM_TO_SCENE;
  const depth = dimensions.depth * MM_TO_SCENE;
  const height = dimensions.height * MM_TO_SCENE;
  let geometry;

  const treatment = edgeTreatment.type;
  const maxTreatment = Math.max(0, Math.min(width, depth, height) * 0.18);
  const amount = Math.min(Number(edgeTreatment.amount) * MM_TO_SCENE, maxTreatment);
  if (type === "cylinder") {
    const radius = Math.min(width, depth) / 2;
    if (treatment === "none" || amount <= 0) {
      geometry = new THREE.CylinderGeometry(radius, radius, height, 96);
    } else {
      // Profil mit umlaufender Fase oder gerundeter Kante an beiden Stirnseiten.
      const points = [];
      const bevel = Math.min(amount, radius * 0.45, height * 0.2);
      if (treatment === "chamfer") {
        points.push(new THREE.Vector2(radius - bevel, 0), new THREE.Vector2(radius, bevel),
          new THREE.Vector2(radius, height - bevel), new THREE.Vector2(radius - bevel, height));
      } else {
        const segments = 8;
        for (let i = 0; i <= segments; i++) {
          const a = (Math.PI / 2) * (i / segments);
          points.push(new THREE.Vector2(radius - bevel + bevel * Math.sin(a), bevel - bevel * Math.cos(a)));
        }
        points.push(new THREE.Vector2(radius, height - bevel));
        for (let i = segments; i >= 0; i--) {
          const a = (Math.PI / 2) * (i / segments);
          points.push(new THREE.Vector2(radius - bevel + bevel * Math.sin(a), height - bevel + bevel * Math.cos(a)));
        }
      }
      geometry = new THREE.LatheGeometry(points, 96);
      geometry.translate(0, -height / 2, 0);
    }
  } else if (type === "sphere") {
    geometry = new THREE.SphereGeometry(0.5, 48, 32);
  } else if (treatment !== "none" && amount > 0) {
    const segments = treatment === "fillet" ? 8 : 1;
    geometry = new RoundedBoxGeometry(width, height, depth, segments, amount);
  } else {
    geometry = new THREE.BoxGeometry(width, height, depth);
  }

  currentMesh = new THREE.Mesh(geometry, baseMaterial.clone());
  if (type === "sphere") currentMesh.scale.set(width, height, depth);
  currentMesh.position.y = height / 2;
  currentMesh.castShadow = true;
  currentMesh.receiveShadow = true;
  scene.add(currentMesh);

  applyStoredHoles();

  objectType.textContent = shapeNames[type];
  selectionText.textContent = shapeNames[type] + " · " +
    dimensions.width + " × " + dimensions.depth + " × " + dimensions.height + " mm" +
    (holes.length ? " · " + holes.length + " Bohrung(en)" : "");
}

Object.values(dimensionInputs).forEach((input) => {
  input.addEventListener("input", () => createShape(currentShape));
});

function resizeRenderer() {
  const width = Math.max(1, viewport.clientWidth);
  const height = Math.max(1, viewport.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
const resizeObserver = new ResizeObserver(resizeRenderer);
resizeObserver.observe(viewport);
resizeRenderer();

document.querySelectorAll(".tool[data-shape]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".tool[data-shape]").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    createShape(button.dataset.shape);
  });
});

document.getElementById("resetViewBtn").addEventListener("click", () => {
  camera.position.set(6, 5, 7);
  controls.target.set(0, 1, 0);
  controls.update();
  selectionText.textContent = "Ansicht zurückgesetzt";
});

const projectInput = document.getElementById("projectInput");
const projectName = document.getElementById("projectName");
projectInput.addEventListener("input", () => {
  projectName.textContent = projectInput.value.trim() || "Unbenanntes Projekt";
});

document.getElementById("newProjectBtn").addEventListener("click", () => {
  projectInput.value = "Neues Projekt";
  projectInput.dispatchEvent(new Event("input"));
  document.getElementById("aiPrompt").value = "";
  document.getElementById("promptStatus").textContent = "";
  dimensionInputs.width.value = "100";
  dimensionInputs.depth.value = "100";
  dimensionInputs.height.value = "100";
  holes = [];
  resetHoleEditor();
  createShape("box");
  document.querySelectorAll(".tool[data-shape]").forEach((item) => {
    item.classList.toggle("active", item.dataset.shape === "box");
  });
  camera.position.set(6, 5, 7);
  controls.target.set(0, 0.8, 0);
  controls.update();
});

const holeTypeInput = document.getElementById("holeType");
const blindDepthWrap = document.getElementById("blindDepthWrap");
const holeStatus = document.getElementById("holeStatus");

// Das Werkzeug in der linken Modellieren-Leiste springt direkt zum Bohrungseditor.
const holeToolBtn = document.getElementById("holeToolBtn");
const holePanel = document.getElementById("holePanel");
if (holeToolBtn && holePanel) {
  holeToolBtn.addEventListener("click", () => {
    holePanel.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      const diameterInput = document.getElementById("holeDiameter");
      diameterInput?.focus({ preventScroll: true });
    }, 350);
    holeStatus.textContent = "Bohrungswerkzeug aktiv – Maße eingeben und Bohrung erzeugen.";
  });
}


holeTypeInput.addEventListener("change", () => {
  blindDepthWrap.hidden = holeTypeInput.value !== "blind";
});

const holeList = document.getElementById("holeList");
const holeCount = document.getElementById("holeCount");
const addHoleBtn = document.getElementById("addHoleBtn");
const cancelHoleEditBtn = document.getElementById("cancelHoleEditBtn");
function readHoleEditor() {
  const dims = readDimensions();
  const diameter = Number(document.getElementById("holeDiameter").value);
  const x = Number(document.getElementById("holeX").value);
  const y = Number(document.getElementById("holeY").value);
  const z = Number(document.getElementById("holeZ").value);
  const direction = document.getElementById("holeDirection").value;
  const type = holeTypeInput.value;
  const depth = Number(document.getElementById("holeDepth").value);
  if (!dims || !Number.isFinite(diameter) || diameter <= 0 ||
      ![x,y,z].every(Number.isFinite) || (type === "blind" && (!Number.isFinite(depth) || depth <= 0))) {
    throw new Error("Bitte gültige positive Maße und Positionen eingeben.");
  }
  return {diameter,x,y,z,direction,type,depth:type==="blind"?depth:Math.max(dims.width,dims.depth,dims.height)};
}

function resetHoleEditor() {
  editingHoleIndex = null;
  addHoleBtn.textContent = "Bohrung erzeugen";
  cancelHoleEditBtn.hidden = true;
  renderHoleList();
  updateHoleVisualSelection();
}

function renderHoleList() {
  holeCount.textContent = String(holes.length);
  if (!holes.length) {
    holeList.innerHTML = '<p class="muted tiny">Noch keine Bohrungen vorhanden.</p>';
    return;
  }
  holeList.innerHTML = holes.map((hole, index) => {
    const kind = hole.type === "through" ? "Durchgang" : `Sackloch · ${hole.depth} mm tief`;
    return `<div class="hole-item ${editingHoleIndex === index ? "selected" : ""}">
      <div class="hole-item-title"><span>Bohrung ${index + 1}</span><span>Ø ${hole.diameter} mm</span></div>
      <div class="hole-item-detail">${hole.direction} · ${kind}<br>Position: X ${hole.x} / Y ${hole.y} / Z ${hole.z} mm</div>
      <div class="hole-item-actions">
        <button class="button" type="button" data-hole-edit="${index}">Bearbeiten</button>
        <button class="button button-quiet" type="button" data-hole-delete="${index}">Löschen</button>
      </div>
    </div>`;
  }).join("");
  holeList.querySelectorAll("[data-hole-edit]").forEach(button =>
    button.addEventListener("click", () => editHole(Number(button.dataset.holeEdit))));
  holeList.querySelectorAll("[data-hole-delete]").forEach(button =>
    button.addEventListener("click", () => deleteHole(Number(button.dataset.holeDelete))));
}

function editHole(index) {
  const hole = holes[index];
  if (!hole) return;
  editingHoleIndex = index;
  document.getElementById("holeDiameter").value = hole.diameter;
  document.getElementById("holeX").value = hole.x;
  document.getElementById("holeY").value = hole.y;
  document.getElementById("holeZ").value = hole.z;
  document.getElementById("holeDirection").value = hole.direction;
  holeTypeInput.value = hole.type;
  document.getElementById("holeDepth").value = hole.depth;
  blindDepthWrap.hidden = hole.type !== "blind";
  addHoleBtn.textContent = "Änderung speichern";
  cancelHoleEditBtn.hidden = false;
  holeStatus.textContent = `Bohrung ${index + 1} wird bearbeitet.`;
  renderHoleList();
  updateHoleVisualSelection();
}

function updateHoleVisualSelection() {
  holeVisuals.forEach((visual, index) => {
    const selected = index === editingHoleIndex;
    visual.material.color.setHex(selected ? 0xffd34e : 0xff8a24);
    visual.material.emissive.setHex(selected ? 0x9a6500 : 0x7a2d00);
    visual.material.emissiveIntensity = selected ? 0.65 : 0.28;
  });
}

// Bohrungen lassen sich direkt im 3D-Modell antippen/anklicken.
const holeRaycaster = new THREE.Raycaster();
const holePointer = new THREE.Vector2();
let holePointerStart = null;
canvas.addEventListener("pointerdown", (event) => {
  holePointerStart = { x: event.clientX, y: event.clientY };
}, { passive: true });
canvas.addEventListener("pointerup", (event) => {
  if (!holePointerStart) return;
  const moved = Math.hypot(event.clientX - holePointerStart.x, event.clientY - holePointerStart.y);
  holePointerStart = null;
  if (moved > 9 || holeVisuals.length === 0) return;
  const rect = canvas.getBoundingClientRect();
  holePointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  holePointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  holeRaycaster.setFromCamera(holePointer, camera);
  const hits = holeRaycaster.intersectObjects(holeVisuals, false);
  if (!hits.length) return;
  const index = hits[0].object.userData.holeIndex;
  if (Number.isInteger(index)) {
    editHole(index);
    holeStatus.textContent = `Bohrung ${index + 1} im 3D-Modell ausgewählt. Werte können rechts angepasst werden.`;
    holePanel.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}, { passive: true });

function deleteHole(index) {
  if (!holes[index]) return;
  const previous = holes.slice();
  holes.splice(index, 1);
  try {
    createShape(currentShape);
    if (editingHoleIndex === index) resetHoleEditor();
    else if (editingHoleIndex !== null && editingHoleIndex > index) editingHoleIndex--;
    renderHoleList();
    holeStatus.textContent = `Bohrung ${index + 1} wurde gelöscht.`;
  } catch (error) {
    holes = previous;
    createShape(currentShape);
    renderHoleList();
    holeStatus.textContent = "Löschen fehlgeschlagen: " + (error?.message || String(error));
  }
}

addHoleBtn.addEventListener("click", () => {
  const previous = holes.slice();
  try {
    const hole = readHoleEditor();
    if (editingHoleIndex === null) holes.push(hole);
    else holes[editingHoleIndex] = hole;
    createShape(currentShape);
    const savedIndex = editingHoleIndex;
    resetHoleEditor();
    holeStatus.textContent = savedIndex === null
      ? `Bohrung ${holes.length} wurde erzeugt.`
      : `Bohrung ${savedIndex + 1} wurde aktualisiert.`;
  } catch(error) {
    holes = previous;
    try { createShape(currentShape); } catch (restoreError) { console.error(restoreError); }
    renderHoleList();
    holeStatus.textContent = "Bohrung fehlgeschlagen: " + (error?.message || String(error));
  }
});

cancelHoleEditBtn.addEventListener("click", () => {
  resetHoleEditor();
  holeStatus.textContent = "Bearbeitung abgebrochen.";
});

document.getElementById("clearHolesBtn").addEventListener("click", () => {
  const previous = holes.slice();
  holes = [];
  try {
    createShape(currentShape);
    resetHoleEditor();
    holeStatus.textContent = "Alle Bohrungen wurden entfernt.";
  } catch(error) {
    holes = previous;
    createShape(currentShape);
    renderHoleList();
    holeStatus.textContent = "Entfernen fehlgeschlagen: " + (error?.message || String(error));
  }
});
// Kantenbearbeitung: einheitlich auf alle geeigneten Außenkanten des Grundkörpers.
const edgeTypeInput = document.getElementById("edgeType");
const edgeAmountInput = document.getElementById("edgeAmount");
const edgeStatus = document.getElementById("edgeStatus");
const applyEdgeBtn = document.getElementById("applyEdgeBtn");
const clearEdgeBtn = document.getElementById("clearEdgeBtn");
function applyEdgeTreatment() {
  const type = edgeTypeInput.value;
  const amount = Number(edgeAmountInput.value);
  if (!Number.isFinite(amount) || amount <= 0) {
    edgeStatus.textContent = "Bitte ein Maß größer als 0 mm eingeben.";
    return;
  }
  if (currentShape === "sphere") {
    edgeStatus.textContent = "Bei einer Kugel gibt es keine scharfen Außenkanten. Abrundung und Fase sind daher nicht erforderlich. Die gewählte Einstellung bleibt für Quader und Zylinder erhalten.";
    return;
  }
  const dims = readDimensions();
  if (!dims) return;
  const limit = Math.min(dims.width, dims.depth, dims.height) * 0.18;
  if (amount > limit) {
    edgeStatus.textContent = `Das Maß ist für diese Form zu groß. Bitte höchstens ${limit.toFixed(1)} mm verwenden.`;
    return;
  }
  const previous = { ...edgeTreatment };
  edgeTreatment = { type, amount };
  try {
    createShape(currentShape);
    edgeStatus.textContent = `${type === "fillet" ? "Abrundung" : "Fase"} von ${amount} mm wurde auf alle geeigneten Außenkanten angewendet.`;
  } catch (error) {
    edgeTreatment = previous;
    createShape(currentShape);
    edgeStatus.textContent = "Kantenbearbeitung fehlgeschlagen: " + (error?.message || String(error));
  }
}
const edgeToolBtn = document.getElementById("edgeToolBtn");
edgeToolBtn?.addEventListener("click", () => {
  document.getElementById("edgePanel").scrollIntoView({ behavior: "smooth", block: "center" });
  window.setTimeout(() => edgeAmountInput.focus({ preventScroll: true }), 300);
  edgeStatus.textContent = "Kantenbearbeitung aktiv – Art und Maß auswählen.";
});
applyEdgeBtn.addEventListener("click", applyEdgeTreatment);
clearEdgeBtn.addEventListener("click", () => {
  edgeTreatment = { type: "none", amount: Number(edgeAmountInput.value) || 2 };
  createShape(currentShape);
  edgeStatus.textContent = "Abrundung bzw. Fase wurde entfernt.";
});
edgeTypeInput.addEventListener("change", () => {
  edgeStatus.textContent = edgeTypeInput.value === "fillet" ? "Radius für die Abrundung eingeben." : "Breite der Fase eingeben.";
});

document.getElementById("promptBtn").addEventListener("click", () => {
  const prompt = document.getElementById("aiPrompt").value.trim();
  const status = document.getElementById("promptStatus");
  status.textContent = prompt
    ? "Anforderung lokal übernommen. Eine KI-/CAD-Anbindung ist noch nicht aktiv."
    : "Bitte zuerst eine Bauteilbeschreibung eingeben.";
});

document.getElementById("exportBtn").addEventListener("click", () => {
  alert("Die 3D-Ansicht ist aktiv. STL-/3MF-Export folgt, sobald der CAD-Kernel integriert ist.");
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

createShape("box");
renderHoleList();
animate();
engineStatus.textContent = "Three.js aktiv · WebGL";
