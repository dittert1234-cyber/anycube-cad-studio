import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js";
import { OrbitControls } from "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/controls/OrbitControls.js";

// Anycube CAD Studio v0.2 – echte 3D-Ansicht mit Three.js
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
const shapeNames = { box: "Quader", cylinder: "Zylinder", sphere: "Kugel" };

function createShape(type) {
  if (currentMesh) {
    scene.remove(currentMesh);
    currentMesh.geometry.dispose();
    currentMesh.material.dispose();
  }

  let geometry;
  if (type === "cylinder") geometry = new THREE.CylinderGeometry(1, 1, 2, 64);
  else if (type === "sphere") geometry = new THREE.SphereGeometry(1.15, 48, 32);
  else geometry = new THREE.BoxGeometry(2, 2, 2);

  currentMesh = new THREE.Mesh(geometry, baseMaterial.clone());
  currentMesh.position.y = type === "sphere" ? 1.15 : 1;
  currentMesh.castShadow = true;
  currentMesh.receiveShadow = true;
  scene.add(currentMesh);

  objectType.textContent = shapeNames[type];
  selectionText.textContent = shapeNames[type] + " ausgewählt";
}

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
  controls.target.set(0, 0.8, 0);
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
  createShape("box");
  document.querySelectorAll(".tool[data-shape]").forEach((item) => {
    item.classList.toggle("active", item.dataset.shape === "box");
  });
  camera.position.set(6, 5, 7);
  controls.target.set(0, 0.8, 0);
  controls.update();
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
