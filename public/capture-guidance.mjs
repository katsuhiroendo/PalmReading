import { lineNames, secondaryLineNames } from "./reading.mjs";

const lines = { ...lineNames, ...secondaryLineNames };
const close = {
  detail: true, tilt: 0,
  instruction: "指の付け根から手首までを大きく写し、掌の角度を少し変えてください。",
};

export function nextCapture(features, attempt, lastWasDetail) {
  const missing = Object.keys(lines).filter(key => features[key]?.status !== "DETECTED");
  if (!missing.length) return null;
  const hasMissingDetail = missing.some(key => Object.hasOwn(secondaryLineNames, key));
  const side = Math.floor(attempt / 2) % 2 ? -1 : 1;
  const tilt = {
    detail: false, tilt: side,
    instruction: `掌をカメラに向けたまま、指先を画面の${side > 0 ? "右" : "左"}へ少し傾けてください。`,
  };
  const useClose = attempt === 1 ? hasMissingDetail : !lastWasDetail;
  return { ...(useClose ? close : tilt), missing: missing.map(key => lines[key]) };
}

function pose({ landmarks, canvas, geometry }) {
  const wrist = landmarks[0];
  const middle = landmarks[9];
  const dx = (wrist.x - middle.x) * canvas.width; // The preview is mirrored.
  const dy = (wrist.y - middle.y) * canvas.height;
  const tilt = Math.atan2(dx, dy) * 180 / Math.PI;
  return { tilt, area: geometry.palmWidth * geometry.palmHeight / (canvas.width * canvas.height) };
}

export function matchesCaptureGuide(frame, guide, before) {
  if (!guide || !before) return true;
  const current = pose(frame);
  const prior = pose(before);
  const delta = ((current.tilt - prior.tilt + 540) % 360) - 180;
  return guide.detail ? current.area > prior.area * 1.10 || Math.abs(delta) >= 8 :
    current.tilt * guide.tilt >= 10 && Math.abs(current.tilt) <= 40 && Math.abs(delta) >= 8;
}
