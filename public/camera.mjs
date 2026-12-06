// てのひら日和 ― 手相のための撮影
// ・ライブ映像で「手の向き・大きさ・角度・明るさ・ピント」を確かめ、すべてそろって手が静止したら自動で撮影
// ・撮影は短い連写（5枚）。鮮明な順に最大3枚を選び、稜線マップの段階で重み付き平均してノイズを抑える
// ・画像ファイル／スマートフォン標準カメラの写真も同じ基準で確かめる
import { snapshot, inspect, inspectRobust, palmCanvas } from './vision.mjs';
import { fuseRidgeMaps, detectLines } from './palmlines.mjs';

const HOLD_MS = 750;
const BURST = 5, BURST_GAP = 110, KEEP = 3;

/** 複数枚の検査結果から鮮明な写真を選んで、線を判定する */
export function analyzeFrames(frames, { force = false } = {}) {
  const usable = frames.filter((f) => f.ridge && f.checks.hand && (force || (f.checks.size && f.checks.angle && f.checks.light)))
    .sort((a, b) => b.sharpness - a.sharpness);
  if (!usable.length) return null;
  const best = usable[0].sharpness;
  const picked = usable.filter((f) => f.sharpness >= best * 0.6).slice(0, KEEP);
  const fused = fuseRidgeMaps(picked.map((f) => f.ridge), picked.map((f) => f.sharpness));
  const det = detectLines(fused);
  return {
    det, frames: picked.length, best: picked[0],
    photo: palmCanvas(picked[0].palm),
    quality: { sharpness: Math.round(best), brightness: picked[0].quality.brightness, frames: picked.length, ratio: picked[0].quality.ratio },
    metrics: picked[0].metrics,
  };
}

export async function analyzeImageFile(file, model, expectedHand, { mission = null, baseline = null } = {}) {
  if (file.size > 30 * 1024 * 1024) throw new Error('30MB 以下の画像を選んでください');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw new Error('画像を開けませんでした。JPEG・PNG・WebP などの画像を選んでください'); }
    const canvas = snapshot(img, img.naturalWidth, img.naturalHeight, 1600);
    const r = inspectRobust(canvas, model, expectedHand, { full: true, mission, baseline });
    if (!r.landmarks) throw new Error('手のひらが見つかりませんでした。指先から手首まで写った写真を選んでください');
    if (!r.checks.hand) throw new Error(r.message);
    // 1枚目は大きさ・角度がそろっている写真だけ。追加撮影の写真は、条件がそろわなくても読みとって注意を添える
    if (!mission && (!r.checks.size || !r.checks.angle)) throw new Error(r.message);
    const out = analyzeFrames([r], { force: Boolean(mission) });
    if (!out) throw new Error(r.message);
    out.warnings = [
      mission && !(r.checks.size && r.checks.angle && r.checks.light) && `「${mission.short}」の条件がそろっていない写真です（${r.message}）`,
      !mission && !r.checks.light && '明るさが足りないか、光が強すぎます',
      !r.checks.focus && 'ピントが少し甘いようです',
    ].filter(Boolean);
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * ライブ撮影の制御
 * opts: { video, overlay, model, expectedHand, onStatus({checks, message, hold, detected}), onCaptured(result), onError(err) }
 */
export function createCapture(opts) {
  const { video, overlay, model } = opts;
  let stream = null, timer = null, holdSince = 0, anchor = null, busy = false, facing = 'user', devices = 0, lastPad = 0;
  const state = { expectedHand: opts.expectedHand, mission: null, baseline: null };

  async function start(preferFacing) {
    stop();
    facing = preferFacing || facing;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('カメラを使うには、https のページで開いてください');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    });
    const track = stream.getVideoTracks()[0];
    // 連続オートフォーカス・自動露出（対応している端末だけ）
    try {
      const caps = track.getCapabilities?.() || {};
      const adv = {};
      if (caps.focusMode?.includes('continuous')) adv.focusMode = 'continuous';
      if (caps.exposureMode?.includes('continuous')) adv.exposureMode = 'continuous';
      if (caps.whiteBalanceMode?.includes('continuous')) adv.whiteBalanceMode = 'continuous';
      if (Object.keys(adv).length) await track.applyConstraints({ advanced: [adv] });
    } catch { /* 未対応 */ }
    const settings = track.getSettings?.() || {};
    facing = settings.facingMode || facing;
    video.srcObject = stream;
    video.classList.toggle('mirror', facing === 'user');
    overlay.classList.toggle('mirror', facing === 'user');
    await video.play();
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length; } catch { devices = 1; }
    holdSince = 0; anchor = null;
    loop();
    return { facing, devices };
  }

  function stop() {
    clearTimeout(timer); timer = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) video.srcObject = null;
    clearOverlay();
  }

  function clearOverlay() {
    if (!overlay) return;
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
  }

  function drawGuide(r, ok, hold) {
    const W = video.videoWidth, H = video.videoHeight;
    if (!W) return;
    overlay.width = W; overlay.height = H;
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    const s = W / (r?.baseWidth || r?.canvas?.width || W);
    const ox = r?.offset?.x || 0, oy = r?.offset?.y || 0;
    if (r?.frame) {
      // 追加撮影：大きく写す部位を枠で示す
      if (state.mission?.region) {
        const [u0, v0, u1, v1] = state.mission.region;
        ctx.save();
        ctx.beginPath();
        [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].forEach(([u, v], i) => { const [x, y] = r.frame.map(u, v); i ? ctx.lineTo((x - ox) * s, (y - oy) * s) : ctx.moveTo((x - ox) * s, (y - oy) * s); });
        ctx.closePath();
        ctx.lineWidth = Math.max(2, W / 320); ctx.setLineDash([8, 8]);
        ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke();
        ctx.restore();
      }
      // 掌の輪郭（正規化座標の外周）を重ねる
      const ring = [[0.02, 0.0], [0.5, -0.02], [0.92, 0.08], [1.02, 0.4], [0.92, 0.88], [0.6, 1.0], [0.3, 1.0], [0.06, 0.8], [-0.06, 0.45]];
      ctx.beginPath();
      ring.forEach(([u, v], i) => { const [x, y] = r.frame.map(u, v); i ? ctx.lineTo((x - ox) * s, (y - oy) * s) : ctx.moveTo((x - ox) * s, (y - oy) * s); });
      ctx.closePath();
      ctx.lineWidth = Math.max(3, W / 260);
      ctx.setLineDash(ok ? [] : [14, 10]);
      ctx.strokeStyle = ok ? 'rgba(194,162,107,.95)' : 'rgba(201,139,139,.85)';
      ctx.stroke();
      if (ok) { ctx.fillStyle = `rgba(255,253,248,${0.12 + 0.2 * hold})`; ctx.fill(); }
    } else {
      // 手が見つからないときは、手を置く位置の目安を示す
      const cx = W / 2, cy = H * 0.55, rw = Math.min(W, H) * 0.32, rh = Math.min(W, H) * 0.36;
      ctx.setLineDash([12, 12]); ctx.lineWidth = Math.max(2, W / 360); ctx.strokeStyle = 'rgba(255,255,255,.7)';
      ctx.beginPath(); ctx.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }

  function loop() {
    timer = setTimeout(loop, 150);
    if (busy || !stream?.active || video.readyState < 2 || document.hidden) return;
    let r;
    try {
      // 近づけて拡大する追加撮影では、手が画面からはみ出すのが正しいので余白は足さない
      const pads = state.mission?.strategy === 'closeup' ? [] : [0.15];
      r = inspectRobust(snapshot(video, video.videoWidth, video.videoHeight, 720), model, state.expectedHand, { mission: state.mission, baseline: state.baseline }, pads);
      lastPad = r.offset ? 0.15 : 0;
    } catch (e) { return; }
    const now = performance.now();
    // 静止の判定：手首と中指の付け根がほとんど動いていない
    let still = false;
    if (r.landmarks) {
      const p = [r.landmarks[0], r.landmarks[9]];
      still = anchor && p.every((q, i) => Math.hypot(q.x - anchor[i].x, q.y - anchor[i].y) < 0.018);
      anchor = p;
    } else anchor = null;
    if (r.ok && still) { if (!holdSince) holdSince = now; } else holdSince = 0;
    const hold = holdSince ? Math.min(1, (now - holdSince) / HOLD_MS) : 0;
    drawGuide(r, r.ok, hold);
    opts.onStatus?.({ checks: r.checks, message: r.ok && !still ? '手を止めてください' : r.message, hold, detected: Boolean(r.landmarks) });
    if (hold >= 1) void shoot();
  }

  async function shoot(manual = false) {
    if (busy || !stream?.active) return;
    busy = true; holdSince = 0;
    opts.onStatus?.({ checks: null, message: '撮影しています。そのまま…', hold: 1, shooting: true });
    try {
      const frames = [];
      for (let i = 0; i < BURST; i++) {
        const c = snapshot(video, video.videoWidth, video.videoHeight, state.mission?.strategy === 'closeup' ? 2048 : 1600);
        if (i === 0) opts.onShutter?.();
        try { frames.push(inspectRobust(c, model, state.expectedHand, { full: true, mission: state.mission, baseline: state.baseline }, lastPad ? [lastPad] : [])); } catch { /* skip */ }
        if (i < BURST - 1) await new Promise((res) => setTimeout(res, BURST_GAP));
      }
      // 追加撮影を手動で撮ったときは、条件がそろっていなくても読みとる（見つかれば儲けもの）
      const out = analyzeFrames(frames, { force: manual && Boolean(state.mission) });
      if (out && manual && state.mission && !frames.some((f) => f.ok)) out.warnings = [`「${state.mission.short}」の条件がそろう前に撮影しました`];
      if (!out) {
        const msg = frames.find((f) => f.message)?.message || '手のひらを確かめられませんでした';
        opts.onStatus?.({ checks: frames[0]?.checks, message: msg, hold: 0, retry: true });
        busy = false;
        return;
      }
      out.manual = manual;
      stop();
      opts.onCaptured?.(out);
    } catch (e) {
      opts.onError?.(e);
    } finally {
      busy = false;
    }
  }

  return {
    start, stop, shoot: () => shoot(true),
    set expectedHand(h) { state.expectedHand = h; },
    /** 追加撮影の条件（null で通常の撮影）と、1枚目の手の形 */
    setMission(mission, baseline) { state.mission = mission; state.baseline = baseline; holdSince = 0; },
    get facing() { return facing; },
    get devices() { return devices; },
    get active() { return Boolean(stream?.active); },
  };
}
