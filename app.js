import { HandLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm";

const FINGER_NAMES = ["Polegar", "Indicador", "Médio", "Anelar", "Mínimo"];
const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],
  [13,17],[17,18],[18,19],[19,20],[0,17]
];

const SCALES = {
  major: [
    { label: "C4", midi: 60 }, { label: "D4", midi: 62 }, { label: "E4", midi: 64 },
    { label: "F4", midi: 65 }, { label: "G4", midi: 67 }
  ],
  pentatonic: [
    { label: "C4", midi: 60 }, { label: "D4", midi: 62 }, { label: "E4", midi: 64 },
    { label: "G4", midi: 67 }, { label: "A4", midi: 69 }
  ],
  minor: [
    { label: "A3", midi: 57 }, { label: "B3", midi: 59 }, { label: "C4", midi: 60 },
    { label: "E4", midi: 64 }, { label: "G#4", midi: 68 }
  ],
  chordPad: [
    { label: "Cmaj", midi: [60, 64, 67] },
    { label: "Dmin", midi: [62, 65, 69] },
    { label: "Emin", midi: [64, 67, 71] },
    { label: "Fmaj", midi: [65, 69, 72] },
    { label: "Gmaj", midi: [67, 71, 74] }
  ]
};

const el = {
  toggleBtn: document.getElementById("toggleBtn"),
  panicBtn: document.getElementById("panicBtn"),
  statusBadge: document.getElementById("statusBadge"),
  fpsValue: document.getElementById("fpsValue"),
  handState: document.getElementById("handState"),
  video: document.getElementById("video"),
  canvas: document.getElementById("canvas"),
  overlayHint: document.getElementById("overlayHint"),
  fingerStrip: document.getElementById("fingerStrip"),
  scaleSelect: document.getElementById("scaleSelect"),
  engineSelect: document.getElementById("engineSelect"),
  midiPortSelect: document.getElementById("midiPortSelect"),
  waveSelect: document.getElementById("waveSelect"),
  sensitivityRange: document.getElementById("sensitivityRange"),
  sensitivityVal: document.getElementById("sensitivityVal"),
  gainRange: document.getElementById("gainRange"),
  gainVal: document.getElementById("gainVal"),
  sustainToggle: document.getElementById("sustainToggle"),
};

const ctx = el.canvas.getContext("2d");

let running = false;
let rafId = null;
let handLandmarker = null;
let audioCtx = null;
let baseSampleBuffer = null;
let midiAccess = null;
let midiOut = null;

let streakDown = [0, 0, 0, 0, 0];
let streakUp = [0, 0, 0, 0, 0];
let stableDown = [false, false, false, false, false];
let lastFrameTime = performance.now();
let fpsSmooth = 0;

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function renderFingerStrip() {
  const scale = SCALES[el.scaleSelect.value];
  el.fingerStrip.innerHTML = FINGER_NAMES.map((name, i) => `
    <div class="finger-tile" id="tile-${i}">
      <div class="name">${name}</div>
      <div class="note">${scale[i].label}</div>
    </div>
  `).join("");
}

function setTileActive(i, active) {
  const tile = document.getElementById(`tile-${i}`);
  if (tile) tile.classList.toggle("active", active);
}

async function ensureAudio() {
  if (!audioCtx) audioCtx = new AudioContext();
  if (audioCtx.state === "suspended") await audioCtx.resume();
  if (el.engineSelect.value === "samplePitch" && !baseSampleBuffer) {
    try {
      const res = await fetch("./assets/samples/C4.wav");
      if (res.ok) baseSampleBuffer = await audioCtx.decodeAudioData(await res.arrayBuffer());
    } catch {
      baseSampleBuffer = null;
    }
  }
}

async function initMidi() {
  if (!navigator.requestMIDIAccess) return;
  try {
    midiAccess = await navigator.requestMIDIAccess();
    const outputs = [...midiAccess.outputs.values()];
    el.midiPortSelect.innerHTML = outputs.length
      ? outputs.map(o => `<option value="${o.id}">${o.name}</option>`).join("")
      : `<option value="">Nenhuma porta MIDI encontrada</option>`;
    el.midiPortSelect.disabled = outputs.length === 0;
    midiOut = outputs[0] || null;
    el.midiPortSelect.onchange = () => {
      midiOut = midiAccess.outputs.get(el.midiPortSelect.value) || null;
    };
  } catch {
    el.midiPortSelect.disabled = true;
  }
}

function sendMidi(status, note, velocity = 96) {
  if (!midiOut) return;
  midiOut.send([status, note, velocity]);
}

function triggerNotes(fingerIndex, isOn) {
  const item = SCALES[el.scaleSelect.value][fingerIndex];
  const notes = Array.isArray(item.midi) ? item.midi : [item.midi];
  const engine = el.engineSelect.value;
  const gainLevel = Number(el.gainRange.value) / 100;

  if (!isOn) {
    if (engine === "midi" && !el.sustainToggle.checked) {
      notes.forEach(n => sendMidi(0x80, n, 0));
    }
    return;
  }

  if (engine === "midi") {
    notes.forEach(n => sendMidi(0x90, n, 96));
    return;
  }

  if (!audioCtx) return;

  if (engine === "samplePitch" && baseSampleBuffer) {
    notes.forEach(n => {
      const src = audioCtx.createBufferSource();
      const gain = audioCtx.createGain();
      src.buffer = baseSampleBuffer;
      src.playbackRate.value = Math.pow(2, (n - 60) / 12);
      gain.gain.value = Math.min(1, gainLevel * 0.9);
      src.connect(gain).connect(audioCtx.destination);
      src.start();
    });
    return;
  }

  notes.forEach(n => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = el.waveSelect.value;
    osc.frequency.value = midiToFreq(n);
    const now = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.01, gainLevel * 0.22), now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.55);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.58);
  });
}

function panicMidi() {
  if (!midiOut) return;
  for (let n = 21; n <= 108; n++) midiOut.send([0x80, n, 0]);
}

function detectFingersDown(lm) {
  const wrist = lm[0];
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const thumbDown = dist(lm[4], wrist) < dist(lm[2], wrist) * 1.04;
  const pairs = [[8, 6], [12, 10], [16, 14], [20, 18]];
  const others = pairs.map(([tip, pip]) => dist(lm[tip], wrist) < dist(lm[pip], wrist));
  return [thumbDown, ...others];
}

function drawHand(lm, down) {
  const w = el.canvas.width;
  const h = el.canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(34, 211, 238, 0.55)";
  ctx.lineWidth = 2.5;
  for (const [a, b] of CONNECTIONS) {
    ctx.beginPath();
    ctx.moveTo(lm[a].x * w, lm[a].y * h);
    ctx.lineTo(lm[b].x * w, lm[b].y * h);
    ctx.stroke();
  }

  const tipMap = { 4: 0, 8: 1, 12: 2, 16: 3, 20: 4 };
  lm.forEach((p, idx) => {
    const fIdx = tipMap[idx];
    const isActive = fIdx !== undefined && down[fIdx];
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, isActive ? 9 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = isActive ? "#a855f7" : "#22d3ee";
    ctx.fill();
  });
}

async function initDetector() {
  if (handLandmarker) return;
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU"
    },
    runningMode: "VIDEO",
    numHands: 1
  });
}

function loop(now) {
  if (!running) return;
  const dt = Math.max(1, now - lastFrameTime);
  lastFrameTime = now;
  fpsSmooth = fpsSmooth ? fpsSmooth * 0.88 + (1000 / dt) * 0.12 : 1000 / dt;
  el.fpsValue.textContent = Math.round(fpsSmooth);

  if (el.video.readyState >= 2) {
    if (el.canvas.width !== el.video.videoWidth) {
      el.canvas.width = el.video.videoWidth || 640;
      el.canvas.height = el.video.videoHeight || 480;
    }

    const res = handLandmarker.detectForVideo(el.video, now);
    ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);

    if (res.landmarks?.length) {
      const lm = res.landmarks[0];
      const rawDown = detectFingersDown(lm);
      const threshold = Number(el.sensitivityRange.value);

      for (let i = 0; i < 5; i++) {
        if (rawDown[i]) { streakDown[i]++; streakUp[i] = 0; }
        else { streakUp[i]++; streakDown[i] = 0; }

        if (!stableDown[i] && streakDown[i] >= threshold) {
          stableDown[i] = true;
          setTileActive(i, true);
          triggerNotes(i, true);
        } else if (stableDown[i] && streakUp[i] >= threshold) {
          stableDown[i] = false;
          setTileActive(i, false);
          triggerNotes(i, false);
        }
      }

      drawHand(lm, stableDown);
      el.handState.textContent = `${stableDown.filter(Boolean).length}/5 baixos`;
    } else {
      el.handState.textContent = "Não detectada";
      for (let i = 0; i < 5; i++) {
        if (stableDown[i]) {
          stableDown[i] = false;
          setTileActive(i, false);
          triggerNotes(i, false);
        }
      }
    }
  }

  rafId = requestAnimationFrame(loop);
}

el.toggleBtn.addEventListener("click", async () => {
  if (!running) {
    el.statusBadge.textContent = "Carregando...";
    await ensureAudio();
    await initMidi();
    await initDetector();

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" }
    });
    el.video.srcObject = stream;
    await el.video.play();

    running = true;
    el.overlayHint.classList.add("hidden");
    el.statusBadge.textContent = "Ao vivo";
    el.statusBadge.classList.add("live");
    el.toggleBtn.textContent = "Parar";
    rafId = requestAnimationFrame(loop);
  } else {
    running = false;
    cancelAnimationFrame(rafId);
    el.video.srcObject?.getTracks().forEach(t => t.stop());
    panicMidi();
    el.statusBadge.textContent = "Pausado";
    el.statusBadge.classList.remove("live");
    el.toggleBtn.textContent = "Iniciar câmera";
  }
});

el.panicBtn.addEventListener("click", panicMidi);
el.scaleSelect.addEventListener("change", renderFingerStrip);
el.engineSelect.addEventListener("change", () => ensureAudio());
el.sensitivityRange.addEventListener("input", () => {
  el.sensitivityVal.textContent = `${el.sensitivityRange.value} frames`;
});
el.gainRange.addEventListener("input", () => {
  el.gainVal.textContent = `${el.gainRange.value}%`;
});

renderFingerStrip();
