// Anycube CAD Studio – erste UI-Demo
// Hinweis: Dies ist noch keine echte CAD-Engine. Three.js und der parametrische
// CAD-Kernel werden in einem späteren Schritt eingebunden.

const tools = document.querySelectorAll(".tool[data-shape]");
const objectType = document.getElementById("objectType");
const selectionText = document.getElementById("selectionText");
const modelPreview = document.getElementById("modelPreview");

const shapeNames = { box: "Quader", cylinder: "Zylinder", sphere: "Kugel" };

tools.forEach((tool) => {
  tool.addEventListener("click", () => {
    tools.forEach((item) => item.classList.remove("active"));
    tool.classList.add("active");
    const shape = tool.dataset.shape;
    objectType.textContent = shapeNames[shape];
    selectionText.textContent = `${shapeNames[shape]} – Demo-Auswahl`;
    modelPreview.style.borderRadius = shape === "sphere" ? "50%" : "0";
    modelPreview.style.opacity = shape === "cylinder" ? "0.75" : "1";
    modelPreview.style.filter = shape === "sphere" ? "brightness(1.25)" : "none";
  });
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
  selectionText.textContent = "Kein Objekt ausgewählt";
});

document.getElementById("resetViewBtn").addEventListener("click", () => {
  modelPreview.style.borderRadius = "0";
  modelPreview.style.opacity = "1";
  modelPreview.style.filter = "none";
  selectionText.textContent = "Ansicht zurückgesetzt";
});

document.getElementById("promptBtn").addEventListener("click", () => {
  const prompt = document.getElementById("aiPrompt").value.trim();
  const status = document.getElementById("promptStatus");
  status.textContent = prompt
    ? "Anforderung lokal übernommen. Eine KI-/CAD-Anbindung ist noch nicht aktiv."
    : "Bitte zuerst eine Bauteilbeschreibung eingeben.";
});

document.getElementById("exportBtn").addEventListener("click", () => {
  alert("Der STL-/3MF-Export wird nach Einbindung der CAD-Engine ergänzt. Diese Version enthält noch keine exportierbare Geometrie.");
});
