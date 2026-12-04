"use strict";

const byId = (id) => document.getElementById(id);
const view = byId("view");
const ctx = view.getContext("2d", { alpha: false });
const video = byId("video");
const start = byId("start");
const shoot = byId("shoot");
const stop = byId("stop");
const result = byId("result");
const count = byId("count");
const upload = byId("upload");
const stage = byId("stage");
const pose = byId("pose");
const pointers = new Map();
const status = byId("status");
const assetStatus = byId("asset-status");
const width = view.width;
const height = view.height;

let stream = null;
let overlay = null;
let phase = "idle";
let deadline = 0;
let frame = 0;
let assetVersion = 0;
let cameraVersion = 0;
let photo = null;
let photoUrl = "";

function cameraReady() {
  return Boolean(stream && stream.getVideoTracks().some(
    (track) => track.readyState === "live" && !track.muted
  ) && !video.paused && video.readyState >= 2 && video.videoWidth && video.videoHeight);
}

function updateControls() {
  const live = phase === "live" || phase === "countdown" || phase === "encoding";
  const locked = phase === "countdown" || phase === "encoding";
  start.hidden = live;
  start.disabled = phase === "starting";
  start.textContent = phase === "starting" ? "카메라 연결 중…" : "전면 카메라 켜기";
  shoot.hidden = !live;
  shoot.disabled = phase !== "live" || !cameraReady() || !overlay;
  stop.hidden = !live;
  stop.disabled = phase === "encoding";
  stop.textContent = phase === "countdown" ? "카운트다운 취소" : "카메라 끄기";
  byId("timer").disabled = locked;
  byId("adjustments").disabled = locked;
  pose.disabled = locked || !overlay || phase === "starting";
  if (locked || phase === "starting") endPose();
  if (locked) byId("settings").open = false;
  byId("stage-hint").hidden = phase !== "idle" && phase !== "starting";
  byId("view-label").textContent = live ? "실시간 합성" : "구도 미리보기";
}

function drawLayer(image, x, y, w, h, flipped) {
  ctx.save();
  ctx.translate(x + (flipped ? w : 0), y);
  if (flipped) ctx.scale(-1, 1);
  ctx.drawImage(image, 0, 0, w, h);
  ctx.restore();
}

function endPose() {
  for (const id of pointers.keys()) {
    if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
  }
  pointers.clear();
  stage.classList.remove("adjusting");
  pose.setAttribute("aria-pressed", "false");
}

pose.addEventListener("click", () => {
  if (stage.classList.contains("adjusting")) {
    endPose();
    updateControls();
    return;
  }
  byId("settings").open = false;
  stage.classList.add("adjusting");
  pose.setAttribute("aria-pressed", "true");
  byId("view-label").textContent = "끌어서 이동 · 두 손가락으로 확대/축소";
});

function moveOverlayControl(id, value) {
  const input = byId(id);
  input.value = Math.max(Number(input.min), Math.min(Number(input.max), value));
  byId(id + "-value").value = Math.round(Number(input.value)) + "%";
}

stage.addEventListener("pointerdown", (event) => {
  if (!stage.classList.contains("adjusting") || pointers.size >= 2 || event.button !== 0) return;
  pointers.set(event.pointerId, event);
  stage.setPointerCapture(event.pointerId);
});

stage.addEventListener("pointermove", (event) => {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  const bounds = stage.getBoundingClientRect();
  const other = [...pointers.values()].find((point) => point.pointerId !== event.pointerId);
  if (other) {
    const distance = (point) => Math.hypot(point.clientX - other.clientX, point.clientY - other.clientY);
    const before = distance(previous);
    if (before > 0) moveOverlayControl("size", Number(byId("size").value) * distance(event) / before);
  }
  const factor = other ? 50 : 100;
  moveOverlayControl("x", Number(byId("x").value) + factor * (event.clientX - previous.clientX) / bounds.width);
  moveOverlayControl("y", Number(byId("y").value) + factor * (event.clientY - previous.clientY) / bounds.height);
  pointers.set(event.pointerId, event);
  if (!frame) render();
});

for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
  stage.addEventListener(eventName, (event) => pointers.delete(event.pointerId));
}

function render() {
  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, "#4b6658");
  background.addColorStop(1, "#172d25");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  if (cameraReady()) {
    // Center-crop the source to the canvas aspect ratio before applying a mirror.
    const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth * scale;
    const h = video.videoHeight * scale;
    drawLayer(video, (width - w) / 2, (height - h) / 2, w, h, byId("camera-flip").checked);
  }
  if (overlay) {
    const h = height * Number(byId("size").value) / 100;
    const w = h * overlay.naturalWidth / overlay.naturalHeight;
    const x = width * Number(byId("x").value) / 100 - w / 2;
    const y = height * Number(byId("y").value) / 100 - h / 2;
    drawLayer(overlay, x, y, w, h, byId("overlay-flip").checked);
  }
}

function cancelCountdown(message) {
  phase = "live";
  count.hidden = true;
  status.textContent = message;
  updateControls();
}

function tick(now) {
  frame = 0;
  render();
  if (phase === "countdown") {
    if (!cameraReady()) {
      cancelCountdown("카메라 영상이 중단되었습니다. 영상이 돌아오면 다시 눌러 주세요.");
    } else if (now >= deadline) {
      capture();
      return;
    } else {
      const remaining = String(Math.ceil((deadline - now) / 1000));
      if (count.textContent !== remaining) count.textContent = remaining;
    }
  } else {
    shoot.disabled = !cameraReady() || !overlay;
  }
  frame = requestAnimationFrame(tick);
}

function stopCamera(message) {
  endPose();
  cameraVersion++;
  cancelAnimationFrame(frame);
  frame = 0;
  if (stream) stream.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  phase = "idle";
  count.hidden = true;
  if (message) status.textContent = message;
  updateControls();
  render();
}

async function startCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    status.textContent = "카메라를 사용하려면 Safari에서 HTTPS 배포 주소를 여세요.";
    return;
  }
  const version = ++cameraVersion;
  phase = "starting";
  updateControls();
  try {
    const camera = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    if (version !== cameraVersion) {
      camera.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = camera;
    const track = camera.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (stream === camera && phase !== "review" && phase !== "encoding") {
        stopCamera("카메라 연결이 끊겼습니다. 다시 켜 주세요.");
      }
    });
    video.srcObject = camera;
    await video.play();
    if (version !== cameraVersion) return;
    phase = "live";
    status.textContent = track.getSettings?.().facingMode === "environment"
      ? "후면 카메라가 연결되었습니다. 전면 카메라가 사용 가능한지 확인해 주세요."
      : "화면에서 예수님과 눈높이와 손 위치를 맞춰 주세요.";
    updateControls();
    frame = requestAnimationFrame(tick);
  } catch (error) {
    if (version !== cameraVersion) return;
    const messages = {
      NotAllowedError: "카메라 권한이 필요합니다. Safari의 웹사이트 설정에서 카메라를 허용한 뒤 다시 눌러 주세요.",
      NotFoundError: "사용할 수 있는 카메라를 찾지 못했습니다.",
      NotReadableError: "다른 앱에서 카메라를 사용 중이라면 종료한 뒤 다시 시도해 주세요."
    };
    stopCamera(messages[error.name] || "카메라를 시작할 수 없습니다. 다시 시도해 주세요.");
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("PNG를 읽을 수 없습니다."));
    image.src = src;
  });
}

function hasTransparentPixels(image) {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (w > 4096 || h > 4096 || w * h > 12000000) {
    throw new Error("PNG를 4,096px 이하, 1,200만 픽셀 이하로 줄여 주세요.");
  }
  const check = document.createElement("canvas");
  check.width = w;
  check.height = h;
  const checkCtx = check.getContext("2d", { willReadFrequently: true });
  try {
    checkCtx.drawImage(image, 0, 0);
    const data = checkCtx.getImageData(0, 0, w, h).data;
    let hasClear = false;
    let hasVisible = false;
    for (let i = 3; i < data.length; i += 4) {
      hasClear ||= data[i] === 0;
      hasVisible ||= data[i] > 0;
      if (hasClear && hasVisible) return true;
    }
    return false;
  } finally {
    check.width = check.height = 1;
  }
}

async function setOverlay(src, label) {
  const version = ++assetVersion;
  try {
    const image = await loadImage(src);
    if (version !== assetVersion) return;
    if (!hasTransparentPixels(image)) throw new Error("투명 영역과 보이는 피사체가 모두 있는 PNG를 선택해 주세요.");
    // An upload already decoding when the shutter was pressed cannot change that shot.
    if (phase === "countdown" || phase === "encoding" || phase === "review") {
      throw new Error("촬영이 끝난 뒤 이미지를 다시 선택해 주세요.");
    }
    overlay = image;
    assetStatus.textContent = label + " · 투명 영역 확인";
    if (!frame) render();
    updateControls();
  } catch (error) {
    if (version !== assetVersion) return;
    assetStatus.textContent = overlay ? error.message + " 기존 이미지를 사용합니다." : error.message + " PNG를 선택해 주세요.";
  }
}

upload.addEventListener("change", async () => {
  const file = upload.files[0];
  upload.value = "";
  if (!file) return;
  const version = ++assetVersion;
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error("20MB 이하의 PNG를 선택해 주세요.");
    const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if (version !== assetVersion) return;
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!signature.every((byte, index) => bytes[index] === byte)) throw new Error("PNG 파일을 선택해 주세요.");
    const url = URL.createObjectURL(file);
    try {
      await setOverlay(url, file.name);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (error) {
    if (version === assetVersion) assetStatus.textContent = error.message;
  }
});

function capture() {
  phase = "encoding";
  count.hidden = true;
  updateControls();
  view.toBlob((blob) => {
    if (phase !== "encoding") return;
    if (!blob) {
      cancelCountdown("사진을 만들 수 없습니다. 다시 시도해 주세요.");
      frame = requestAnimationFrame(tick);
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    photo = new File([blob], "christmas-with-jesus-" + stamp + ".jpg", { type: "image/jpeg" });
    photoUrl = URL.createObjectURL(photo);
    result.src = photoUrl;
    result.hidden = false;
    byId("download").href = photoUrl;
    byId("download").download = photo.name;
    byId("controls").hidden = true;
    byId("review").hidden = false;
    byId("view-label").textContent = "촬영 결과";
    phase = "review";
    status.textContent = "한 컷을 촬영했습니다.";
    byId("save").focus();
  }, "image/jpeg", 0.94);
}

start.addEventListener("click", startCamera);
shoot.addEventListener("click", () => {
  if (phase !== "live" || !cameraReady() || !overlay) return;
  const seconds = Number(document.querySelector("input[name=seconds]:checked").value);
  deadline = performance.now() + seconds * 1000;
  phase = "countdown";
  count.textContent = String(seconds);
  count.hidden = false;
  updateControls();
});
stop.addEventListener("click", () => {
  if (phase === "countdown") cancelCountdown("카운트다운을 취소했습니다.");
  else stopCamera("카메라를 껐습니다.");
});
byId("save").addEventListener("click", async () => {
  if (!photo) return;
  const data = { files: [photo] };
  try {
    if (navigator.share && navigator.canShare?.(data)) {
      await navigator.share(data);
      return;
    }
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  byId("save-help").textContent = "촬영한 사진을 길게 눌러 ‘사진에 저장’ 또는 ‘이미지 저장’을 선택하세요. 메뉴가 보이지 않으면 이 페이지를 Safari에서 열어 주세요.";
});
byId("retake").addEventListener("click", () => {
  result.hidden = true;
  result.removeAttribute("src");
  byId("download").removeAttribute("href");
  URL.revokeObjectURL(photoUrl);
  photo = null;
  photoUrl = "";
  byId("review").hidden = true;
  byId("controls").hidden = false;
  if (stream?.getVideoTracks().some((track) => track.readyState === "live")) {
    phase = "live";
    status.textContent = "다시 포즈를 맞춰 주세요.";
    updateControls();
    frame = requestAnimationFrame(tick);
  } else {
    stopCamera();
    startCamera();
  }
});

for (const id of ["size", "x", "y", "overlay-flip", "camera-flip"]) {
  byId(id).addEventListener("input", () => {
    const output = byId(id + "-value");
    if (output) output.value = byId(id).value + "%";
    if (!frame) render();
  });
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden && phase === "countdown") cancelCountdown("화면을 벗어나 카운트다운을 취소했습니다.");
});
window.addEventListener("pagehide", () => {
  if (phase === "review") {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
  } else {
    stopCamera();
  }
});

render();
updateControls();
setOverlay("./jesus-upper-body.png", "기본 이미지");


