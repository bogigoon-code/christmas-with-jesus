"use strict";

const byId = id => document.getElementById(id);
const canvas = byId("capture");
const context = canvas.getContext("2d", {alpha:false});
const video = byId("video");
const shutter = byId("shutter");
const brighten = byId("bright");
const width = canvas.width;
const height = canvas.height;
const poseHeight = 1152;
const secondsPerPose = 7;
const centeredSoloPoses = [0,1,3,4,7];
const poses = {
  solo:["반쪽 하트","머리 위 반쪽 하트","사랑의 화살","브이","손바닥 맞대기","기도","안수","꽃받침"],
  group:["양옆 사람과 하트","가슴 앞 손하트","손가락 하트","팔짱","손 흔들기","엄지 척","예수님을 보며 웃기","함께 기도하기"]
};
const slots = [[48,192],[612,192],[48,520],[612,520]];
const pageIds = ["setup","camera","select","result"];
const shots = [];
let chosen = [];
let phase = "setup";
let mode = "solo";
let style = "realistic";
let demo = false;
let epoch = 0;
let stream = null;
let atlas = null;
let animation = 0;
let shotIndex = 0;
let deadline = 0;
let resultFile = null;
let resultUrl = "";
let printUrl = "";
let cameraFrameWait = 0;

function status(message) {
  byId("status").textContent = message;
}

function go(page) {
  for (const id of pageIds) byId(id).hidden = id !== page;
}

function read(name) {
  return document.querySelector("input[name=" + name + "]:checked").value;
}

function setStarting(active) {
  for (const input of byId("setup").querySelectorAll("input,button")) input.disabled = active;
}

function loadImage(src) {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("이미지를 불러오지 못했습니다."));
    image.src = src;
  });
}

function ready() {
  return demo || Boolean(stream && !video.paused && video.readyState >= 2 && video.videoWidth &&
    stream.getVideoTracks().some(track => track.readyState === "live" && !track.muted));
}

function draw() {
  const isReady = ready();
  if (isReady && !demo) {
    const scale = Math.max(width / video.videoWidth,height / video.videoHeight);
    const w = video.videoWidth * scale;
    const h = video.videoHeight * scale;
    context.save();
    if (byId("mirror").checked) {
      context.translate(width,0);
      context.scale(-1,1);
    }
    context.drawImage(video,(width-w)/2,(height-h)/2,w,h);
    context.restore();
    if (brighten.checked) {
      // Screen blending lifts darker tones more than highlights.
      context.save();
      context.globalCompositeOperation = "screen";
      context.fillStyle = "#242424";
      context.fillRect(0,0,width,height);
      // Blend the corrected camera frame with itself for gentle tonal contrast.
      context.globalCompositeOperation = "soft-light";
      context.globalAlpha = 0.24;
      context.drawImage(canvas,0,0);
      context.restore();
    }
  } else {
    context.fillStyle = ["#b49f86","#a7b0a0","#a5aabd","#c9b7a1"][shotIndex % 4];
    context.fillRect(0,0,width,height);
  }
  if (!atlas) return;
  const solo = mode === "solo";
  const scale = Number(byId("scale").value) / 100 * (solo ? 1.1 : 1);
  const anchor = solo ? 365 : width / 2;
  const offsetX = solo && centeredSoloPoses.includes(shotIndex) ? (style === "illustrated" ? 20 : 40) : 0;
  const offsetY = solo && shotIndex === 6 ? -50 : 0;
  const x = anchor * (1-scale) + offsetX + Number(byId("x").value);
  const y = height * (1-scale) + offsetY + Number(byId("y").value);
  // Keep the robe below the viewport so moving the overlay up reveals it.
  context.drawImage(atlas,(shotIndex%2)*width,Math.floor(shotIndex/2)*poseHeight,width,poseHeight,
    x,y,width*scale,poseHeight*scale);
}

function poseLabel() {
  byId("pose").textContent = (shotIndex+1) + " / 8 · " + poses[mode][shotIndex];
}

function releaseCamera() {
  cancelAnimationFrame(animation);
  animation = 0;
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
}

function clearResult() {
  byId("result-image").removeAttribute("src");
  byId("download").removeAttribute("href");
  byId("print-download").removeAttribute("href");
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  if (printUrl) URL.revokeObjectURL(printUrl);
  resultUrl = "";
  printUrl = "";
  resultFile = null;
}

function clearShots() {
  for (const shot of shots) URL.revokeObjectURL(shot.url);
  shots.length = 0;
  chosen = [];
  byId("gallery").replaceChildren();
  clearResult();
}

function resetPosition() {
  byId("x").value = 0;
  byId("y").value = 0;
  byId("scale").value = 100;
}

function lockCamera(locked) {
  byId("adjust").hidden = locked;
  shutter.disabled = locked || !ready();
  shutter.hidden = locked;
  byId("camera-back").textContent = locked ? "촬영 중단" : "처음으로";
}

function returnToSetup(message = "", keepPosition = false) {
  epoch++;
  releaseCamera();
  clearShots();
  atlas = null;
  phase = "setup";
  byId("count").hidden = true;
  byId("adjust").open = false;
  if (!keepPosition) resetPosition();
  setStarting(false);
  go("setup");
  status(message);
}

async function openCamera(useDemo) {
  if (phase !== "setup") return;
  if (!useDemo && (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) {
    status("Safari에서 HTTPS 촬영 주소를 열어 주세요.");
    return;
  }
  const attempt = ++epoch;
  demo = useDemo;
  mode = read("mode");
  style = read("style");
  phase = "starting";
  setStarting(true);
  go("camera");
  lockCamera(true);
  byId("pose").textContent = "촬영 준비 중";
  status("포즈와 성탄 프레임을 준비하는 중…");
  try {
    const media = useDemo ? Promise.resolve(null) : navigator.mediaDevices.getUserMedia({
      audio:false,video:{facingMode:{ideal:"user"},width:{ideal:1280},height:{ideal:720}}
    }).then(camera => {
      if (attempt !== epoch) {
        camera.getTracks().forEach(track => track.stop());
        return null;
      }
      stream = camera;
      video.srcObject = camera;
      return video.play().then(() => camera);
    });
    const [,poseImage] = await Promise.all([
      media,loadImage("./booth-hips-"+style+"-"+mode+(style === "realistic" && mode === "solo" ? "-v4" : "")+".png")
    ]);
    if (attempt !== epoch) return;
    if (poseImage.width !== width*2 || poseImage.height !== poseHeight*4) {
      throw new Error("촬영 이미지를 읽을 수 없습니다.");
    }
    atlas = poseImage;
    shotIndex = 0;
    phase = "live";
    poseLabel();
    go("camera");
    lockCamera(false);
    cameraFrameWait = performance.now() + 12000;
    status(useDemo ? "샘플 화면입니다. 셔터로 8컷 흐름을 확인하세요." :
      "첫 컷에서 위치와 크기를 맞춰 주세요. 같은 조정이 8컷에 적용됩니다.");
    animation = requestAnimationFrame(tick);
  } catch (error) {
    if (attempt !== epoch) return;
    returnToSetup(error.name === "NotAllowedError" ?
      "카메라 권한이 필요합니다. Safari 웹사이트 설정에서 허용한 뒤 다시 시도해 주세요." :
      (error.name === "NotFoundError" ? "사용 가능한 카메라를 찾지 못했습니다." :
        "카메라 또는 포즈 이미지를 열지 못했습니다. 연결 상태를 확인해 주세요."),true);
  }
}

function beginCountdown() {
  phase = "countdown";
  poseLabel();
  status("화면 속 포즈를 맞춰 주세요.");
  deadline = performance.now() + (demo ? 220 : secondsPerPose*1000);
  byId("count").textContent = demo ? "1" : String(secondsPerPose);
  byId("count").hidden = false;
}

function startSeries() {
  if (phase !== "live" || !ready()) return;
  clearShots();
  shotIndex = 0;
  byId("adjust").open = false;
  lockCamera(true);
  beginCountdown();
}

function tick(now) {
  animation = 0;
  if (phase === "live") {
    draw();
    shutter.disabled = !ready();
    if (!ready() && now >= cameraFrameWait) {
      returnToSetup("카메라 영상이 들어오지 않습니다. 다시 켜 주세요.",true);
      return;
    }
  } else if (phase === "countdown") {
    if (!ready()) {
      returnToSetup("촬영 도중 카메라 연결이 끊겼습니다. 다시 시도해 주세요.",true);
      return;
    }
    draw();
    if (now >= deadline) {
      capture();
      return;
    }
    const text = String(Math.ceil((deadline-now)/1000));
    if (byId("count").textContent !== text) byId("count").textContent = text;
  } else {
    return;
  }
  animation = requestAnimationFrame(tick);
}

function jpeg(source,quality) {
  return new Promise((resolve,reject) => {
    source.toBlob(blob => blob ? resolve(blob) : reject(new Error("JPEG 저장 실패")),"image/jpeg",quality);
  });
}

async function capture() {
  const attempt = epoch;
  phase = "encoding";
  byId("count").hidden = true;
  try {
    const blob = await jpeg(canvas,.93);
    if (attempt !== epoch) return;
    shots.push({url:URL.createObjectURL(blob)});
    if (shots.length === 8) {
      releaseCamera();
      atlas = null;
      phase = "select";
      buildGallery();
      go("select");
      status("8컷 촬영이 끝났어요.");
      return;
    }
    shotIndex++;
    beginCountdown();
    animation = requestAnimationFrame(tick);
  } catch {
    if (attempt === epoch) returnToSetup("사진을 만들지 못했습니다. 다시 시도해 주세요.",true);
  }
}

function updateSelection() {
  for (const [i,button] of Array.from(byId("gallery").children).entries()) {
    const order = chosen.indexOf(i);
    button.setAttribute("aria-pressed",String(order>=0));
    const badge = button.querySelector("span");
    badge.hidden = order<0;
    badge.textContent = order+1;
  }
  byId("finish").disabled = chosen.length!==4;
  byId("selection").textContent = chosen.length + " / 4 선택 · 선택한 순서대로 네컷에 들어가요.";
}

function buildGallery() {
  const gallery = byId("gallery");
  gallery.replaceChildren();
  shots.forEach((shot,index) => {
    const button = document.createElement("button");
    const image = document.createElement("img");
    const badge = document.createElement("span");
    button.type = "button";
    button.setAttribute("aria-label",(index+1)+"번 사진 · "+poses[mode][index]);
    image.src = shot.url;
    image.alt = "";
    button.append(image,badge);
    button.onclick = () => {
      if (phase !== "select") return;
      const at = chosen.indexOf(index);
      if (at >= 0) chosen.splice(at,1);
      else if (chosen.length < 4) chosen.push(index);
      else {
        status("다른 컷을 고르려면 선택한 사진 하나를 먼저 눌러 해제하세요.");
        return;
      }
      updateSelection();
      status("");
    };
    gallery.append(button);
  });
  updateSelection();
}

function printCollage(collage) {
  // Landscape postcard (148 × 100 mm) at approximately 300 pixels per inch.
  const print = document.createElement("canvas");
  print.width = 1748;
  print.height = 1181;
  const ctx = print.getContext("2d",{alpha:false});
  ctx.imageSmoothingQuality = "high";
  const imageWidth = collage.width * print.height / collage.height;
  const side = (print.width-imageWidth)/2;
  // Continue the frame colors across the side margins without stretching the photos.
  ctx.drawImage(collage,0,0,1,collage.height,0,0,Math.ceil(side),print.height);
  ctx.drawImage(collage,collage.width-1,0,1,collage.height,Math.floor(side+imageWidth),0,Math.ceil(side),print.height);
  ctx.drawImage(collage,side,0,imageWidth,print.height);
  return print;
}

async function finish() {
  if (phase !== "select" || chosen.length !== 4) return;
  phase = "composing";
  const attempt = epoch;
  byId("finish").disabled = true;
  status("선택한 네 장을 성탄 프레임에 담는 중…");
  try {
    const [frame,...images] = await Promise.all([
      loadImage("./booth-frame-"+read("frame")+".png"),
      ...chosen.map(index => loadImage(shots[index].url))
    ]);
    if (epoch !== attempt) return;
    if (frame.width !== 1200 || frame.height !== 956) throw new Error("잘못된 프레임 크기");
    const collage = document.createElement("canvas");
    collage.width = frame.width;
    collage.height = frame.height;
    const ctx = collage.getContext("2d",{alpha:false});
    for (const [i,[x,y]] of slots.entries()) ctx.drawImage(images[i],x,y,540,304);
    ctx.drawImage(frame,0,0);
    const [blob,printBlob] = await Promise.all([jpeg(collage,.95),jpeg(printCollage(collage),.95)]);
    if (epoch !== attempt) return;
    clearResult();
    resultFile = new File([blob],"christmas-with-jesus-"+Date.now()+".jpg",{type:"image/jpeg"});
    resultUrl = URL.createObjectURL(resultFile);
    byId("result-image").src = resultUrl;
    byId("download").href = resultUrl;
    byId("download").download = resultFile.name;
    printUrl = URL.createObjectURL(printBlob);
    byId("print-download").href = printUrl;
    phase = "result";
    go("result");
    status("네컷을 저장하거나 공유해 주세요.");
  } catch {
    if (epoch !== attempt) return;
    phase = "select";
    updateSelection();
    status("네컷을 만들지 못했습니다. 다시 눌러 주세요.");
  }
}

byId("start").onclick = () => openCamera(false);
byId("demo").hidden = new URLSearchParams(location.search).get("demo") !== "1";
byId("demo").onclick = () => openCamera(true);
shutter.onclick = startSeries;
byId("camera-back").onclick = () => returnToSetup();
byId("reset").onclick = resetPosition;
byId("finish").onclick = finish;
byId("repeat").onclick = () => {
  const useDemo = demo;
  returnToSetup("",true);
  openCamera(useDemo);
};
byId("new-team").onclick = () => returnToSetup();
byId("edit-selection").onclick = () => {
  clearResult();
  phase = "select";
  go("select");
  updateSelection();
  status("");
};
byId("share").onclick = async () => {
  if (!resultFile) return;
  const data = {files:[resultFile]};
  try {
    if (navigator.share && navigator.canShare?.(data)) {
      await navigator.share(data);
      return;
    }
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  status("사진을 길게 눌러 이미지 저장을 선택하거나 JPEG 다운로드를 이용해 주세요.");
};
document.addEventListener("visibilitychange",() => {
  if (document.hidden && ["countdown","encoding"].includes(phase)) {
    returnToSetup("촬영 중 화면을 벗어나 연속 촬영을 중단했습니다. 다시 시작해 주세요.",true);
  }
});
window.addEventListener("pagehide",() => {
  if (["live","starting","countdown","encoding"].includes(phase)) returnToSetup();
});

