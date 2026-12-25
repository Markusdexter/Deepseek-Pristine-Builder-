// AURORA Main Entry Point
import { UIController } from './ui.js';

document.addEventListener('DOMContentLoaded', async () => {
  console.log('%cAURORA • Professional Mixing & Mastering Suite', 'color:#00d4ff;font-size:16px;font-weight:bold');
  console.log('%cFollowing Universal AI DAW signal priority hierarchy', 'color:#8a8a96');

  const ui = new UIController();
  window.aurora = {
    engine: ui.engine,
    ui: ui,
    version: '1.1.0-blueprint'
  };

  document.body.addEventListener('click', () => {
    if (ui.engine.ctx && ui.engine.ctx.state === 'suspended') {
      ui.engine.ctx.resume();
    }
  }, { once: true });

  document.getElementById('status-text').textContent = 'AURORA ready • Drop audio files • Priority chain enforced';
});
