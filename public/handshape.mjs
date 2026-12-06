// てのひら日和 ― 手のひらの形（図と撮影ガイドで共通）
//
// 正規化座標：人差し指のつけ根側 u=0、小指側 u=1、指のつけ根 v=0、手首 v=1（palmlines.mjs と同じ）
// OUTLINE は BOX の座標で描いた「親指が左にくる手のひら」の輪郭。BOX.map で正規化座標から BOX の座標へ写す

export const OUTLINE = 'M226 690 C232 648 228 622 206 595 C178 564 156 528 135 492 L73 401 C58 380 58 360 72 349 C87 337 104 343 121 362 '
  + 'L188 427 C202 441 210 427 205 410 C188 351 170 277 160 217 L148 135 C144 112 152 96 170 93 C190 89 201 104 207 125 '
  + 'L254 312 C260 333 274 333 273 311 L257 86 C255 60 266 44 286 43 C310 41 323 59 324 85 L339 306 C340 324 351 325 354 307 '
  + 'L371 112 C373 91 386 77 403 80 C423 82 434 97 432 120 L418 324 C417 341 428 345 433 328 L459 193 C463 171 476 164 491 168 '
  + 'C508 172 518 187 514 205 L490 400 C483 478 468 539 431 588 C401 627 401 650 407 690 Z';
export const BOX = { w: 580, h: 722, map: (u, v) => [196 + 300 * u, 318 + 300 * v] };

// 輪郭の範囲（正規化座標）。親指の先 u≈-0.46、中指の先 v≈-0.92、手首 v≈1.24
export const HAND_EXTENT = [-0.46, -0.92, 1.07, 1.24];

/**
 * 撮影ガイドの手を、カメラ映像のどこにどの大きさで置くか。
 * W, H: 映像の大きさ。view: 画面に見えている映像の範囲 {x, y, w, h}（object-fit: cover で切れる分を除く）
 * hand: 'LEFT' | 'RIGHT'（掌をカメラに向けた手）。mission: 追加撮影の条件（closeup なら keep の範囲を画面いっぱいに）
 * 返り値: { map(u, v) → [x, y]（映像の座標）, scale（正規化座標 1 あたりの画素）, matrix: BOX → 映像 の [a, b, c, d, e, f] }
 *
 * 置き方は自動撮影の基準（vision.mjs / missions.mjs の captureChecks）を満たすようにする：
 *  ふつうの撮影 … 手全体が見える範囲に収まり、掌の高さが映像の短い辺の 30% 以上
 *  近づけて拡大 … keep の範囲が見える範囲いっぱい（縦か横の 85% 以上）に。指先や親指は画面からはみ出す
 */
export function guideFrame({ W, H, view = null, hand = 'LEFT', mission = null }) {
  const vw = view?.w || W, vh = view?.h || H;
  const vx = view?.x || 0, vy = view?.y || 0;
  // 掌をカメラに向けた左手は、映像（左右反転前）で親指が左 = u が右向き。右手はその逆
  const sx = hand === 'RIGHT' ? -1 : 1;
  let scale, cu, cv;
  if (mission?.strategy === 'closeup' && mission.keep) {
    const [u0, v0, u1, v1] = mission.keep;
    scale = Math.min(0.94 * vw / (u1 - u0), 0.94 * vh / (v1 - v0));
    cu = (u0 + u1) / 2; cv = (v0 + v1) / 2;
  } else {
    const [u0, v0, u1, v1] = HAND_EXTENT;
    scale = Math.min(0.4 * Math.min(W, H), 0.9 * vw / (u1 - u0), 0.9 * vh / (v1 - v0));
    cu = (u0 + u1) / 2; cv = (v0 + v1) / 2;
  }
  const cx = vx + vw / 2, cy = vy + vh / 2;
  const map = (u, v) => [cx + sx * scale * (u - cu), cy + scale * (v - cv)];
  // BOX の座標 (bx, by) → u = (bx-196)/300, v = (by-318)/300 → 映像の座標
  const k = scale / 300;
  const matrix = [sx * k, 0, 0, k, cx - sx * scale * (cu + 196 / 300), cy - scale * (cv + 318 / 300)];
  return { map, scale, matrix };
}

/** object-fit: cover で W×H の映像を cw×ch の枠に表示したとき、見えている映像の範囲 */
export function coverView(W, H, cw, ch) {
  if (!cw || !ch) return { x: 0, y: 0, w: W, h: H };
  const k = Math.max(cw / W, ch / H);
  const w = Math.min(W, cw / k), h = Math.min(H, ch / k);
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}
