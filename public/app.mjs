import { analyze, medianPlane } from "./trace.mjs";
import { inspect, loadModel, snapshot } from "./vision.mjs";
import { createHoldDetector, isOpenHand } from "./auto-capture.mjs";
import { compareHands, handNames, lineNames, secondaryLineNames, lineReading, overallReading, topicReadings } from "./reading.mjs";
import { calendarReading } from "./calendar-reading.mjs";
import { drawDiagram, drawPhoto, lineColors as colors } from "./palm-drawing.mjs";
import { matchesCaptureGuide, nextCapture } from "./capture-guidance.mjs";

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(element => [element.id, element]));
const $ = id => ui[id];
const controls = ["camera", "take", "stop", "pick", "hand", "dominant", "theme", "reset", "download", "auto", "next-hand", "show-right", "show-left", "birthdate", "birthtime", "previous-question", "next-question", "choose-hand", "add-photo", "close-up", "view-diagram", "view-photo", "view-detail", "guided-next"];
const allLineNames = { ...lineNames, ...secondaryLineNames, transverse: "横断線" };
const defaultCaption = $("caption").textContent;
const cameraGuide = "手のひらを正面に向け、指を開いてください。";
const holdGuide = "手を認識しました。そのまま静止してください。";
let stream;
let watcher;
let report;
const records = new Map();
let displayedHand;
let captureDetail = false;
let guidance;
let library;
let busy = false;
let generation = 0;
const questionSteps = [...document.querySelectorAll("[data-question]")];
const captureStep = questionSteps.length - 1;
let question = 0;
let changingHand = false;

function updateCaptureTitle() {
  const hand = $("hand").value;
  const previous = records.get(hand);
  const count = (captureDetail ? previous?.closeTakes.length : previous?.wholeTakes.length) ?? 0;
  $("capture-title").textContent = `${handNames[hand]}の${captureDetail ? "アップ" : "全体"}を撮影${count ? `（${count + 1}回目）` : ""}`;
}

const selectedRecord = () => records.get($("hand").value);
const detailBase = () => captureDetail ? selectedRecord() : undefined;
const captureGuide = () => guidance?.instruction ?? (captureDetail ? "指の付け根から手首までを大きく写してください。" :
  selectedRecord() ? "同じ手を開き直し、前の写真とは光の当たり方を少し変えて撮影してください。" : cameraGuide);

function setGuidance(next) {
  guidance = next;
  const status = $("capture-guidance");
  status.hidden = !next;
  status.textContent = next ? `未確認 ${next.missing.join("、")}` : "";
}

function showQuestion(index, focus = true) {
  if (index !== captureStep && stream) {
    closeCamera();
    if (displayedHand) showReading(displayedHand);
    else setStage("default");
  }
  question = index;
  questionSteps.forEach((step, position) => { step.hidden = position !== index; });
  const step = questionSteps[index];
  const choices = step.dataset.choices;
  if (choices) {
    step.querySelectorAll("[data-choice]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.choice === $(choices).value));
    });
  }
  $("step-progress").textContent = index === captureStep ? "撮影" : `質問 ${index + 1} / ${captureStep}`;
  $("previous-question").hidden = index === 0;
  $("choose-hand").hidden = index !== captureStep;
  $("next-question").hidden = Boolean(choices) || index === captureStep;
  updateDateAction();
  updateCaptureTitle();
  if (focus) step.querySelector("h2, input:not([type='hidden'])")?.focus();
}

function updateDateAction() {
  if (question === 3) $("next-question").textContent = $("birthdate").value ? "次へ" : "スキップ";
  if (question === 4) $("next-question").textContent = $("birthtime").value ? "撮影へ" : "時刻不明で進む";
}

for (const [index, step] of questionSteps.entries()) {
  step.addEventListener("click", event => {
    const button = event.target.closest("button[data-choice]");
    if (!button || index !== question || busy) return;
    $(step.dataset.choices).value = button.dataset.choice;
    const next = changingHand ? captureStep : index + 1;
    changingHand = false;
    showQuestion(next);
  });
}
$("birthdate").addEventListener("input", updateDateAction);
$("birthtime").addEventListener("input", updateDateAction);

$("next-question").addEventListener("click", () => {
  const field = questionSteps[question].querySelector("input");
  if (field && !field.reportValidity()) return;
  const next = question === 3 && !$("birthdate").value ? captureStep : question + 1;
  showQuestion(next);
});
$("previous-question").addEventListener("click", () => {
  const previous = question === captureStep && !$("birthdate").value ? 3 : question - 1;
  showQuestion(previous);
});
$("choose-hand").addEventListener("click", () => {
  captureDetail = false;
  setGuidance(null);
  changingHand = true;
  showQuestion(0);
});

function getLibrary() {
  library ??= fetch("./knowledge.json").then(response => {
    if (!response.ok) throw new Error("鑑定ルールを読み込めませんでした。");
    return response.json();
  }).catch(error => {
    library = null;
    throw error;
  });
  return library;
}

function setStage(stage) {
  $("preview").hidden = stage !== "camera";
  $("framing").hidden = stage !== "camera";
  $("illustration").hidden = stage !== "default";
  $("review").hidden = stage !== "result";
  $("review-options").hidden = stage !== "result";
  $("line-legend").hidden = stage !== "result" || !$("line-legend").children.length;
  $("camera").hidden = stage === "camera";
  $("stop").hidden = stage !== "camera";
  $("take").hidden = stage !== "camera";
  if (stage !== "result") $("caption").textContent = stage === "camera" ? captureGuide() : defaultCaption;
}

function closeCamera() {
  stopAutoCapture();
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  $("preview").srcObject = null;
}

function stopAutoCapture() {
  clearTimeout(watcher?.timer);
  watcher = null;
  $("framing").removeAttribute("data-ready");
}

async function startAutoCapture() {
  stopAutoCapture();
  if (!$("auto").checked || !stream?.active) return;
  const session = {};
  watcher = session;
  const video = $("preview");
  const hold = createHoldDetector();
  let lastVideoTime = -1;
  const show = message => {
    if ($("status").textContent !== message) $("status").textContent = message;
  };
  let model;
  try {
    model = await loadModel();
  } catch (error) {
    if (watcher === session && !busy) show(cameraError(error));
    return;
  }
  function check() {
    if (watcher !== session || !stream?.active) return;
    session.timer = setTimeout(check, 240);
    if (busy || document.hidden || $("library").open || video.readyState < 2) {
      hold.reset();
      $("framing").removeAttribute("data-ready");
      return;
    }
    if (video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    let frame;
    try {
      frame = inspect(snapshot(video, video.videoWidth, video.videoHeight), model, $("hand").value, detailBase()?.display);
    } catch (error) {
      hold.reset();
      $("framing").removeAttribute("data-ready");
      show(cameraError(error));
      return;
    }
    if (!captureDetail && !isOpenHand(frame)) {
      hold.reset();
      $("framing").removeAttribute("data-ready");
      show(cameraGuide);
      return;
    }
    if (!matchesCaptureGuide(frame, guidance, selectedRecord()?.lastFrame)) {
      hold.reset();
      $("framing").removeAttribute("data-ready");
      show(captureGuide());
      return;
    }
    $("framing").setAttribute("data-ready", "");
    show(holdGuide);
    const ready = hold.add(frame, performance.now());
    if (!ready) return;
    stopAutoCapture();
    void run("自動撮影しました。掌線を照合しています…", async isCurrent => {
      const knowledge = await getLibrary();
      if (isCurrent()) finishReading(ready, "camera", knowledge, "auto");
    });
  }
  check();
}
function clearResult() {
  report = null;
  $("results").hidden = true;
  $("review").width = 0;
  $("review").height = 0;
}
function reset() {
  closeCamera();
  records.clear();
  displayedHand = undefined;
  captureDetail = false;
  setGuidance(null);
  clearResult();
  $("hand").value = "RIGHT";
  $("dominant").value = "";
  $("theme").value = "any";
  $("birthdate").value = "";
  $("birthtime").value = "";
  changingHand = false;
  showQuestion(0, false);
  renderProgress();
  setStage("default");
  $("status").textContent = "";
}
function cameraError(error) {
  if (error.name === "NotAllowedError") return "ブラウザとPCの設定でカメラを許可してください。画像からも鑑定できます。";
  if (error.name === "NotFoundError") return "カメラが見つかりません。接続を確認するか、画像を選んでください。";
  if (error.name === "NotReadableError") return "カメラを使えませんでした。他のアプリで使用中か確認してください。";
  return error.message || "処理に失敗しました。もう一度お試しください。";
}

async function run(message, action) {
  if (busy) return;
  const current = ++generation;
  busy = true;
  controls.forEach(id => { $(id).disabled = true; });
  $("status").textContent = message;
  try {
    await action(() => current === generation);
  } catch (error) {
    if (current === generation) $("status").textContent = cameraError(error);
  } finally {
    busy = false;
    controls.forEach(id => { $(id).disabled = false; });
  }
}

async function openCamera() {
  await run("カメラを開いています…", async isCurrent => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("カメラを使うには localhost または HTTPS で開いてください。");
    const nextStream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { width: { ideal: 1280 }, height: { ideal: 960 }, facingMode: "user" },
    });
    if (!isCurrent()) {
      nextStream.getTracks().forEach(track => track.stop());
      return;
    }
    closeCamera();
    stream = nextStream;
    try {
      $("preview").srcObject = stream;
      await $("preview").play();
      if (!isCurrent()) return;
    } catch (error) {
      closeCamera();
      throw error;
    }
    clearResult();
    setStage("camera");
    $("status").textContent = captureGuide();
  });
  if (!$("take").hidden) {
    $("take").focus();
    void startAutoCapture();
  }
}

$("camera").addEventListener("click", openCamera);
$("next-hand").addEventListener("click", () => {
  captureDetail = false;
  setGuidance(null);
  $("hand").value = records.has("RIGHT") ? "LEFT" : "RIGHT";
  showQuestion(captureStep, false);
  $("status").textContent = `${handNames[$("hand").value]}を選びました。カメラか画像で撮影を続けてください。`;
  $("camera").focus();
});
function addCapture(detail, guide = null) {
  if (!displayedHand) return;
  captureDetail = detail;
  setGuidance(guide);
  $("hand").value = displayedHand;
  showQuestion(captureStep, false);
  $("status").textContent = captureGuide();
  $("camera").focus();
}
$("add-photo").addEventListener("click", () => addCapture(false));
$("close-up").addEventListener("click", () => addCapture(true));
$("guided-next").addEventListener("click", () => {
  const record = records.get(displayedHand);
  if (!record) return;
  const guide = nextCapture(record.handReport.features, record.wholeTakes.length + record.closeTakes.length, record.lastWasDetail);
  if (guide) addCapture(guide.detail, guide);
});
for (const [id, view] of [["view-diagram", "diagram"], ["view-photo", "photo"], ["view-detail", "detail"]]) {
  $(id).addEventListener("click", () => showReview(view));
}
function syncMonochrome() {
  $("preview").classList.toggle("monochrome", $("monochrome").checked);
  if ($("review").hidden) return;
  if ($("view-photo").getAttribute("aria-pressed") === "true") showReview("photo");
  if ($("view-detail").getAttribute("aria-pressed") === "true") showReview("detail");
}
$("monochrome").addEventListener("change", syncMonochrome);
syncMonochrome();
$("birthdate").addEventListener("change", renderCalendar);
$("birthtime").addEventListener("change", renderCalendar);
$("show-right").addEventListener("click", () => showReading("RIGHT"));
$("show-left").addEventListener("click", () => showReading("LEFT"));

$("auto").addEventListener("change", () => {
  if (!stream?.active) return;
  $("status").textContent = $("auto").checked ? captureGuide() : "準備ができたら「撮影して鑑定」を押してください。";
  void startAutoCapture();
});
$("preview").addEventListener("emptied", () => {
  if (!stream?.active) stopAutoCapture();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopAutoCapture();
  else if (stream?.active && !busy) void startAutoCapture();
});

$("stop").addEventListener("click", () => {
  closeCamera();
  setGuidance(null);
  captureDetail = false;
  updateCaptureTitle();
  if (displayedHand) showReading(displayedHand);
  else setStage("default");
  $("status").textContent = "";
  $("camera").focus();
});
$("reset").addEventListener("click", () => { reset(); $("hand-question").focus(); });
$("pick").addEventListener("click", () => $("file").click());
window.addEventListener("pagehide", () => { generation++; reset(); });

$("take").addEventListener("click", () => run("手を動かさず、そのままお待ちください…", async isCurrent => {
  const frames = [];
  for (let i = 0; i < 3; i++) {
    const video = $("preview");
    if (!isCurrent()) return;
    if (!video.videoWidth || !stream?.active) throw new Error("カメラの映像を取得できません。開き直してください。");
    frames.push(snapshot(video, video.videoWidth, video.videoHeight));
    if (i < 2) await new Promise(resolve => setTimeout(resolve, 190));
  }
  $("status").textContent = "3枚の画像から掌線を照合しています…";
  await readFrames(frames, "camera", isCurrent);
}));

$("file").addEventListener("change", () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  void run("画像を解析しています…", async isCurrent => {
    if (file.size > 24 * 1024 * 1024) throw new Error("24 MB 以下の画像を選んでください。");
    const digest = crypto.subtle && await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const fingerprint = digest && Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    if (fingerprint && [...records.values()].some(record =>
      [...record.wholeTakes, ...record.closeTakes].some(take => take.fingerprint === fingerprint))) {
      throw new Error("この写真は取り込み済みです。同じ手を別に撮影した写真を選んでください。");
    }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
      } catch {
        throw new Error("画像を開けませんでした。JPEG、PNG、WebP などの画像を選んでください。");
      }
      if (isCurrent()) await readFrames([snapshot(image, image.naturalWidth, image.naturalHeight)], "image", isCurrent, fingerprint);
    } finally {
      URL.revokeObjectURL(url);
    }
  });
});

async function readFrames(frames, input, isCurrent, fingerprint) {
  const [knowledge, model] = await Promise.all([getLibrary(), loadModel()]);
  if (!isCurrent()) return;
  const valid = [];
  let failure;
  for (const frame of frames) {
    try {
      const base = detailBase();
      const expected = input === "camera" ? $("hand").value : selectedRecord()?.display.geometry.facingHand;
      const inspected = inspect(frame, model, expected, base?.display);
      if (input === "camera" && !matchesCaptureGuide(inspected, guidance, selectedRecord()?.lastFrame)) {
        throw new Error(captureGuide());
      }
      valid.push(inspected);
    } catch (error) {
      failure = error;
    }
  }
  if (valid.length < Math.min(2, frames.length)) throw failure;
  finishReading(valid, input, knowledge, input === "camera" ? "manual" : null, fingerprint);
}

function finishReading(valid, input, knowledge, captureMode, fingerprint) {
  const previous = selectedRecord();
  const detail = Boolean(detailBase());
  const display = previous?.display ?? valid[0];
  const take = {
    plane: medianPlane(valid.map(frame => frame.gray)), input, frames_analyzed: valid.length,
    ...(captureMode && { capture_mode: captureMode }), ...(fingerprint && { fingerprint }),
  };
  const wholeTakes = [...(previous?.wholeTakes ?? []), ...(detail ? [] : [take])];
  const closeTakes = [...(previous?.closeTakes ?? []), ...(detail ? [take] : [])];
  const { paths, branches, features } = analyze(
    wholeTakes.map(item => item.plane), display.geometry.indexRoot, closeTakes.map(item => item.plane), true);
  const hand = $("hand").value;
  const handReport = {
    version: 1,
    knowledge_version: knowledge.version,
    input: wholeTakes[0].input,
    ...(wholeTakes[0].capture_mode && { capture_mode: wholeTakes[0].capture_mode }),
    frames_analyzed: wholeTakes.reduce((total, item) => total + item.frames_analyzed, 0),
    captures_analyzed: wholeTakes.length,
    ...(closeTakes.length && { close_up: {
      input: closeTakes[0].input,
      frames_analyzed: closeTakes.reduce((total, item) => total + item.frames_analyzed, 0),
      captures_analyzed: closeTakes.length,
    } }),
    hand_selected: hand,
    dominant_hand: $("dominant").value || null,
    theme: $("theme").value,
  };
  handReport.features = features;
  handReport.overall_reading = overallReading(knowledge, features);
  handReport.readings = topicReadings(knowledge.topics, features);
  const { canvas, landmarks, geometry } = valid[0];
  const lastFrame = { canvas: { width: canvas.width, height: canvas.height }, landmarks, geometry };
  records.set(hand, { display, wholeTakes, closeTakes, detail: detail ? valid[0] : previous?.detail,
    lastFrame, lastWasDetail: detail, paths, branches, knowledge, handReport });
  const next = nextCapture(features, wholeTakes.length + closeTakes.length, detail);
  if (next && input === "camera" && stream?.active) {
    displayedHand = hand;
    captureDetail = next.detail;
    setGuidance(next);
    updateCaptureTitle();
    renderProgress();
    setStage("camera");
    $("status").textContent = next.instruction;
    void startAutoCapture();
    return;
  }
  closeCamera();
  setGuidance(null);
  captureDetail = false;
  showReading(hand);
  if (!records.has("LEFT")) $("hand").value = "LEFT";
  else if (!records.has("RIGHT")) $("hand").value = "RIGHT";
  updateCaptureTitle();
  const both = records.size === 2;
  const confirmed = Object.values(features).filter(line => line.matching_close_captures > 0).length;
  $("status").textContent = !next ? "6線を確認しました。撮影を終了しました。" : detail ? (confirmed ? `アップ写真で${confirmed}本の線を確認しました。` :
    "アップ写真では線を確認できませんでした。全体写真から確認できた結果を表示しています。") :
    Object.keys(paths).length ? `${handNames[hand]}の全体写真を${wholeTakes.length}回分解析しました。${!both && wholeTakes.length < 3 ? "別の写真を追加すると線を照合できます。" : ""}` :
    "線がはっきりしないか、写真間で一致しませんでした。光の当たり方を変えて写真を追加してください。";
  $("result-title").focus();
}

function renderProgress() {
  for (const [hand, id] of [["RIGHT", "right-progress"], ["LEFT", "left-progress"]]) {
    const record = records.get(hand);
    const status = !record ? "未撮影" : `全体${record.wholeTakes.length}回${record.closeTakes.length ? `・アップ${record.closeTakes.length}回` : ""}`;
    $(id).textContent = `${handNames[hand]}・${status}`;
    $(id).classList.toggle("complete", Boolean(record));
  }
}

function showReading(hand) {
  const record = records.get(hand);
  if (!record) return;
  displayedHand = hand;
  report = record.handReport;
  render(record.knowledge);
  setStage("result");
  showReview("diagram");
  renderProgress();
  $("hand-picker").hidden = records.size !== 2;
  $("show-right").setAttribute("aria-pressed", String(hand === "RIGHT"));
  $("show-left").setAttribute("aria-pressed", String(hand === "LEFT"));
  $("next-hand").hidden = records.size !== 1;
  $("next-hand").textContent = records.has("RIGHT") ? "左手の撮影へ" : "右手の撮影へ";
  $("add-photo").textContent = `${handNames[hand]}の全体写真を追加`;
  $("close-up").textContent = record.detail ? "アップ写真を追加" : `${handNames[hand]}のアップ撮影へ`;
  const next = nextCapture(report.features, record.wholeTakes.length + record.closeTakes.length, record.lastWasDetail);
  $("next-capture-guide").hidden = !next;
  $("guided-next").hidden = !next;
  $("next-capture-guide").textContent = next ? `次の撮影：${next.instruction}` : "";
  renderComparison();
  renderCalendar();
  $("results").hidden = false;
}

function currentCalendar() {
  return calendarReading($("birthdate").value, $("birthtime").value);
}

function renderCalendar() {
  const calendar = currentCalendar();
  $("calendar-result").hidden = !calendar || !report;
  if (!calendar || !report) return;
  const { pillars, sun_sign: sign, eastern_theme: east, western_theme: west } = calendar;
  const values = [
    ["年柱", pillars.year ?? "境界のため保留"],
    ["月柱", pillars.month ?? "境界のため保留"],
    ["日柱", pillars.day],
    ["時柱", pillars.hour ?? "出生時刻未入力"],
    ["太陽星座", sign ?? "境界のため保留"],
  ];
  $("calendar-values").replaceChildren(...values.map(([label, value]) => {
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.textContent = value;
    const entry = document.createElement("div");
    entry.append(term, detail);
    return entry;
  }));
  const topicId = { work: "career", people: "love", daily: "wealth" }[report.theme] ?? "future";
  const topic = report.readings.find(item => item.id === topicId && item.evidence) ??
    report.readings.find(item => item.evidence);
  const symbols = `四柱推命の日干「${pillars.day[0]}」（${calendar.day_element}）を「${east}」という象徴で読みます。` +
    (sign ? ` 星占いでは${sign}（${calendar.sun_element}）を「${west}」という視点で読みます。` : "");
  const palm = topic ? ` ${handNames[report.hand_selected]}の「${topic.evidence.label}」は、${topic.title}の鑑定にも反映されています。` : "";
  $("calendar-summary").textContent = symbols + palm;
  $("calendar-note").textContent = "日本標準時・太陽黄経の近似で計算した、伝統的な占いの読み方です。" +
    (calendar.boundary_uncertain ? " 節気や星座の切り替わりに近いため、一部の項目を保留しています。" : "");
}

function renderComparison() {
  $("comparison").hidden = records.size !== 2;
  if (records.size !== 2) return;
  const rows = compareHands(records.get("RIGHT").handReport, records.get("LEFT").handReport);
  $("comparison-rows").replaceChildren(...rows.map(line => {
    const row = document.createElement("tr");
    const title = document.createElement("th");
    title.scope = "row";
    title.textContent = line.title;
    row.append(title);
    for (const value of [line.right, line.left, line.difference == null ? null : Math.abs(line.difference)]) {
      const cell = document.createElement("td");
      cell.textContent = value == null ? "保留" : value.toFixed(2);
      row.append(cell);
    }
    return row;
  }));
}

function showReview(view) {
  const record = records.get(displayedHand);
  if (!record || (view === "detail" && !record.detail)) return;
  const { display, detail, paths, branches } = record;
  const canvas = $("review");
  if (view === "diagram") {
    drawDiagram(canvas, displayedHand, paths, branches);
    canvas.setAttribute("aria-label", "検出した掌線を色分けして描いた手のひらの模式図");
    $("caption").textContent = "検出した線を手のひらの図に描き直しています。";
  } else {
    drawPhoto(canvas, view === "detail" ? detail : display, paths, branches, $("monochrome").checked);
    canvas.setAttribute("aria-label", "撮影画像の上に検出した掌線を色分けして表示");
    $("caption").textContent = view === "detail" ? "アップ写真に掌線の候補を重ねています。" : "全体写真に掌線の候補を重ねています。";
  }
  for (const option of ["diagram", "photo", "detail"]) {
    $("view-" + option).setAttribute("aria-pressed", String(view === option));
  }
  $("view-detail").hidden = !detail;
  $("line-legend").replaceChildren(...Object.keys(paths).map(name => {
    const item = document.createElement("li");
    item.style.setProperty("--line", colors[name]);
    item.textContent = allLineNames[name];
    return item;
  }));
  $("line-legend").hidden = !$("line-legend").children.length;
}

const zones = {
  WRIST: "手首付近", MID_PALM: "掌の中ほど", LOWER_PALM: "掌の下部",
  HORIZONTAL: "掌を横切る方向", LOWER_ULNAR: "小指側の掌下部",
  UNDER_INDEX: "人差し指側", BETWEEN_INDEX_MIDDLE: "人差し指と中指の間",
  UNDER_MIDDLE: "中指の下", UNASSESSED: "到達領域を特定できません",
  UNDER_RING: "薬指側", UNDER_LITTLE: "小指側",
};
const forks = { WRITERS_FORK: "終点の二股候補", FORK_OUTWARD: "小指側への分岐候補", FORK_INWARD: "親指側への分岐候補" };
const percent = value => `${Math.round(value * 100)}%`;

function lineMeasurements(key, data) {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "測定値と検出状態";
  const list = document.createElement("dl");
  const entries = [
    ["始点・終点", `${data.start_norm.join(", ")} → ${data.end_norm.join(", ")}（掌の正規化座標）`],
    ["始点・終点の角度", `${Math.round(data.start_angle_degrees)}° → ${Math.round(data.end_angle_degrees)}°`],
    ["曲がりの幅", `始点と終点を結ぶ直線から最大 ${data.curvature_score.toFixed(2)}`],
    ["分岐", forks[data.branch_type] ?? (key === "heart_line" || Object.hasOwn(secondaryLineNames, key) ? "判定対象外" : "候補を確定できません")],
    ["線の見え方", `濃淡差を確認できた区間 ${percent(data.coverage)} ／ 最長の見えにくい区間 ${percent(data.longest_weak_run_ratio)}`],
  ];
  entries.push(["全体写真で確認", `${data.examined_captures}回中${data.matching_captures}回`]);
  if (data.search_mode === "RECOVERY") entries.push(["検出経路", "位置を変えた再探索で確認"]);
  if (report.close_up) entries.push(["アップ写真で確認", `${report.close_up.captures_analyzed}回中${data.matching_close_captures}回`]);
  if (data.branch_length_norm != null) entries.push(["分岐の長さ", data.branch_length_norm.toFixed(2)]);
  if (data.start_gap_norm != null) entries.push(
    ["生命線との始点の間隔", data.start_gap_norm.toFixed(2)],
    ["生命線と重なる区間", data.start_overlap_distance.toFixed(2)]);
  if (key === "life_line") entries.push(["掌の横方向への張り出し", data.max_x.toFixed(2)]);
  if (key === "heart_line") entries.push(["中ほどから終点への上がり幅", data.upward_turn.toFixed(2)]);
  for (const [label, value] of entries) {
    const term = document.createElement("dt");
    const definition = document.createElement("dd");
    term.textContent = label;
    definition.textContent = value;
    list.append(term, definition);
  }
  details.append(summary, list);
  return details;
}

function readingSections(reading) {
  const sections = [];
  for (const [key, label] of [
    ["interpretation", "鑑定内容"], ["outlook", "今後の流れ"], ["recommendation", "おすすめ"],
  ]) {
    if (!reading[key]) continue;
    const block = document.createElement("div");
    block.className = "reading-section";
    const heading = document.createElement("p");
    heading.className = "reading-label";
    heading.textContent = label;
    const copy = document.createElement("p");
    copy.textContent = reading[key];
    block.append(heading, copy);
    if (key === "interpretation" && reading.observations?.length) {
      const details = document.createElement("ul");
      details.className = "reading-observations";
      for (const observation of reading.observations) {
        const item = document.createElement("li");
        const title = document.createElement("strong");
        title.textContent = `${observation.label}　`;
        item.append(title, observation.interpretation);
        details.append(item);
      }
      block.append(details);
    }
    sections.push(block);
  }
  return sections;
}

function renderTopics(readings) {
  $("topics").replaceChildren(...readings.map(reading => {
    const card = document.createElement("article");
    card.className = "topic";
    const heading = document.createElement("h4");
    heading.textContent = reading.title;
    const evidence = document.createElement("p");
    evidence.className = "metric";
    evidence.textContent = reading.evidence ? `参照した特徴 ／ ${reading.evidence.label}` : "この写真で確認できる特徴からは、鑑定を保留しました。";
    card.append(heading, evidence, ...readingSections(reading));
    if (reading.limitation) {
      const note = document.createElement("p");
      note.className = "metric";
      note.textContent = reading.limitation;
      card.append(note);
    }
    return card;
  }));
}

function render(knowledge) {
  const { features, captures_analyzed: count, hand_selected: hand, dominant_hand: dominant } = report;
  const relation = dominant ? dominant === "BOTH" ? "・両利き" : hand === dominant ? "・利き手" : "・利き手と反対" : "";
  const material = `全体 ${count}回` + (report.close_up ? ` ＋ アップ ${report.close_up.captures_analyzed}回` : "");
  $("result-context").textContent = `${handNames[hand]}${relation} ／ ${material} ／ 伝統的な手相の読み方`;
  $("capture-evidence").textContent = "1回以上の撮影で確認できた線を鑑定しています。";
  const overall = report.overall_reading;
  $("overall-summary").replaceChildren(...readingSections(overall));
  if (!overall.interpretation) $("overall-summary").textContent = "写真から全体運の読み方に使える特徴を確認できませんでした。";
  $("overall-evidence").hidden = overall.status !== "INTERPRETED";
  $("overall-evidence").textContent = `参照した線 ／ ${overall.evidence.map(item => item.label).join("・")}`;
  const namedLines = Object.entries({ ...lineNames, ...secondaryLineNames });
  const pending = namedLines.filter(([key]) => features[key].status !== "DETECTED").map(([, name]) => name);
  $("six-line-summary").textContent = pending.length ?
    `確認した線 ${6 - pending.length} / 6 ・ 判定保留 ${pending.join("、")}。光の向きを変え、アップ写真を追加できます。` :
    "6 / 6 線を確認しました。";
  $("lines").replaceChildren();
  $("secondary-lines").replaceChildren();
  for (const [key, name] of namedLines) {
    const supplementary = Object.hasOwn(secondaryLineNames, key);
    const data = features[key];
    const row = document.createElement("article");
    row.className = "line";
    row.style.setProperty("--line", colors[key]);
    const title = document.createElement("h3");
    title.textContent = supplementary ? `${name}の候補` : name;
    const detail = document.createElement("div");
    const copy = document.createElement("p");
    if (data.status === "DETECTED") {
      copy.textContent = lineReading(knowledge.rules[key], data) || "線の候補が見つかりました。表示された形を観察してみましょう。";
      const metrics = document.createElement("p");
      metrics.className = "metric";
      metrics.textContent = `正規化した線の長さ ${data.length_norm.toFixed(2)} ／ 終点 ${zones[data.end_zone]}`;
      detail.append(copy, metrics, lineMeasurements(key, data));
    } else {
      copy.textContent = "写真からは、線の形を判定できませんでした。";
      detail.append(copy);
    }
    row.append(title, detail);
    $(supplementary ? "secondary-lines" : "lines").append(row);
  }
  renderTopics(report.readings);
  $("special").hidden = features.special_marks.transverse_crease !== "CANDIDATE";
  $("special").textContent = "掌を横切る一本の線が、合流した線（ますかけ線）の候補です。伝統的な手相では、一つのことに打ち込む姿勢の象徴とされます。";
}

$("download").addEventListener("click", () => {
  if (!report) return;
  const link = document.createElement("a");
  const hands = Object.fromEntries([...records].map(([hand, record]) => [hand, record.handReport]));
  const result = records.size === 2 ? { version: 2, hands, comparison: compareHands(hands.RIGHT, hands.LEFT) } : report;
  const calendar = currentCalendar();
  const output = calendar ? { ...result, calendar_reading: calendar } : result;
  const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], {type: "application/json"}));
  link.href = url;
  link.download = "palm-reading.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$("references").addEventListener("click", async () => {
  if (!$("library").open) $("library").showModal();
  $("sources").textContent = "読み込んでいます…";
  try {
    const { sources } = await getLibrary();
    $("sources").replaceChildren(...sources.map(source => {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = source.title;
      const detail = document.createElement("div");
      detail.textContent = source.application;
      li.append(link, detail);
      return li;
    }));
  } catch {
    $("sources").textContent = "参考文献を読み込めませんでした。閉じて再度お試しください。";
  }
});
