const wrist = 0;
const fingers = [5, 9, 13, 17];
const tracked = [0, 4, 5, 8, 9, 12, 13, 16, 17, 20];
const holdMilliseconds = 900;

function pixelDistance(a, b, canvas) {
  return Math.hypot((a.x - b.x) * canvas.width, (a.y - b.y) * canvas.height);
}

export function isOpenHand({ landmarks, canvas, geometry }) {
  const base = landmarks[wrist];
  return fingers.every(index => {
    const joint = landmarks[index + 1];
    const tip = landmarks[index + 3];
    return pixelDistance(tip, base, canvas) - pixelDistance(joint, base, canvas) >
      geometry.palmHeight * 0.18;
  });
}

export function createHoldDetector() {
  let anchor;
  let startedAt;
  let recent = [];
  return {
    reset() {
      anchor = undefined;
      recent = [];
    },
    add(frame, time) {
      const moved = anchor && tracked.some(index =>
        pixelDistance(frame.landmarks[index], anchor.landmarks[index], frame.canvas) >
          anchor.geometry.palmWidth * 0.075);
      if (!anchor || moved) {
        anchor = frame;
        startedAt = time;
        recent = [];
      }
      recent.push(frame);
      if (recent.length > 3) recent.shift();
      return recent.length === 3 && time - startedAt >= holdMilliseconds ? recent.slice() : null;
    },
  };
}
