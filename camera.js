/* =========================================================================
   SEGURIDAD SOS - CÁMARA DEL DISPOSITIVO (WEB)
   -------------------------------------------------------------------------
   Controla la cámara real del dispositivo con getUserMedia. El navegador
   muestra su propio cuadro de permiso la primera vez. El widget se reconoce
   con el atributo data-vigia-camera, por lo que sirve igual para la versión
   móvil web y para el panel de escritorio.
   ========================================================================= */
(function (window, document) {
    'use strict';

    var ERROR_MESSAGES = {
        NotAllowedError: 'Permiso de cámara denegado. Habilítalo en los ajustes del navegador y vuelve a intentarlo.',
        PermissionDeniedError: 'Permiso de cámara denegado. Habilítalo en los ajustes del navegador y vuelve a intentarlo.',
        SecurityError: 'El navegador bloqueó la cámara. Abre la app desde localhost o mediante HTTPS.',
        NotFoundError: 'No se encontró ninguna cámara conectada a este dispositivo.',
        DevicesNotFoundError: 'No se encontró ninguna cámara conectada a este dispositivo.',
        NotReadableError: 'La cámara está siendo usada por otra aplicación. Ciérrala y vuelve a intentarlo.',
        TrackStartError: 'La cámara está siendo usada por otra aplicación. Ciérrala y vuelve a intentarlo.',
        OverconstrainedError: 'La cámara no admite la configuración solicitada. Inténtalo de nuevo o usa otra cámara.',
        NotSupportedError: 'Este navegador no permite acceder a la cámara del dispositivo.',
        AbortError: 'No se pudo iniciar la cámara. Inténtalo de nuevo.'
    };

    function normalizeError(error) {
        var name = error && error.name ? error.name : 'Error';
        return {
            name: name,
            message: ERROR_MESSAGES[name] || 'No se pudo acceder a la cámara del dispositivo.'
        };
    }

    function DeviceCamera(root) {
        this.root = root;
        this.feed = root.querySelector('.camera-feed');
        this.video = root.querySelector('[data-camera-video]');
        this.gate = root.querySelector('[data-camera-gate]');
        this.title = root.querySelector('[data-camera-title]');
        this.message = root.querySelector('[data-camera-message]');
        this.note = root.querySelector('[data-camera-note]');
        this.startBtn = root.querySelector('[data-camera-start]');
        this.stopBtn = root.querySelector('[data-camera-stop]');
        this.switchBtn = root.querySelector('[data-camera-switch]');
        this.fullscreenBtn = root.querySelector('[data-camera-fullscreen]');
        this.actions = root.querySelector('[data-camera-actions]');
        this.meta = root.querySelector('[data-camera-meta]');
        this.badgeText = root.querySelector('[data-camera-badge-text]');
        this.dot = root.querySelector('[data-camera-dot]');
        this.motionBtn = root.querySelector('[data-camera-motion]');
        this.motionIcon = root.querySelector('[data-camera-motion-icon]');
        this.motionAlert = root.querySelector('[data-camera-motion-alert]');
        this.motionCount = root.querySelector('[data-camera-motion-count]');
        this.motionBoxes = root.querySelector('[data-camera-motion-boxes]');
        this.trackBadge = root.querySelector('[data-camera-track-badge]');

        this.stream = null;
        this.deviceId = null;
        this.facingMode = 'environment';
        this.busy = false;

        this.motionEnabled = true;
        this.motionThreshold = 0.04;
        this.motionEvents = 0;
        this.motionTimer = null;
        this.motionAlertTimer = null;
        this.motionCanvas = null;
        this.motionCtx = null;
        this.motionPrev = null;
        this.motionWarmupUntil = 0;
        this.motionCooldownUntil = 0;
        this.motionBoxesHoldUntil = 0;
        this.lastResolution = '';

        if (!this.video || !this.gate || !this.startBtn) return;

        var self = this;
        this.startBtn.addEventListener('click', function () { self.start(); });
        if (this.stopBtn) this.stopBtn.addEventListener('click', function () { self.stop(true); });
        if (this.switchBtn) this.switchBtn.addEventListener('click', function () { self.switch(); });
        if (this.fullscreenBtn) this.fullscreenBtn.addEventListener('click', function () { self.fullscreen(); });
        if (this.motionBtn) this.motionBtn.addEventListener('click', function () { self.toggleMotion(); });

        document.addEventListener('visibilitychange', function () {
            if (document.hidden) self.stop(false);
        });
        window.addEventListener('pagehide', function () { self.stop(false); });

        if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
            navigator.mediaDevices.addEventListener('devicechange', function () {
                self.refreshSwitch();
            });
        }

        this.restorePermissionState();
    }

    DeviceCamera.prototype.isSupported = function () {
        return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    };

    DeviceCamera.prototype.restorePermissionState = function () {
        var self = this;
        if (!this.isSupported()) {
            this.showError('Este navegador no permite acceder a la cámara del dispositivo.');
            return;
        }
        if (!navigator.permissions || !navigator.permissions.query) return;

        navigator.permissions.query({ name: 'camera' }).then(function (status) {
            if (status.state === 'denied') {
                self.showDenied('El permiso de cámara está bloqueado para este sitio.');
            } else if (status.state === 'granted' && !self.stream) {
                self.setMeta('Permiso concedido · Pulsa Habilitar cámara');
            }
        }).catch(function () {
            /* Firefox y algunos navegadores no permiten consultar este permiso. */
        });
    };

    DeviceCamera.prototype.setGate = function (state, title, message, note) {
        if (!this.gate) return;
        this.gate.dataset.state = state;
        this.gate.style.display = 'flex';
        if (this.title) this.title.textContent = title;
        if (this.message) this.message.textContent = message;
        if (this.note) this.note.textContent = note || '';
        if (this.startBtn) {
            this.startBtn.hidden = state === 'requesting';
            this.startBtn.textContent = (state === 'denied' || state === 'error') ? 'Reintentar' : 'Habilitar cámara';
        }
    };

    DeviceCamera.prototype.setMeta = function (text) {
        if (this.meta) this.meta.textContent = text;
    };

    DeviceCamera.prototype.setBadge = function (text, live) {
        if (this.badgeText) this.badgeText.textContent = text;
        if (this.dot) this.dot.hidden = !live;
    };

    DeviceCamera.prototype.setBusy = function (busy) {
        this.busy = busy;
        if (this.startBtn) this.startBtn.disabled = busy;
        if (this.switchBtn) this.switchBtn.disabled = busy;
        if (this.stopBtn) this.stopBtn.disabled = busy;
    };

    DeviceCamera.prototype.showDenied = function (message) {
        this.root.classList.remove('is-active');
        this.haltMotion();
        this.video.style.display = 'none';
        this.actions.hidden = true;
        this.setGate(
            'denied',
            'Permiso de cámara bloqueado',
            message,
            'Toca el candado de la barra de direcciones → Permisos → Cámara → Permitir.'
        );
        this.setBadge('CÁMARA DEL DISPOSITIVO', false);
        this.setMeta('Permiso denegado');
    };

    DeviceCamera.prototype.showError = function (message) {
        this.root.classList.remove('is-active');
        this.haltMotion();
        this.video.style.display = 'none';
        this.actions.hidden = true;
        this.setGate(
            'error',
            'No se pudo iniciar la cámara',
            message,
            'Comprueba que la cámara esté conectada y que ninguna otra app la esté usando.'
        );
        this.setBadge('CÁMARA DEL DISPOSITIVO', false);
        this.setMeta('Cámara no disponible');
    };

    DeviceCamera.prototype.start = function () {
        var self = this;
        if (this.busy) return;

        if (!this.isSupported()) {
            this.showError('Este navegador no permite acceder a la cámara del dispositivo.');
            return;
        }

        if (!window.isSecureContext) {
            this.showError('La cámara requiere un contexto seguro. Abre la app desde localhost o mediante HTTPS.');
            return;
        }

        this.setBusy(true);
        this.root.classList.remove('is-active');
        this.video.style.display = 'none';
        this.actions.hidden = true;
        this.setBadge('CÁMARA DEL DISPOSITIVO', false);
        this.setGate(
            'requesting',
            'Solicitando permiso',
            'Cuando el navegador lo pida, pulsa «Permitir» para activar la cámara.',
            'El video se procesa en tu dispositivo y no se graba ni se envía.'
        );
        this.setMeta('Esperando permiso del navegador…');

        var constraints = {
            audio: false,
            video: this.deviceId
                ? { deviceId: { exact: this.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
                : { facingMode: this.facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }
        };

        navigator.mediaDevices.getUserMedia(constraints).then(function (stream) {
            self.attach(stream);
        }).catch(function (error) {
            var info = normalizeError(error);
            if (info.name === 'NotAllowedError' || info.name === 'PermissionDeniedError' || info.name === 'SecurityError') {
                self.showDenied(info.message);
            } else {
                self.showError(info.message);
            }
        }).then(function () {
            self.setBusy(false);
        });
    };

    DeviceCamera.prototype.attach = function (stream) {
        this.stopStream();

        this.stream = stream;
        this.video.srcObject = stream;
        this.video.muted = true;
        this.video.playsInline = true;
        this.video.style.display = 'block';

        var track = stream.getVideoTracks()[0];
        var settings = track && track.getSettings ? track.getSettings() : {};
        this.deviceId = settings.deviceId || this.deviceId;
        this.facingMode = settings.facingMode || this.facingMode;

        this.root.classList.add('is-active');
        this.gate.style.display = 'none';
        this.actions.hidden = false;
        this.setBadge('EN VIVO • CÁMARA DEL DISPOSITIVO', true);

        var resolution = settings.width && settings.height
            ? ' · ' + settings.width + '×' + settings.height
            : '';
        this.lastResolution = resolution;
        this.setMeta(this.liveMeta());

        var playPromise = this.video.play();
        if (playPromise && playPromise.catch) playPromise.catch(function () {});

        this.refreshSwitch();
        this.startMotion();
    };

    DeviceCamera.prototype.refreshSwitch = function () {
        var self = this;
        if (!this.switchBtn) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
            this.switchBtn.hidden = true;
            return;
        }
        navigator.mediaDevices.enumerateDevices().then(function (devices) {
            var cameras = devices.filter(function (device) { return device.kind === 'videoinput'; });
            self.switchBtn.hidden = cameras.length < 2 || !self.stream;
        }).catch(function () {
            self.switchBtn.hidden = true;
        });
    };

    DeviceCamera.prototype.switch = function () {
        var self = this;
        if (this.busy || !this.stream) return;

        this.setBusy(true);
        this.setMeta('Cambiando de cámara…');

        var previousId = this.deviceId;
        navigator.mediaDevices.enumerateDevices().then(function (devices) {
            var cameras = devices.filter(function (device) { return device.kind === 'videoinput'; });
            if (cameras.length < 2) {
                self.setMeta('Este dispositivo solo tiene una cámara');
                return null;
            }
            var currentIndex = cameras.findIndex(function (camera) {
                return camera.deviceId && camera.deviceId === previousId;
            });
            var next = cameras[(currentIndex + 1) % cameras.length];
            var nextConstraints = next.deviceId
                ? { audio: false, video: { deviceId: { exact: next.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } }
                : { audio: false, video: { facingMode: self.facingMode === 'environment' ? 'user' : 'environment' } };
            return navigator.mediaDevices.getUserMedia(nextConstraints).then(function (stream) {
                self.deviceId = next.deviceId || self.deviceId;
                self.attach(stream);
            });
        }).catch(function (error) {
            self.deviceId = previousId;
            var info = normalizeError(error);
            self.setMeta(info.message);
        }).then(function () {
            self.setBusy(false);
        });
    };

    DeviceCamera.prototype.stopStream = function () {
        if (!this.stream) return;
        this.stream.getTracks().forEach(function (track) { track.stop(); });
        this.stream = null;
    };

    DeviceCamera.prototype.liveMeta = function () {
        return 'En vivo' + this.lastResolution + (this.motionEnabled
            ? ' · Seguimiento de movimiento activo'
            : ' · Seguimiento de movimiento pausado');
    };

    DeviceCamera.prototype.refreshMotionButton = function () {
        if (!this.motionBtn) return;
        var active = this.motionEnabled && !!this.stream;
        if (this.motionIcon) {
            this.motionIcon.textContent = active ? 'motion_sensor_active' : 'motion_sensor_idle';
        }
        this.motionBtn.classList.toggle('motion-on', active);
        this.motionBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        if (this.trackBadge) this.trackBadge.hidden = !active;
        var label = active
            ? 'Desactivar detección de movimiento'
            : 'Activar detección de movimiento';
        this.motionBtn.setAttribute('aria-label', label);
        this.motionBtn.title = label;
    };

    DeviceCamera.prototype.startMotion = function () {
        if (!this.stream || !this.motionEnabled) {
            this.refreshMotionButton();
            return;
        }

        this.motionPrev = null;
        this.motionWarmupUntil = Date.now() + 1200;
        this.motionCooldownUntil = Date.now() + 1200;
        this.refreshMotionButton();

        if (this.motionTimer) return;
        var self = this;
        this.motionTimer = setInterval(function () { self.analyzeFrame(); }, 120);
    };

    DeviceCamera.prototype.haltMotion = function () {
        if (this.motionTimer) {
            clearInterval(this.motionTimer);
            this.motionTimer = null;
        }
        if (this.motionAlertTimer) {
            clearTimeout(this.motionAlertTimer);
            this.motionAlertTimer = null;
        }
        this.motionPrev = null;
        this.root.classList.remove('motion-alert');
        if (this.motionAlert) this.motionAlert.hidden = true;
        this.clearMotionBoxes();
        this.refreshMotionButton();
    };

    DeviceCamera.prototype.toggleMotion = function () {
        this.motionEnabled = !this.motionEnabled;
        if (this.motionEnabled) {
            this.startMotion();
            if (this.motionAlert) this.motionAlert.hidden = true;
            this.root.classList.remove('motion-alert');
        } else {
            this.haltMotion();
        }
        if (this.stream) this.setMeta(this.liveMeta());
        this.refreshMotionButton();
    };

    DeviceCamera.prototype.analyzeFrame = function () {
        if (!this.stream || !this.motionEnabled) return;

        var video = this.video;
        if (!video || video.readyState < 2 || video.paused || video.ended) return;

        try {
            var videoWidth = video.videoWidth || 1280;
            var videoHeight = video.videoHeight || 720;
            var width = 128;
            var height = Math.max(48, Math.round(width * videoHeight / videoWidth));

            if (!this.motionCanvas || this.motionCanvas.width !== width || this.motionCanvas.height !== height) {
                this.motionCanvas = document.createElement('canvas');
                this.motionCanvas.width = width;
                this.motionCanvas.height = height;
                this.motionCtx = this.motionCanvas.getContext('2d', { willReadFrequently: true });
                if (this.motionBoxes) {
                    this.motionBoxes.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
                }
                this.motionPrev = null;
                this.motionWarmupUntil = Date.now() + 600;
            }

            this.motionCtx.drawImage(video, 0, 0, width, height);
            var frame = this.motionCtx.getImageData(0, 0, width, height).data;
            var now = Date.now();

            if (now < this.motionWarmupUntil) {
                this.motionPrev = frame;
                return;
            }

            var previous = this.motionPrev;
            this.motionPrev = frame;
            if (!previous) return;

            var result = this.detectRegions(frame, previous, width, height);

            // Un cambio de iluminación afecta casi toda la imagen: se ignora.
            if (result.ratio > 0.6) {
                this.motionWarmupUntil = now + 700;
                this.clearMotionBoxes();
                return;
            }

            if (result.regions.length) {
                this.motionBoxesHoldUntil = now + 500;
                this.renderMotionBoxes(result.regions, width, height);
            } else if (now > this.motionBoxesHoldUntil) {
                this.clearMotionBoxes();
            }

            if (result.ratio >= this.motionThreshold && now >= this.motionCooldownUntil) {
                this.triggerMotion(result.ratio);
            }
        } catch (error) {
            /* Si el navegador no permite leer el fotograma, se omite el análisis. */
        }
    };

    DeviceCamera.prototype.detectRegions = function (frame, previous, width, height) {
        var cell = 8;
        var cols = Math.ceil(width / cell);
        var rows = Math.ceil(height / cell);
        var counts = new Uint16Array(cols * rows);
        var changed = 0;
        var x;
        var y;

        for (y = 0; y < height; y++) {
            var rowCell = Math.floor(y / cell) * cols;
            for (x = 0; x < width; x++) {
                var i = (y * width + x) * 4;
                var delta = Math.abs(frame[i] - previous[i]) +
                    Math.abs(frame[i + 1] - previous[i + 1]) +
                    Math.abs(frame[i + 2] - previous[i + 2]);
                if (delta > 90) {
                    changed++;
                    counts[rowCell + Math.floor(x / cell)]++;
                }
            }
        }

        // Cada celda necesita al menos 4 píxeles alterados para contar como movimiento.
        var mask = new Uint8Array(cols * rows);
        for (var c = 0; c < mask.length; c++) {
            if (counts[c] >= 4) mask[c] = 1;
        }

        var visited = new Uint8Array(cols * rows);
        var regions = [];

        for (var start = 0; start < mask.length; start++) {
            if (!mask[start] || visited[start]) continue;

            var stack = [start];
            visited[start] = 1;
            var minCol = cols;
            var maxCol = -1;
            var minRow = rows;
            var maxRow = -1;
            var size = 0;

            while (stack.length) {
                var current = stack.pop();
                var cx = current % cols;
                var cy = Math.floor(current / cols);
                size++;
                if (cx < minCol) minCol = cx;
                if (cx > maxCol) maxCol = cx;
                if (cy < minRow) minRow = cy;
                if (cy > maxRow) maxRow = cy;

                for (var dy = -1; dy <= 1; dy++) {
                    for (var dx = -1; dx <= 1; dx++) {
                        if (!dx && !dy) continue;
                        var nx = cx + dx;
                        var ny = cy + dy;
                        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
                        var neighbor = ny * cols + nx;
                        if (mask[neighbor] && !visited[neighbor]) {
                            visited[neighbor] = 1;
                            stack.push(neighbor);
                        }
                    }
                }
            }

            if (size < 2) continue;
            regions.push({
                x: minCol * cell,
                y: minRow * cell,
                width: Math.min((maxCol - minCol + 1) * cell, width - minCol * cell),
                height: Math.min((maxRow - minRow + 1) * cell, height - minRow * cell),
                size: size
            });
        }

        regions.sort(function (a, b) { return b.size - a.size; });
        return {
            ratio: changed / (width * height),
            regions: regions.slice(0, 5)
        };
    };

    DeviceCamera.prototype.renderMotionBoxes = function (regions, width, height) {
        var svg = this.motionBoxes;
        if (!svg) return;

        var viewBox = '0 0 ' + width + ' ' + height;
        if (svg.getAttribute('viewBox') !== viewBox) svg.setAttribute('viewBox', viewBox);

        while (svg.firstChild) svg.removeChild(svg.firstChild);

        for (var i = 0; i < regions.length; i++) {
            var region = regions[i];
            if (region.width < 8 || region.height < 8) continue;
            var rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            rect.setAttribute('x', region.x);
            rect.setAttribute('y', region.y);
            rect.setAttribute('width', region.width);
            rect.setAttribute('height', region.height);
            rect.setAttribute('rx', 1.5);
            rect.setAttribute('ry', 1.5);
            rect.setAttribute('class', 'camera-motion-box');
            svg.appendChild(rect);
        }

        svg.hidden = false;
    };

    DeviceCamera.prototype.clearMotionBoxes = function () {
        this.motionBoxesHoldUntil = 0;
        if (!this.motionBoxes) return;
        while (this.motionBoxes.firstChild) this.motionBoxes.removeChild(this.motionBoxes.firstChild);
        this.motionBoxes.hidden = true;
    };

    DeviceCamera.prototype.triggerMotion = function (ratio) {
        var self = this;
        this.motionEvents++;
        this.motionCooldownUntil = Date.now() + 8000;

        this.root.classList.add('motion-alert');
        if (this.motionAlert) this.motionAlert.hidden = false;
        if (this.motionCount) this.motionCount.textContent = String(this.motionEvents);

        this.setBadge('MOVIMIENTO DETECTADO', true);
        this.setMeta('Movimiento sospechoso · Evento ' + this.motionEvents);

        if (this.motionAlertTimer) clearTimeout(this.motionAlertTimer);
        this.motionAlertTimer = setTimeout(function () {
            self.clearMotionAlert();
        }, 6000);

        try {
            document.dispatchEvent(new CustomEvent('vigia:motion', {
                detail: { camera: this, events: this.motionEvents, ratio: ratio }
            }));
        } catch (error) {
            /* CustomEvent no disponible en navegadores muy antiguos. */
        }
    };

    DeviceCamera.prototype.clearMotionAlert = function () {
        this.motionAlertTimer = null;
        this.root.classList.remove('motion-alert');
        if (this.motionAlert) this.motionAlert.hidden = true;
        if (this.stream) {
            this.setBadge('EN VIVO • CÁMARA DEL DISPOSITIVO', true);
            this.setMeta(this.liveMeta());
        }
    };

    DeviceCamera.prototype.stop = function (userInitiated) {
        if (!this.stream) {
            if (userInitiated) this.resetIdle();
            return;
        }

        this.stopStream();
        try { this.video.pause(); } catch (error) { /* ignorar */ }
        this.video.srcObject = null;
        this.video.style.display = 'none';
        this.root.classList.remove('is-active');
        this.actions.hidden = true;
        this.haltMotion();
        this.setBadge('CÁMARA DEL DISPOSITIVO', false);

        if (userInitiated) {
            this.resetIdle();
        } else {
            this.setGate(
                'idle',
                'Cámara en pausa',
                'La cámara se detuvo para proteger tu privacidad. Puedes activarla de nuevo.',
                'El video se procesa en tu dispositivo y no se graba ni se envía.'
            );
            this.setMeta('Cámara en pausa');
        }
    };

    DeviceCamera.prototype.resetIdle = function () {
        this.setGate(
            'idle',
            'Habilita tu cámara',
            'Para ver el video en vivo, permite el acceso cuando el navegador lo solicite.',
            'El video se procesa en tu dispositivo y no se graba ni se envía.'
        );
        this.setMeta('Cámara detenida');
    };

    DeviceCamera.prototype.fullscreen = function () {
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(function () {});
            return;
        }
        if (this.feed && this.feed.requestFullscreen) {
            this.feed.requestFullscreen().catch(function () {});
            return;
        }
        if (this.video && this.video.webkitEnterFullscreen) {
            this.video.webkitEnterFullscreen();
        }
    };

    var instances = [];

    function initCameras() {
        var roots = document.querySelectorAll('[data-vigia-camera]');
        for (var i = 0; i < roots.length; i++) {
            if (roots[i].dataset.cameraReady === '1') continue;
            roots[i].dataset.cameraReady = '1';
            instances.push(new DeviceCamera(roots[i]));
        }
    }

    window.VigiaCamera = {
        instances: instances,
        normalizeError: normalizeError,
        stopAll: function () {
            instances.forEach(function (camera) { camera.stop(false); });
        },
        refresh: initCameras
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCameras);
    } else {
        initCameras();
    }
})(window, document);
