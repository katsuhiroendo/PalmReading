// 撮影ガイドの手の形：どの画面の形でも、ガイドどおりに手を置けば自動撮影の「大きさ」の基準を満たすこと
import test from 'node:test';
import assert from 'node:assert/strict';
import { guideFrame, coverView, HAND_EXTENT } from '../public/handshape.mjs';
import { GROUPS, nextMission, captureChecks } from '../public/missions.mjs';
import { TEMPLATE } from '../public/palmlines.mjs';

// 映像の大きさ × 表示枠の形（スマートフォン縦 3:4、パソコン 4:3.4）
const CASES = [
  { W: 1920, H: 1440, cw: 400, ch: 340 },
  { W: 1920, H: 1440, cw: 300, ch: 400 },
  { W: 1440, H: 1920, cw: 300, ch: 400 },
  { W: 1280, H: 720, cw: 400, ch: 340 },
  { W: 1080, H: 1920, cw: 300, ch: 400 },
];
const exposure = { area: 0.5, mean: 150, clipped: 0 };

function metricsFor(g, W, H, mission) {
  const box = (r) => {
    const pts = [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].map(([u, v]) => g.map(u, v));
    return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  };
  const keyPts = Object.values(TEMPLATE).map(([u, v]) => g.map(u, v));
  return {
    W, H, fill: g.scale / Math.min(W, H),
    insideFrame: keyPts.every(([x, y]) => x > 0.02 * W && x < 0.98 * W && y > 0.02 * H && y < 0.98 * H),
    edgeTooClose: [[1.02, 0.4], [-0.06, 0.45], [0.5, 1.02]].some(([u, v]) => { const [x, y] = g.map(u, v); return x < 0 || y < 0 || x > W || y > H; }),
    tilt: 0, residual: 0.02, ratio: 1,
    regionBox: mission?.keep ? box(mission.keep) : [0, 0, W, H],
    gradU: 0, gradV: 0, exposure,
  };
}

test('main shot: the whole guide hand is visible and big enough for auto-capture', () => {
  for (const { W, H, cw, ch } of CASES) {
    const view = coverView(W, H, cw, ch);
    for (const hand of ['LEFT', 'RIGHT']) {
      const g = guideFrame({ W, H, view, hand });
      const [u0, v0, u1, v1] = HAND_EXTENT;
      for (const [u, v] of [[u0, v0], [u1, v0], [u0, v1], [u1, v1]]) {
        const [x, y] = g.map(u, v);
        assert.ok(x >= view.x - 1 && x <= view.x + view.w + 1 && y >= view.y - 1 && y <= view.y + view.h + 1, `${W}x${H} in ${cw}x${ch}: guide corner (${u},${v}) off screen`);
      }
      const c = captureChecks(metricsFor(g, W, H, null));
      assert.ok(c.size, `${W}x${H} in ${cw}x${ch}: size check fails (fill ${(g.scale / Math.min(W, H)).toFixed(2)})`);
    }
  }
});

test('close-up shots: the guide fills the screen exactly as the 拡大 check asks', () => {
  for (const group of GROUPS) {
    const mission = nextMission(group.lines, new Set(), 0);
    assert.equal(mission.strategy, 'closeup');
    for (const { W, H, cw, ch } of CASES) {
      const view = coverView(W, H, cw, ch);
      for (const hand of ['LEFT', 'RIGHT']) {
        const g = guideFrame({ W, H, view, hand, mission });
        const c = captureChecks(metricsFor(g, W, H, mission), mission, { ratio: 1 });
        assert.ok(c.size, `${group.id} ${hand} ${W}x${H} in ${cw}x${ch}: ${c.message} (cover ${c.cover?.toFixed(2)})`);
        // 拡大のガイドは手全体より大きい（指先は画面から出る）
        assert.ok(g.map(0.36, HAND_EXTENT[1])[1] < view.y, `${group.id}: fingertips should run off the top`);
      }
    }
  }
});

test('the guide hand is mirrored for left and right hands', () => {
  const W = 1920, H = 1440;
  const L = guideFrame({ W, H, hand: 'LEFT' }), R = guideFrame({ W, H, hand: 'RIGHT' });
  // 掌をカメラに向けた左手は映像で親指（u<0）が左、右手は右
  assert.ok(L.map(-0.4, 0.2)[0] < L.map(1, 0.2)[0]);
  assert.ok(R.map(-0.4, 0.2)[0] > R.map(1, 0.2)[0]);
  // matrix（図の座標 → 映像）と map が一致する
  for (const g of [L, R]) {
    const [a, b, c, d, e, f] = g.matrix;
    const [bx, by] = [196 + 300 * 0.3, 318 + 300 * 0.7];
    const [x, y] = g.map(0.3, 0.7);
    assert.ok(Math.abs(a * bx + c * by + e - x) < 1e-6 && Math.abs(b * bx + d * by + f - y) < 1e-6);
  }
});
