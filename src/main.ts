// The demo: ~1000 copies of a voxel model from rm-stacker, ray-marched in one
// `InstancedMesh` draw and waddling across a ground plane like ducks.
//
// The InstancedMesh is deliberately left at the identity — every duck's pose
// (position, heading, waddle rock/nod, size) lives in its per-instance matrix,
// and the DuckMaterial derives each duck's camera ray from that matrix's
// inverse. See duck-material.ts for why.

import {
  AmbientLight,
  BoxGeometry,
  DataTexture,
  DirectionalLight,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from "@random-mesh/rmsl/scene";
import { boxSize } from "./box-size";
import { defaultDuckModel } from "./default-duck";
import { DuckMaterial } from "./duck-material";
import { encodePalette, loadModel, LoadedModel } from "./load-model";
import { Dimensions3D } from "./maths";
import { solveVoxels } from "./voxel-solver";
import { DuckField, DUCK_COUNT } from "./waddle";

const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const openButton = document.querySelector<HTMLButtonElement>("#open")!;
const fileInput = document.querySelector<HTMLInputElement>("#file")!;
const status = document.querySelector<HTMLSpanElement>("#status")!;

// World-space light, shared by the ground (a scene light) and the ducks (the
// material rotates this direction into each instance's volume space).
const LIGHT_DIR = new Vector3(0.4, 0.7, 0.8).normalize();

function checkerTexture(
  cells: number,
  size: number,
  a: [number, number, number],
  b: [number, number, number],
): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const cell = size / cells;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const even = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const [r, g, bl] = even ? a : b;
      const o = (y * size + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = bl;
      data[o + 3] = 255;
    }
  }
  return new DataTexture(data, size, size);
}

const renderer = new WebGLRenderer(canvas, { antialias: true, depth: true });
renderer.setClearColor(0x87a7c9, 1);

const scene = new Scene();
scene.add(new AmbientLight(0xffffff, 0.6));
const sun = new DirectionalLight(0xfff3e0, 2.4);
sun.position.set(8, 14, 10);
scene.add(sun);

const camera = new PerspectiveCamera(50, 1, 0.1, 300);
camera.position.set(0, 6, 20);
camera.lookAt(0, 1, 0);

// Ground: a flat checkerboard, big enough to hold the field, lit by the sun.
const groundTexture = checkerTexture(24, 256, [0x3f, 0x7d, 0x42], [0x35, 0x6a, 0x38]);
const groundMaterial = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
groundMaterial.colorNode = b => {
  const map = b.sampler("uGroundMap", "sampler2D", () => groundTexture);
  return map.texture(b.uv).rgb;
};
const ground = new Mesh(new PlaneGeometry(70, 46), groundMaterial);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0;
scene.add(ground);

// The voxel volume: one shared material, one padded box geometry, drawn once
// per duck by the InstancedMesh.
const material = new DuckMaterial();
material.lightDir = [LIGHT_DIR.x, LIGHT_DIR.y, LIGHT_DIR.z];
material.lightColour = [1.0, 0.97, 0.9];
material.ambientColour = [0.35, 0.35, 0.4];
material.unlit = false;

const ducks = new InstancedMesh(undefined, material, DUCK_COUNT);
scene.add(ducks);

const duckField = new DuckField(DUCK_COUNT);

/** Push a loaded model into the material's textures and the box's geometry. */
function setModel(model: LoadedModel): void {
  const voxels = solveVoxels(model.dimensions, model.sides);

  const voxelTexture = material.voxelTexture;
  voxelTexture.image = voxels;
  voxelTexture.width = model.dimensions.width;
  voxelTexture.height = model.dimensions.height;
  voxelTexture.depth = model.dimensions.depth;
  voxelTexture.needsUpdate = true;

  // The model's own palette when its zip carried one, else the default duck
  // palette (loadModel resolves that for us).
  const paletteData = encodePalette(model.palette);
  const paletteTexture = material.paletteTexture;
  paletteTexture.image = paletteData;
  paletteTexture.width = model.palette.length;
  paletteTexture.height = 1;
  paletteTexture.needsUpdate = true;

  const normalized = Dimensions3D.normalize(model.dimensions);
  material.dimensions = [normalized.width, normalized.height, normalized.depth];
  material.voxelCount = [model.dimensions.width, model.dimensions.height, model.dimensions.depth];

  const size = boxSize(model.dimensions);
  ducks.geometry = new BoxGeometry(size.width, size.height, size.depth);

  status.textContent = `model ${model.dimensions.width}³ · ${DUCK_COUNT} ducks`;
}

// A duck of our own, so the field is already waddling before the first open.
setModel(defaultDuckModel());

// Open button → file picker → load a model saved from rm-stacker.
openButton.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) {
    return;
  }
  status.textContent = "loading…";
  try {
    setModel(await loadModel(file));
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
  fileInput.value = "";
});

// Orbit: drag spins the view, wheel zooms, and it gently turns on its own so
// the waddle is visible from every side.
const MIN_RADIUS = 6;
const MAX_RADIUS = 60;
let yaw = 0;
let pitch = 0.45;
let radius = 22;
let dragging = false;
let dragLastX = 0;
let dragLastY = 0;

canvas.addEventListener("pointerdown", event => {
  dragging = true;
  dragLastX = event.clientX;
  dragLastY = event.clientY;
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", event => {
  if (!dragging) {
    return;
  }
  yaw += (event.clientX - dragLastX) * 0.005;
  pitch = Math.max(-1.4, Math.min(1.4, pitch + (event.clientY - dragLastY) * 0.005));
  dragLastX = event.clientX;
  dragLastY = event.clientY;
});
canvas.addEventListener("pointerup", () => {
  dragging = false;
});
canvas.addEventListener(
  "wheel",
  event => {
    radius = Math.min(
      MAX_RADIUS,
      Math.max(MIN_RADIUS, radius * Math.pow(1.1, Math.sign(event.deltaY))),
    );
    event.preventDefault();
  },
  { passive: false },
);

function resize(): void {
  const width = Math.max(1, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
  const height = Math.max(1, Math.round(canvas.clientHeight * (window.devicePixelRatio || 1)));
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener("resize", resize);

let lastTime = performance.now();
function renderLoop(now: number): void {
  const time = now / 1000;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (!dragging) {
    yaw += 0.12 * dt;
  }

  duckField.update(dt, time);
  duckField.writeMatrices(ducks, time);

  camera.position.set(
    Math.sin(yaw) * Math.cos(pitch) * radius,
    Math.sin(pitch) * radius + 1.5,
    Math.cos(yaw) * Math.cos(pitch) * radius,
  );
  camera.lookAt(0, 1, 0);

  renderer.render(scene, camera);
}
renderer.setAnimationLoop(renderLoop);
