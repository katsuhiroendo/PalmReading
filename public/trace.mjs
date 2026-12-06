export const SIZE = 128;
const N = SIZE - 1;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const pixel = (image, x, y) => image[clamp(y, 0, N) * SIZE + clamp(x, 0, N)];
const round = value => Number(value.toFixed(3));
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Cross-sections of a crease are darker than both shoulders. Comparing four
// widths limits the effect of fine texture and gradual lighting changes.
function ridge(image, x, y, vertical) {
  const sample = offset => vertical ? pixel(image, x + offset, y) : pixel(image, x, y + offset);
  const center = (sample(-1) + 2 * sample(0) + sample(1)) / 4;
  return Math.max(0, ...[2, 3, 5, 7].map(offset =>
    Math.min(sample(-offset), sample(offset)) - center - offset * 0.23));
}

function smoothPath(path, vertical) {
  const cross = vertical ? 0 : 1;
  let offsets = path.map(point => point[cross]);
  const maxRadius = Math.max(3, Math.min(8, Math.floor(path.length / 10)));
  for (let pass = 0; pass < 5; pass++) {
    offsets = offsets.map((value, index, series) => {
      const radius = Math.min(maxRadius, index, series.length - 1 - index);
      if (!radius) return value;
      let total = 0;
      for (let step = -radius; step <= radius; step++) {
        total += series[index + step] * (radius + 1 - Math.abs(step));
      }
      return total / (radius + 1) ** 2;
    });
  }
  return path.map((point, index) => vertical ? [offsets[index], point[1]] : [point[0], offsets[index]]);
}

function evidenceOnPath(image, path, vertical, tolerance = 0) {
  return path.map(([x, y]) => {
    const center = vertical ? x : y;
    const low = Math.floor(center);
    const fraction = center - low;
    const sample = side => ridge(image, vertical ? side : x, vertical ? y : side, vertical);
    const interpolated = sample(low) * (1 - fraction) + sample(low + 1) * fraction;
    return tolerance ? Math.max(interpolated, sample(low - 1) * 0.82, sample(low + 2) * 0.82) : interpolated;
  });
}

function trace(image, { vertical = false, from, to, corridor, minSpan, faint = false }) {
  if (to - from + 1 < minSpan) return null;
  const width = to - from + 1;
  const values = new Float32Array(width * SIZE);
  const predecessor = new Int8Array(values.length).fill(-9);
  values.fill(-Infinity);
  let best = -Infinity;
  let end = 0;
  for (let step = 0; step < width; step++) {
    const axis = from + step;
    const [lo, hi, preferred] = corridor(axis / N);
    for (let side = Math.ceil(lo * N); side <= Math.floor(hi * N); side++) {
      const index = step * SIZE + side;
      const support = ridge(image, vertical ? side : axis, vertical ? axis : side, vertical);
      let previous = 0;
      for (let delta = -3; step && delta <= 3; delta++) {
        if (side + delta < 0 || side + delta > N) continue;
        const prior = index - SIZE + delta;
        const change = predecessor[prior] === -9 ? 0 : Math.abs(delta - predecessor[prior]);
        const score = values[prior] - Math.abs(delta) * 0.85 - change * 2.4;
        if (score > previous) {
          previous = score;
          predecessor[index] = delta;
        }
      }
      values[index] = previous + Math.min(support, 18) - (faint ? 2.9 : 3.8) - Math.abs(side / N - preferred) * 8;
      if (values[index] > best) {
        end = index;
        best = values[index];
      }
    }
  }
  const rawPath = [];
  for (let index = end; ; index += predecessor[index] - SIZE) {
    const axis = from + Math.floor(index / SIZE);
    const side = index % SIZE;
    rawPath.unshift(vertical ? [side, axis] : [axis, side]);
    if (predecessor[index] === -9) break;
  }
  if (rawPath.length < minSpan) return null;
  const path = smoothPath(rawPath, vertical);
  const support = evidenceOnPath(image, path, vertical, 1);
  const threshold = faint ? 3 : 4;
  const coverage = mean(support.map(value => Number(value >= threshold)));
  if (coverage < (faint ? 0.74 : 0.62) || mean(support) < (faint ? 4.2 : 5.5) ||
      mean(path.map((point, index) => distance(point, rawPath[index]))) > 2.1) return null;
  let gap = 0;
  let longestGap = 0;
  for (const value of support) {
    gap = value < threshold ? gap + 1 : 0;
    longestGap = Math.max(longestGap, gap);
  }
  return { path, coverage, support: mean(support), longestGap };
}

const regions = {
  heart_line: { from: 20, to: 118, minSpan: 46,
    corridor: x => [0.085 + 0.08 * x, 0.34 + 0.13 * x, 0.18 + 0.21 * x] },
  head_line: { from: 10, to: 116, minSpan: 48,
    corridor: x => [0.265 + 0.08 * x, 0.55 + 0.24 * x, 0.39 + 0.16 * x] },
  life_line: { vertical: true, from: 26, to: 117, minSpan: 40,
    corridor: y => [0.10 + 0.10 * y, 0.43 + 0.11 * y, 0.22 + 0.16 * Math.sin(Math.PI * y)] },
};
const secondary = {
  fate_line: { vertical: true, from: 36, to: 117, minSpan: 40,
    corridor: () => [0.44, 0.66, 0.54] },
  sun_line: { vertical: true, from: 11, to: 75, minSpan: 28,
    corridor: y => [0.61 + 0.04 * y, 0.81 + 0.04 * y, 0.71 + 0.04 * y] },
  mercury_line: { vertical: true, from: 23, to: 81, minSpan: 29,
    corridor: y => [0.83 - 0.09 * y, 0.94 - 0.045 * y, 0.89 - 0.07 * y] },
};
const allRegions = { ...regions, ...secondary };
const supplementaryZones = { fate_line: "MID_PALM", sun_line: "UNDER_RING", mercury_line: "UNDER_LITTLE" };

const recoveryRegions = {
  heart_line: { span: 36, sides: [-0.09, -0.035, 0.045] },
  head_line: { span: 38, sides: [-0.065, 0.025, 0.10] },
  life_line: { span: 32, sides: [-0.085, 0.035, 0.10] },
  fate_line: { span: 23, sides: [-0.05, 0, 0.055], anchor: [0.44, 0.64] },
  sun_line: { span: 19, sides: [-0.038, 0, 0.04], anchor: [0.645, 0.81] },
  mercury_line: { span: 18, sides: [-0.035, 0, 0.04], anchor: [0.815, 0.94] },
};

function similarity(a, b, tolerance = 5) {
  const close = (first, second) => mean(first.map(point =>
    Number(second.some(other => distance(point, other) <= tolerance))));
  return Math.min(close(a, b), close(b, a));
}

function recoverLine(name, config, whole, close, existing, independent) {
  if (!independent && whole.length + close.length < 2) return null;
  const { span, sides, anchor } = recoveryRegions[name];
  const variants = sides.map(shift => ({
    ...config, faint: true, from: Math.max(9, config.from - 9),
    to: Math.min(N - 8, config.to + 8), minSpan: span,
    corridor(axis) {
      const [, , center] = config.corridor(axis);
      const preferred = center + shift;
      const halfWidth = anchor ? 0.049 : 0.078;
      return [clamp(preferred - halfWidth, 0.075, 0.93), clamp(preferred + halfWidth, 0.075, 0.94), preferred];
    },
  }));
  const tracks = image => variants.map(variant => trace(image, variant)).filter(item => {
    if (!item || item.longestGap > Math.max(3, item.path.length * 0.17)) return false;
    if (!anchor) return true;
    const [x] = item.path[0];
    return x / N >= anchor[0] && x / N <= anchor[1];
  });
  const wide = whole.map(tracks);
  const zoomed = close.map(tracks);
  const votes = (path, groups) => groups.filter(group => group.some(item =>
    similarity(path, item.path, 4) >= 0.74)).length;
  const duplicates = path => Object.values(existing).some(other =>
    mean(path.map(point => Number(other.some(used => distance(point, used) <= 5)))) > 0.43);
  return [...wide.flat(), ...zoomed.flat()].filter(item => !duplicates(item.path)).map(item => ({
    ...item, wide: votes(item.path, wide), close: votes(item.path, zoomed),
  })).filter(item => independent || (item.wide >= Math.ceil(whole.length * 2 / 3) &&
    (item.wide >= 2 || item.close >= Math.ceil(Math.max(1, close.length) * 2 / 3))))
    .sort((a, b) => (b.wide + b.close) - (a.wide + a.close) || b.wide - a.wide ||
      b.coverage - a.coverage || b.support - a.support)[0] ?? null;
}

function findFork(image, path, vertical) {
  const axis = vertical ? 1 : 0;
  const cross = 1 - axis;
  const start = path[Math.floor(path.length * 0.55)];
  const end = path.at(-1);
  const primary = new Map(path.map(point => [point[axis], point[cross]]));
  const alternatives = [-1, 1].map(direction => trace(image, {
    vertical, from: start[axis], to: Math.min(N - 7, end[axis] + 4), minSpan: 13,
    corridor: position => {
      const step = Math.round(position * N);
      const center = primary.get(step) ?? end[cross];
      const gap = Math.min(6, Math.floor((step - start[axis]) / 3));
      const edges = [center + direction * gap, center + direction * 24].sort((a, b) => a - b);
      return [clamp(edges[0], 7, N - 7) / N, clamp(edges[1], 7, N - 7) / N,
        clamp(center + direction * (gap + 2), 7, N - 7) / N];
    },
  })).filter(alternate => {
    if (!alternate || alternate.support < 7) return false;
    const first = alternate.path[0];
    const last = alternate.path.at(-1);
    return first[axis] - start[axis] <= 8 &&
      Math.abs(first[cross] - primary.get(first[axis])) <= 4 &&
      Math.abs(last[axis] - end[axis]) <= 13 &&
      Math.abs(last[cross] - (primary.get(last[axis]) ?? end[cross])) >= 7;
  });
  return alternatives.sort((a, b) => b.support - a.support)[0]?.path;
}

function measure(path) {
  const points = path.map(point => point.map(value => value / N));
  const start = points[0];
  const end = points.at(-1);
  const tail = points[Math.floor((points.length - 1) * 0.8)];
  const length = points.slice(1).reduce((sum, point, index) => sum + distance(point, points[index]), 0);
  const chord = distance(start, end);
  const initial = points[Math.ceil((points.length - 1) * 0.2)];
  return {
    start_norm: start.map(round),
    end_norm: end.map(round),
    length_norm: round(Math.min(1, length / Math.SQRT2)),
    start_angle_degrees: round(Math.atan2(start[1] - initial[1], initial[0] - start[0]) * 180 / Math.PI),
    end_angle_degrees: round(Math.atan2(tail[1] - end[1], end[0] - tail[0]) * 180 / Math.PI),
    curvature_score: round(Math.max(...points.map(([x, y]) =>
      Math.abs((end[0] - start[0]) * (y - start[1]) - (end[1] - start[1]) * (x - start[0])) / chord))),
    max_x: round(Math.max(...points.map(([x]) => x))),
    branch_type: "UNASSESSED",
  };
}

function endZone(name, [x, y], indexRoot) {
  if (name === "life_line") return y > 0.85 ? "WRIST" : y <= 0.60 ? "MID_PALM" : "LOWER_PALM";
  if (name === "head_line") return y <= 0.55 ? "HORIZONTAL" : y > 0.65 ? "LOWER_ULNAR" : "MID_PALM";
  if (y > 0.35) return "UNASSESSED";
  const index = indexRoot ?? 0.23;
  if (x <= index + 0.07) return "UNDER_INDEX";
  if (x < 0.46) return "BETWEEN_INDEX_MIDDLE";
  return x <= 0.57 ? "UNDER_MIDDLE" : "UNASSESSED";
}

export function medianPlane(planes) {
  if (planes.length === 1) return planes[0];
  const merged = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < merged.length; i++) {
    const sorted = planes.map(image => image[i]).sort((a, b) => a - b);
    merged[i] = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  }
  return merged;
}

export function analyze(planes, indexRoot, closePlanes = [], independent = false) {
  const frames = planes.map(image => Object.fromEntries(Object.entries(allRegions).map(
    ([key, config]) => [key, trace(image, config)])));
  const merged = medianPlane(planes);
  const paths = {};
  const branches = {};
  const features = {};
  for (const [name, config] of Object.entries(allRegions)) {
    const isSecondary = Object.hasOwn(secondary, name);
    const minimum = Math.ceil(planes.length * 2 / 3);
    const mergedTrace = trace(merged, config);
    const vote = path => frames.reduce((count, frame) => count + Number(Boolean(
      frame[name] && similarity(path, frame[name].path, 5) >= 0.72)), 0);
    const candidates = independent ? [mergedTrace, ...frames.map(frame => frame[name])].filter(Boolean) : [mergedTrace].filter(Boolean);
    const ranked = candidates.map(candidate => ({ candidate, matches: vote(candidate.path) }))
      .sort((a, b) => b.matches - a.matches || b.candidate.coverage - a.candidate.coverage);
    const best = ranked[0];
    const wholeCandidate = best?.candidate;
    const matches = best?.matches ?? 0;
    const agreement = wholeCandidate && mean(frames.map(frame =>
      frame[name] ? similarity(wholeCandidate.path, frame[name].path) : 0));
    const zoom = closePlanes.map(plane => trace(plane, config)).filter(Boolean);
    const closeCandidate = zoom.find(item => zoom.filter(other => similarity(item.path, other.path, 4) >= 0.70).length >=
      Math.ceil(closePlanes.length * 2 / 3));
    const matchesWhole = closeCandidate && wholeCandidate && similarity(closeCandidate.path, wholeCandidate.path, 5) >= 0.70;
    const visibleInWhole = closeCandidate && !wholeCandidate && !isSecondary &&
      mean(evidenceOnPath(merged, closeCandidate.path, Boolean(config.vertical)).map(value => Number(value >= 4))) >= 0.54;
    const useClose = (matchesWhole || visibleInWhole) && closeCandidate.coverage >= 0.70 &&
      (!independent || planes.length === 1 || vote(closeCandidate.path) >= minimum);
    const accepted = item => !isSecondary || (item.coverage >= 0.75 && item.support >= 8 &&
      !Object.values(paths).some(path =>
        mean(item.path.map(point => Number(path.some(other => distance(point, other) <= 5)))) > 0.35));
    const zoomVote = path => zoom.filter(item => similarity(path, item.path, 5) >= 0.72).length;
    const byCapture = independent ? [...candidates, ...zoom].filter(accepted).map(candidate => ({
      candidate, whole: vote(candidate.path), close: zoomVote(candidate.path),
    })).filter(item => item.whole + item.close > 0).sort((a, b) =>
      (b.whole + b.close) - (a.whole + a.close) || b.whole - a.whole ||
      b.candidate.coverage - a.candidate.coverage)[0] : null;
    const candidate = independent ? byCapture?.candidate : useClose ? closeCandidate : wholeCandidate;
    const followsAnotherLine = isSecondary && candidate && Object.values(paths).some(path =>
      mean(candidate.path.map(point => Number(path.some(other => distance(point, other) <= 5)))) > 0.35);
    const captureEvidence = independent ? { matching_captures: matches, examined_captures: planes.length } : {};
    if (!candidate || (!independent && agreement < (isSecondary ? 0.7 : 0.58) && !useClose) || followsAnotherLine ||
      (isSecondary && (candidate.coverage < 0.75 || candidate.support < 8))) {
      features[name] = { status: "UNRESOLVED", ...captureEvidence };
      continue;
    }
    const path = name === "heart_line" || isSecondary ? [...candidate.path].reverse() : candidate.path;
    paths[name] = path;
    const geometry = measure(path);
    features[name] = {
      status: "DETECTED", ...geometry,
      end_zone: isSecondary ? supplementaryZones[name] :
        endZone(name, geometry.end_norm, indexRoot),
      coverage: round(candidate.coverage), agreement: planes.length > 1 && wholeCandidate ? round(agreement) : null,
      detail_confirmed: independent ? byCapture.whole > 0 && byCapture.close > 0 : Boolean(useClose),
      ...(independent ? {
        ...captureEvidence, matching_captures: byCapture.whole, matching_close_captures: byCapture.close,
      } : {}),
      longest_weak_run_ratio: round(candidate.longestGap / path.length),
    };
    if (name === "heart_line") {
      const mid = path[Math.floor(path.length / 2)];
      const tip = path.at(-1);
      features[name].upward_turn = round((mid[1] - tip[1]) / N);
    }
    if (name !== "heart_line" && !isSecondary) {
      const branch = findFork(merged, path, config.vertical);
      const verified = branch && planes.filter((plane, index) => {
        const individual = frames[index][name];
        if (!individual) return false;
        const alternative = findFork(plane, individual.path, config.vertical);
        return alternative && similarity(branch, alternative) > 0.62;
      }).length;
      if (verified >= (independent ? minimum : Math.min(2, planes.length))) {
        branches[name] = branch;
        features[name].branch_length_norm = measure(branch).length_norm;
        features[name].branch_type = name === "head_line" ? "WRITERS_FORK" :
          branch.at(-1)[0] > path.at(-1)[0] ? "FORK_OUTWARD" : "FORK_INWARD";
      }
    }
  }
  for (const [name, config] of Object.entries(allRegions)) {
    if (features[name].status === "DETECTED") continue;
    const result = recoverLine(name, config, planes, closePlanes, paths, independent);
    if (!result) continue;
    const path = name === "heart_line" || Object.hasOwn(secondary, name) ? [...result.path].reverse() : result.path;
    const geometry = measure(path);
    paths[name] = path;
    features[name] = {
      status: "DETECTED", ...geometry,
      end_zone: supplementaryZones[name] ?? endZone(name, geometry.end_norm, indexRoot),
      coverage: round(result.coverage), agreement: null, search_mode: "RECOVERY",
      detail_confirmed: result.wide > 0 && result.close > 0,
      matching_captures: result.wide, matching_close_captures: result.close, examined_captures: planes.length,
      longest_weak_run_ratio: round(result.longestGap / path.length),
    };
    if (name === "heart_line") {
      features[name].upward_turn = round((path[Math.floor(path.length / 2)][1] - path.at(-1)[1]) / N);
    }
  }
  const head = paths.head_line;
  const heart = paths.heart_line;
  const life = paths.life_line;
  const shared = head && heart && similarity(head, heart, 4) >= 0.85;
  const spansPalm = shared && head[0][0] < N * 0.23 && head.at(-1)[0] > N * 0.77;
  features.special_marks = {
    transverse_crease: spansPalm ? "CANDIDATE" : head && heart && !shared ? "SEPARATE" : "UNRESOLVED",
  };
  if (shared) {
    features.head_line = { status: "UNRESOLVED" };
    features.heart_line = { status: "UNRESOLVED" };
    paths.transverse = head;
    delete paths.head_line;
    delete paths.heart_line;
    delete branches.head_line;
  } else if (head && life) {
    features.head_line.start_gap_norm = round(distance(head[0], life[0]) / N);
    const prefix = head.slice(0, Math.ceil(head.length / 3));
    const firstSeparate = prefix.findIndex(point => !life.some(other => distance(point, other) <= 4));
    features.head_line.start_overlap_distance = round(
      (firstSeparate === -1 ? prefix.length : firstSeparate) / N);
  }
  return { paths, branches, features };
}

// Coordinates use the index-to-little direction, independent of handedness labels.
export function palmGeometry(landmarks, width, height) {
  const points = landmarks.map(({ x, y }) => [x * width, y * height]);
  const wrist = points[0];
  const middle = points[9];
  const index = points[5];
  const little = points[17];
  const unit = (a, b) => a.map((value, i) => (value - b[i]) / distance(a, b));
  const vertical = unit(wrist, middle);
  let horizontal = [vertical[1], -vertical[0]];
  const dot = (from, to, axis) => axis[0] * (to[0] - from[0]) + axis[1] * (to[1] - from[1]);
  const facingHand = dot(index, little, horizontal) < 0 ? "RIGHT" : "LEFT";
  if (facingHand === "RIGHT") horizontal = horizontal.map(value => -value);
  const palmWidth = dot(index, little, horizontal) * 1.24;
  const palmHeight = distance(middle, wrist);
  return {
    palmWidth, palmHeight, facingHand, indexRoot: 0.5 + dot(middle, index, horizontal) / palmWidth,
    map: (x, y) => middle.map((value, i) =>
      value + (x - 0.5) * palmWidth * horizontal[i] + y * palmHeight * vertical[i]),
  };
}
