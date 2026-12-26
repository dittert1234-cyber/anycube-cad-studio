import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";
import { OrbitControls } from "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/controls/OrbitControls.js";
import { Brush, Evaluator, SUBTRACTION } from "https://esm.sh/three-bvh-csg@0.0.17?external=three";

// Anycube CAD Studio v0.5.0 – Bohrungen für Quader, Zylinder und Kugel
console.info('Anycube CAD Studio v0.5.0');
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
  if (!currentMesh || holes.length === 0) return;
  const dimensions = readDimensions();
  if (!dimensions) return;

  const width = dimensions.width * MM_TO_SCENE;
  const depth = dimensions.depth * MM_TO_SCENE;
  const height = dimensions.height * MM_TO_SCENE;
  const shapeRadiusX = width / 2;
  const shapeRadiusZ = depth / 2;

  for (const hole of holes) {
    const radius = (hole.diameter * MM_TO_SCENE) / 2;
    const x = hole.x * MM_TO_SCENE - shapeRadiusX;
    const z = hole.z * MM_TO_SCENE - shapeRadiusZ;
    let surfaceY = height;
    let maxBlindDepth = height;

    if (currentShape === "box") {
      if (Math.abs(x) + radius > shapeRadiusX || Math.abs(z) + radius > shapeRadiusZ) {
        throw new Error("Die Bohrung liegt außerhalb der oberen Quaderfläche.");
      }
    } else if (currentShape === "cylinder") {
      const bodyRadius = Math.min(shapeRadiusX, shapeRadiusZ);
      if (Math.hypot(x, z) + radius > bodyRadius) {
        throw new Error("Die Bohrung liegt außerhalb der oberen Zylinderfläche.");
      }
    } else if (currentShape === "sphere") {
      const normalizedX = x / shapeRadiusX;
      const normalizedZ = z / shapeRadiusZ;
      const radialSquared = normalizedX * normalizedX + normalizedZ * normalizedZ;
      const edgeMargin = radius / Math.min(shapeRadiusX, shapeRadiusZ);
      if (radialSquared >= 1 || Math.sqrt(radialSquared) + edgeMargin > 1) {
        throw new Error("Die Bohrung liegt zu nah am Rand der Kugeloberseite.");
      }
      // Ellipsoid-Oberfläche: Höhe an der gewählten X/Z-Position.
      surfaceY = height / 2 + (height / 2) * Math.sqrt(1 - radialSquared);
      maxBlindDepth = Math.min(width, depth, height);
    }

    const cutDepth = hole.type === "through"
      ? Math.max(width, depth, height) * 2 + 0.1
      : hole.depth * MM_TO_SCENE;

    if (hole.type === "blind" && (cutDepth <= 0 || cutDepth >= maxBlindDepth)) {
      throw new Error("Die Sacklochtiefe ist für diesen Körper zu groß.");
    }

    const cutterGeometry = new THREE.CylinderGeometry(radius, radius, cutDepth, 96);
    cutterGeometry.clearGroups();
    const cutterMaterial = new THREE.MeshBasicMaterial();
    const cutter = new Brush(cutterGeometry, cutterMaterial);
    cutter.position.set(x, surfaceY - cutDepth / 2 + 0.001, z);
    cutter.updateMatrixWorld(true);

    const targetGeometry = currentMesh.geometry.clone();
    targetGeometry.clearGroups();
    targetGeometry.computeVertexNormals();
    const target = new Brush(targetGeometry, currentMesh.material);
    target.position.copy(currentMesh.position);
    target.quaternion.copy(currentMesh.quaternion);
    target.scale.copy(currentMesh.scale);
    target.updateMatrixWorld(true);

    const result = csgEvaluator.evaluate(target, cutter, SUBTRACTION);
    result.updateMatrixWorld(true);

    const previousGeometry = currentMesh.geometry;
    currentMesh.geometry = result.geometry;
    currentMesh.position.copy(result.position);
    currentMesh.quaternion.copy(result.quaternion);
    currentMesh.scale.copy(result.scale);
    currentMesh.geometry.clearGroups();
    currentMesh.geometry.computeVertexNormals();

    previousGeometry.dispose();
    targetGeometry.dispose();
    cutterGeometry.dispose();
    cutterMaterial.dispose();
  }
}
function createShape(type) {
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

  if (type === "cylinder") {
    const radius = Math.min(width, depth) / 2;
    geometry = new THREE.CylinderGeometry(radius, radius, height, 64);
  } else if (type === "sphere") {
    geometry = new THREE.SphereGeometry(0.5, 48, 32);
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

holeTypeInput.addEventListener("change", () => {
  blindDepthWrap.hidden = holeTypeInput.value !== "blind";
});

document.getElementById("addHoleBtn").addEventListener("click", () => {
  const dimensions = readDimensions();
  const diameter = Number(document.getElementById("holeDiameter").value);
  const x = Number(document.getElementById("holeX").value);
  const z = Number(document.getElementById("holeZ").value);
  const type = holeTypeInput.value;
  const depth = Number(document.getElementById("holeDepth").value);

  if (!dimensions || !Number.isFinite(diameter) || diameter <= 0 ||
      !Number.isFinite(x) || !Number.isFinite(z) ||
      (type === "blind" && (!Number.isFinite(depth) || depth <= 0))) {
    holeStatus.textContent = "Bitte gültige positive Maße eingeben.";
    return;
  }

  if (x < 0 || x > dimensions.width || z < 0 || z > dimensions.depth) {
    holeStatus.textContent = "Die X-/Z-Position muss innerhalb der Bauteilabmessungen liegen.";
    return;
  }

  holes.push({
    diameter,
    x,
    z,
    type,
    depth: type === "blind" ? depth : Math.max(dimensions.width, dimensions.depth, dimensions.height)
  });

  try {
    createShape(currentShape);
    holeStatus.textContent = "Bohrung am " + shapeNames[currentShape] +
      " erzeugt. Insgesamt: " + holes.length;
  } catch (error) {
    holes.pop();
    console.error("Bohrungsberechnung fehlgeschlagen:", error);
    createShape(currentShape);
    holeStatus.textContent = "Bohrung fehlgeschlagen: " +
      (error && error.message ? error.message : String(error));
  }
});

document.getElementById("clearHolesBtn").addEventListener("click", () => {
  holes = [];
  createShape(currentShape);
  holeStatus.textContent = "Alle Bohrungen wurden entfernt.";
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
animate();
engineStatus.textContent = "Three.js aktiv · WebGL";
