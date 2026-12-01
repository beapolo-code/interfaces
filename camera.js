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

        this.stream = null;
        this.deviceId = null;
        this.facingMode = 'environment';
        this.busy = false;

        if (!this.video || !this.gate || !this.startBtn) return;

        var self = this;
        this.startBtn.addEventListener('click', function () { self.start(); });
        if (this.stopBtn) this.stopBtn.addEventListener('click', function () { self.stop(true); });
        if (this.switchBtn) this.switchBtn.addEventListener('click', function () { self.switch(); });
        if (this.fullscreenBtn) this.fullscreenBtn.addEventListener('click', function () { self.fullscreen(); });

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
        this.setMeta('En vivo' + resolution);

        var playPromise = this.video.play();
        if (playPromise && playPromise.catch) playPromise.catch(function () {});

        this.refreshSwitch();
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
