/* =========================================================================
   SEGURIDAD SOS - ESQUELETO DE MANOS Y CUERPO (MEDIAPIPE TASKS VISION)
   -------------------------------------------------------------------------
   Dibuja en tiempo real los 21 landmarks de cada mano y los nodos
   principales del torso/brazos sobre el video de la cámara existente.

   - No modifica el flujo de camera.js: solo lee el <video> y su estado.
   - Usa un <canvas> superpuesto dentro de .camera-feed.
   - Detecta si el video tiene efecto espejo (scaleX(-1)) y lo respeta.
   - Los modelos se cargan por CDN y la inferencia ocurre en el navegador.
   ========================================================================= */

const MEDIAPIPE_VERSION = '0.10.14';
const MEDIAPIPE_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
const MEDIAPIPE_WASM = `${MEDIAPIPE_BASE}/wasm`;
const POSE_MODEL_URL =
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const HAND_MODEL_URL =
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const STORAGE_KEY = 'vigia:skeleton-enabled';
const DETECTION_FPS = 12;

/* Torso y brazos: hombros, codos, muñecas, caderas. */
const POSE_CONNECTIONS = [
    [11, 12],
    [11, 13], [13, 15],
    [12, 14], [14, 16],
    [11, 23], [12, 24], [23, 24]
];

const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17]
];

const POSE_COLOR = '#00F2FE';
const LEFT_HAND_COLOR = '#B6FF6E';
const RIGHT_HAND_COLOR = '#FFD166';

let modelsPromise = null;
let loadFailures = 0;

function readPreference() {
    try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        return stored === null ? true : stored === '1';
    } catch (error) {
        return true;
    }
}

function savePreference(enabled) {
    try {
        window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    } catch (error) {
        /* Algunos navegadores bloquean localStorage en file:// */
    }
}

function notify(message) {
    if (typeof window.showToast === 'function') {
        try {
            window.showToast(message);
        } catch (error) {
            /* La notificación es opcional. */
        }
    }
}

async function createModels(delegate) {
    // Tras un fallo se usa una URL distinta: el navegador cachea el error del
    // import() anterior y impediría reintentar sin recargar la página.
    const suffix = loadFailures > 0 ? `?retry=${loadFailures}` : '';
    const vision = await import(`${MEDIAPIPE_BASE}/vision_bundle.mjs${suffix}`);
    const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);

    const pose = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate: delegate
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputSegmentationMasks: false
    });

    try {
        const hands = await vision.HandLandmarker.createFromOptions(fileset, {
            baseOptions: {
                modelAssetPath: HAND_MODEL_URL,
                delegate: delegate
            },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5
        });
        return { pose: pose, hands: hands, delegate: delegate };
    } catch (error) {
        if (pose && typeof pose.close === 'function') pose.close();
        throw error;
    }
}

function loadModels() {
    if (!modelsPromise) {
        modelsPromise = (async function () {
            try {
                return await createModels('GPU');
            } catch (gpuError) {
                return await createModels('CPU');
            }
        })().catch(function (error) {
            modelsPromise = null;
            loadFailures++;
            throw error;
        });
    }
    return modelsPromise;
}

/* -------------------------------------------------------------------------
   Dibujo
   ------------------------------------------------------------------------- */

function createMapper(video, width, height) {
    const videoWidth = video.videoWidth || 1280;
    const videoHeight = video.videoHeight || 720;
    const scale = Math.max(width / videoWidth, height / videoHeight);
    const drawWidth = videoWidth * scale;
    const drawHeight = videoHeight * scale;
    const offsetX = (width - drawWidth) / 2;
    const offsetY = (height - drawHeight) / 2;

    return function map(landmark) {
        return {
            x: landmark.x * drawWidth + offsetX,
            y: landmark.y * drawHeight + offsetY
        };
    };
}

function drawConnections(ctx, points, connections, color, width) {
    const passes = [
        { color: 'rgba(0, 0, 0, 0.6)', width: width + 4.5 },
        { color: color, width: width }
    ];

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let p = 0; p < passes.length; p++) {
        ctx.beginPath();
        for (let i = 0; i < connections.length; i++) {
            const a = points[connections[i][0]];
            const b = points[connections[i][1]];
            if (!a || !b) continue;
            if (a.visibility !== undefined && a.visibility < 0.5) continue;
            if (b.visibility !== undefined && b.visibility < 0.5) continue;
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
        }
        ctx.strokeStyle = passes[p].color;
        ctx.lineWidth = passes[p].width;
        ctx.stroke();
    }
}

function drawPoints(ctx, points, color, radius) {
    for (let i = 0; i < points.length; i++) {
        const point = points[i];
        if (!point) continue;
        if (point.visibility !== undefined && point.visibility < 0.5) continue;

        ctx.beginPath();
        ctx.arc(point.x, point.y, radius + 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(point.x, point.y, Math.max(1, radius - 1.2), 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
    }
}

/* -------------------------------------------------------------------------
   Controlador por cámara
   ------------------------------------------------------------------------- */

class SkeletonOverlay {
    constructor(camera) {
        this.root = camera.root;
        this.video = camera.video || this.root.querySelector('[data-camera-video]');
        this.feed = camera.feed || this.root.querySelector('.camera-feed');
        this.canvas = this.root.querySelector('[data-camera-skeleton]');
        this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
        this.toggle = this.root.querySelector('[data-camera-skeleton-toggle]');
        this.icon = this.root.querySelector('[data-camera-skeleton-icon]');

        this.enabled = readPreference();
        this.loading = false;
        this.failed = false;
        this.models = null;
        this.lastDetection = 0;
        this.width = 0;
        this.height = 0;

        if (!this.video || !this.feed || !this.ctx) return;

        if (this.toggle) {
            this.toggle.addEventListener('click', () => this.toggleEnabled());
        }

        this.syncUI();
        this.tick = this.tick.bind(this);
        this.animationFrame = requestAnimationFrame(this.tick);
    }

    syncUI() {
        if (!this.toggle) return;

        const on = this.enabled && !this.loading;
        this.toggle.classList.toggle('skeleton-on', on);
        this.toggle.classList.toggle('skeleton-loading', this.loading);
        this.toggle.setAttribute('aria-pressed', on ? 'true' : 'false');

        const label = this.loading
            ? 'Cargando esqueleto…'
            : (this.enabled ? 'Desactivar esqueleto de manos y cuerpo' : 'Activar esqueleto de manos y cuerpo');
        this.toggle.setAttribute('aria-label', label);
        this.toggle.title = label;

        if (this.icon) {
            this.icon.textContent = this.loading
                ? 'progress_activity'
                : (this.enabled ? 'accessibility_new' : 'accessibility');
        }
    }

    toggleEnabled() {
        this.enabled = !this.enabled;
        savePreference(this.enabled);

        if (!this.enabled) {
            this.clear();
            this.syncUI();
            notify('Esqueleto desactivado');
            return;
        }

        this.failed = false;
        this.syncUI();

        if (this.models) {
            notify('Esqueleto de manos y cuerpo activado');
        } else {
            this.ensureModels();
        }
    }

    ensureModels() {
        if (this.models || this.loading) return;

        this.loading = true;
        this.syncUI();
        notify('Cargando esqueleto de manos y cuerpo…');

        loadModels().then((models) => {
            this.models = models;
            this.loading = false;
            this.failed = false;
            this.syncUI();
            if (this.enabled) notify('Esqueleto de manos y cuerpo activado');
        }).catch((error) => {
            console.error('[Skeleton] No se pudieron cargar los modelos de MediaPipe:', error);
            this.loading = false;
            this.failed = true;
            this.enabled = false;
            this.syncUI();
            notify('No se pudo cargar el esqueleto. Revisa tu conexión a internet.');
        });
    }

    isCameraActive() {
        return this.root.classList.contains('is-active') &&
            !!this.video.srcObject &&
            !this.video.paused &&
            !this.video.ended &&
            this.video.readyState >= 2;
    }

    /* Si la tarjeta no está visible (otra pestaña/pantalla), no se infiere nada.
       No se usa offsetParent porque en pantalla completa el contenedor pasa a
       position: fixed y offsetParent devuelve null aunque sí sea visible. */
    isHidden() {
        if (!this.feed) return true;
        if (this.feed.clientWidth === 0 || this.feed.clientHeight === 0) return true;
        return this.feed.getClientRects().length === 0;
    }

    tick() {
        this.animationFrame = requestAnimationFrame(this.tick);

        if (!this.ctx) return;

        if (!this.enabled || document.hidden || !this.isCameraActive() || this.isHidden()) {
            this.clear();
            return;
        }

        if (!this.models) {
            this.clear();
            if (!this.loading && !this.failed) this.ensureModels();
            return;
        }

        const now = performance.now();
        const fps = this.models.delegate === 'CPU' ? 6 : DETECTION_FPS;
        if (now - this.lastDetection < 1000 / fps) return;
        this.lastDetection = now;

        try {
            const poseResult = this.models.pose.detectForVideo(this.video, now);
            const handResult = this.models.hands.detectForVideo(this.video, now);
            this.draw(poseResult, handResult);
        } catch (error) {
            /* Un fotograma fallido no debe romper la app. */
        }
    }

    prepareCanvas() {
        const width = this.feed.clientWidth;
        const height = this.feed.clientHeight;
        if (!width || !height) return false;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);

        if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
            this.canvas.width = pixelWidth;
            this.canvas.height = pixelHeight;
        }

        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.width = width;
        this.height = height;
        this.syncMirror();
        return true;
    }

    syncMirror() {
        const transform = window.getComputedStyle(this.video).transform;
        const mirrored = (transform && transform !== 'none' && /^matrix\(-/.test(transform)) ||
            this.video.classList.contains('mirrored') ||
            this.video.dataset.mirror === 'true';
        const value = mirrored ? 'scaleX(-1)' : '';
        if (this.canvas.style.transform !== value) this.canvas.style.transform = value;
    }

    draw(poseResult, handResult) {
        if (!this.prepareCanvas()) return;

        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.width, this.height);

        const map = createMapper(this.video, this.width, this.height);

        if (poseResult && poseResult.landmarks) {
            for (let p = 0; p < poseResult.landmarks.length; p++) {
                const points = poseResult.landmarks[p].map(function (landmark) {
                    const point = map(landmark);
                    point.visibility = landmark.visibility === undefined ? 1 : landmark.visibility;
                    return point;
                });
                drawConnections(ctx, points, POSE_CONNECTIONS, POSE_COLOR, 3.5);
                drawPoints(ctx, points, POSE_COLOR, 2.6);
            }
        }

        if (handResult && handResult.landmarks) {
            for (let h = 0; h < handResult.landmarks.length; h++) {
                const handedness = handResult.handedness && handResult.handedness[h] &&
                    handResult.handedness[h][0] ? handResult.handedness[h][0].categoryName : '';
                const color = handedness === 'Left' ? LEFT_HAND_COLOR : RIGHT_HAND_COLOR;
                const points = handResult.landmarks[h].map(function (landmark) {
                    return map(landmark);
                });
                drawConnections(ctx, points, HAND_CONNECTIONS, color, 3);
                drawPoints(ctx, points, color, 2.3);
            }
        }
    }

    clear() {
        if (!this.ctx) return;
        if (this.canvas.width && this.canvas.height) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }
}

/* -------------------------------------------------------------------------
   Inicialización
   ------------------------------------------------------------------------- */

window.VigiaSkeleton = {
    version: MEDIAPIPE_VERSION,
    controllers: [],
    loadModels: loadModels
};

function initSkeleton() {
    const cameras = window.VigiaCamera && window.VigiaCamera.instances
        ? window.VigiaCamera.instances
        : [];

    for (let i = 0; i < cameras.length; i++) {
        const camera = cameras[i];
        if (!camera.root || camera.root.dataset.skeletonReady === '1') continue;
        camera.root.dataset.skeletonReady = '1';
        window.VigiaSkeleton.controllers.push(new SkeletonOverlay(camera));
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSkeleton);
} else {
    initSkeleton();
}
