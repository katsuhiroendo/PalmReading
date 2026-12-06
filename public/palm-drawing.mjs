import { SIZE } from "./trace.mjs";
import { luminance } from "./vision.mjs";

export const lineColors = {
  life_line: "#b72462", head_line: "#965000", heart_line: "#007c70", transverse: "#7437a1",
  fate_line: "#5140bf", sun_line: "#b64427", mercury_line: "#1763a4",
};

// Canonical palm, with thumb on the left and the normalized palm box spanning
// from the finger bases to the wrist. Both outline and overlays mirror together.
const outline = new Path2D(
  "M226 690 C232 648 228 622 206 595 C178 564 156 528 135 492 " +
  "L73 401 C58 380 58 360 72 349 C87 337 104 343 121 362 " +
  "L188 427 C202 441 210 427 205 410 C188 351 170 277 160 217 " +
  "L148 135 C144 112 152 96 170 93 C190 89 201 104 207 125 " +
  "L254 312 C260 333 274 333 273 311 L257 86 C255 60 266 44 286 43 " +
  "C310 41 323 59 324 85 L339 306 C340 324 351 325 354 307 " +
  "L371 112 C373 91 386 77 403 80 C423 82 434 97 432 120 " +
  "L418 324 C417 341 428 345 433 328 L459 193 C463 171 476 164 491 168 " +
  "C508 172 518 187 514 205 L490 400 C483 478 468 539 431 588 " +
  "C401 627 401 650 407 690 Z"
);

function strokePaths(context, paths, branches, map, width) {
  context.lineCap = "round";
  context.lineJoin = "round";
  const strokes = [...Object.entries(paths), ...Object.entries(branches)].map(([name, path]) => ({
    name, points: path.map(([x, y]) => map(x / (SIZE - 1), y / (SIZE - 1))),
  }));
  for (const [multiplier, halo] of [[1.65, true], [1, false]]) {
    context.lineWidth = width * multiplier;
    for (const { name, points } of strokes) {
      context.beginPath();
      context.moveTo(...points[0]);
      for (const point of points.slice(1)) context.lineTo(...point);
      context.strokeStyle = halo ? "#fffdf5" : lineColors[name];
      context.stroke();
    }
  }
}

export function drawDiagram(output, hand, paths, branches) {
  output.width = 580;
  output.height = 722;
  const context = output.getContext("2d");
  context.fillStyle = "#fbf8f4";
  context.fillRect(0, 0, output.width, output.height);
  if (hand === "RIGHT") {
    context.translate(output.width, 0);
    context.scale(-1, 1);
  }
  const skin = context.createLinearGradient(170, 290, 500, 680);
  skin.addColorStop(0, "#fff1e6");
  skin.addColorStop(1, "#f5dcd2");
  context.fillStyle = skin;
  context.fill(outline);
  context.strokeStyle = "#9d7972";
  context.lineWidth = 2.5;
  context.stroke(outline);
  context.clip(outline);
  strokePaths(context, paths, branches, (x, y) => [200 + 290 * x, 321 + 293 * y], 8.5);
}

export function drawPhoto(output, { canvas, geometry }, paths, branches, monochrome) {
  output.width = canvas.width;
  output.height = canvas.height;
  const context = output.getContext("2d");
  context.drawImage(canvas, 0, 0);
  if (monochrome) {
    const image = context.getImageData(0, 0, output.width, output.height);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = data[i + 1] = data[i + 2] = luminance(data[i], data[i + 1], data[i + 2]);
    }
    context.putImageData(image, 0, 0);
  }
  strokePaths(context, paths, branches, geometry.map, Math.max(6, Math.min(canvas.width, canvas.height) * 0.012));
}
