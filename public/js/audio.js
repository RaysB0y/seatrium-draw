const STORAGE_KEY = "spinDrawMuted";

export class AudioManager {
  constructor() {
    this.context = null;
    this.muted = localStorage.getItem(STORAGE_KEY) === "true";
    this.intro = new Audio("/audio/intro.mp3");
    this.draw = new Audio("/audio/draw.mp3");
    this.winnerAudio = new Audio("/audio/winner.mp3");
    this.intro.loop = true;
    this.winnerAudio.loop = false;
    this.intro.volume = 0.38;
    this.draw.volume = 0.72;
    this.winnerAudio.volume = 0.82;
    this.effectsVolume = Number(localStorage.getItem("globalComplianceEffectsVolume") || "0.72");
    this.intro.volume = Number(localStorage.getItem("globalComplianceMusicVolume") || "0.38");
    this.draw.volume = this.effectsVolume;
    this.winnerAudio.volume = this.effectsVolume;
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return null;
      this.context = new AudioContext();
    }
    if (this.context.state === "suspended") this.context.resume();
    return this.context;
  }

  toggle() {
    return this.setMuted(!this.muted);
  }

  setMuted(muted) {
    const nextMuted = Boolean(muted);
    if (this.muted === nextMuted) return this.muted;
    this.muted = nextMuted;
    localStorage.setItem(STORAGE_KEY, String(this.muted));
    if (this.muted) {
      this.intro.pause();
      this.draw.pause();
      this.winnerAudio.pause();
    } else {
      this.ensureContext();
      this.intro.play().catch(() => {});
    }
    return this.muted;
  }

  setMusicVolume(volume) {
    const normalized = Math.max(0, Math.min(1, Number(volume)));
    this.intro.volume = normalized;
    localStorage.setItem("globalComplianceMusicVolume", String(normalized));
  }

  setEffectsVolume(volume) {
    const normalized = Math.max(0, Math.min(1, Number(volume)));
    this.effectsVolume = normalized;
    this.draw.volume = normalized;
    this.winnerAudio.volume = normalized;
    localStorage.setItem("globalComplianceEffectsVolume", String(normalized));
  }

  playIntro() {
    if (this.muted) return;
    this.intro.currentTime = 0;
    this.intro.play().catch(() => {});
  }

  async playDraw() {
    if (this.muted) return;
    this.intro.pause();
    this.winnerAudio.pause();
    this.draw.currentTime = 0;
    await this.draw.play().catch(() => {});
  }

  tick() {
    const context = this.ensureContext();
    if (!context) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(880, context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(520, context.currentTime + 0.025);
    gain.gain.setValueAtTime(0.045, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.035);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.04);
  }

  winner() {
    if (!this.muted) {
      this.draw.pause();
      this.winnerAudio.currentTime = 0;
      this.winnerAudio.play().catch(() => {});
      this.intro.play().catch(() => {});
    }
    const context = this.ensureContext();
    if (!context) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + index * 0.09;
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.32);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.34);
    });
  }

  stopWinner() {
    this.winnerAudio.pause();
    this.winnerAudio.currentTime = 0;
  }

  startDraw() {
    const context=this.ensureContext();
    if(!context)return;
    const oscillator=context.createOscillator();
    const gain=context.createGain();
    oscillator.type="sawtooth";
    oscillator.frequency.setValueAtTime(180,context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(420,context.currentTime+.45);
    gain.gain.setValueAtTime(.055,context.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001,context.currentTime+.48);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime+.5);
  }

  reelStop() {
    const context=this.ensureContext();
    if(!context)return;
    const oscillator=context.createOscillator();
    const gain=context.createGain();
    oscillator.type="triangle";
    oscillator.frequency.setValueAtTime(320,context.currentTime);
    gain.gain.setValueAtTime(.07,context.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001,context.currentTime+.12);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime+.13);
  }
}
