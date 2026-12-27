// One end of the whisper call. Audio goes straight between the two browsers; the
// server only passes the connection details (offer, answer, ICE candidates).

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

export class WhisperEnd {
  /**
   * @param role      'maya' or 'david'. Maya's side makes the offer.
   * @param send      sends a signaling message to the other side
   * @param onStatus  called with: connecting, connected, no-mic, failed
   * @param onLevel   called with the incoming voice level, 0 to 1
   * @param muted     true when both ends share a window, to avoid an echo loop
   */
  constructor({ role, send, onStatus, onLevel, muted }) {
    Object.assign(this, { role, send, onStatus, onLevel, muted });
    this.other = role === 'maya' ? 'david' : 'maya';
    this.closed = false;
    // Ask for the microphone at the click, before billing starts.
    this.mic = navigator.mediaDevices
      ? navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => null)
      : Promise.resolve(null);
    this.jobs = Promise.resolve();
  }

  start() {
    this.#queue(async () => {
      const mic = await this.mic;
      if (this.closed) return;
      this.hasMic = Boolean(mic);
      this.onStatus('connecting', this.hasMic);
      const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
      if (mic) mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      else pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.onicecandidate = (e) => e.candidate && this.#signal({ candidate: e.candidate });
      pc.ontrack = (e) => this.#play(e.streams[0] ?? new MediaStream([e.track]));
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') this.onStatus('connected', this.hasMic);
        if (pc.connectionState === 'failed') this.onStatus('failed', this.hasMic);
      };
      if (this.role === 'maya') {
        await pc.setLocalDescription();
        this.#signal({ description: pc.localDescription });
      }
    });
  }

  /** Handle a message from the other side, in the order it arrived. */
  receive({ description, candidate }) {
    this.#queue(async () => {
      if (!this.pc) return;
      if (description) {
        await this.pc.setRemoteDescription(description);
        if (description.type === 'offer') {
          await this.pc.setLocalDescription();
          this.#signal({ description: this.pc.localDescription });
        }
      } else if (candidate) {
        await this.pc.addIceCandidate(candidate);
      }
    });
  }

  close() {
    this.closed = true;
    cancelAnimationFrame(this.frame);
    this.mic.then((m) => m?.getTracks().forEach((t) => t.stop()));
    this.pc?.close();
    this.audio?.pause();
    this.context?.close();
  }

  #queue(job) {
    this.jobs = this.jobs.then(() => (this.closed ? undefined : job())).catch((e) => {
      console.error('Whisper audio:', e);
      if (!this.closed) this.onStatus('failed', this.hasMic);
    });
  }

  #signal(data) { this.send({ to: this.other, ...data }); }

  #play(stream) {
    this.audio = new Audio();
    this.audio.srcObject = stream;
    this.audio.muted = this.muted;
    this.audio.play().catch(() => {});
    // Drives the level bars from the real incoming audio.
    this.context = new AudioContext();
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 512;
    this.context.createMediaStreamSource(stream).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    const tick = () => {
      analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
      this.onLevel(Math.min(rms * 6, 1));
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }
}
