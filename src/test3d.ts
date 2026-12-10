import { Fight } from './fight';
import { FIGHTERS } from './data';
const cv = document.getElementById('game') as HTMLCanvasElement;
const f = new Fight(cv, FIGHTERS.find(x => x.id === 'jensen')!, FIGHTERS.find(x => x.id === 'husk')!, 'sandhill', 'easy');
declare const window: any;
window.fight = f;
let n = 0;
const pad: any = { left: false, right: false, up: false, down: false, punch: false, kick: false, grab: false, super: false, bomb: false };
function frame() {
  if (n === 300) { f.f1.super_ = 100; pad.super = true; }
  else pad.super = false;
  if (n === 600) f.startScandal(f.f2);
  f.step(1, pad);
  f.draw();
  n++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
