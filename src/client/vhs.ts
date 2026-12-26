// Эффект видеокассеты: сцена рисуется в буфер, затем проходит через шейдер плёнки.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const shader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, amount: { value: 1 }, hit: { value: 0 }, motion: { value: 1 }, aspect: { value: 1.78 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `
    varying vec2 vUv; uniform sampler2D tDiffuse; uniform float time, amount, hit, motion, aspect;
    const float LINES = 288.;
    float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float noise(float x){ float i = floor(x), f = fract(x); return mix(hash(vec2(i, 7.)), hash(vec2(i + 1., 7.)), f * f * (3. - 2. * f)); }
    vec3 toYiq(vec3 c){ return vec3(dot(c, vec3(.299,.587,.114)), dot(c, vec3(.596,-.274,-.322)), dot(c, vec3(.211,-.523,.312))); }
    vec3 toRgb(vec3 c){ return vec3(c.x + .956*c.y + .621*c.z, c.x - .272*c.y - .647*c.z, c.x - 1.106*c.y + 1.703*c.z); }
    void main(){
      float frame = mod(floor(time * 25.), 997.), line = floor(vUv.y * LINES);
      vec2 uv = vUv;
      // Дрожание строк, проходящая полоса помех и рваный низ кадра
      uv.x += (hash(vec2(line, frame)) - .5) * .0011 * amount * motion;
      uv.x += (noise(vUv.y * 5. + time * 1.7 * motion) - .5) * .0022 * amount;
      float bandY = fract(-time * .09 * motion + .3) * 1.5 - .25;
      float band = exp(-pow((vUv.y - bandY) * 26., 2.)) * (.45 + hit) * motion;
      uv.x += band * (hash(vec2(line, frame + 3.)) - .35) * .018 * amount;
      float foot = smoothstep(.022, 0., vUv.y);
      uv.x += foot * (.03 + .03 * hash(vec2(line, frame + 9.))) * amount;
      uv.x += hit * motion * (hash(vec2(floor(vUv.y * 40.), frame)) - .5) * .03 * amount;

      // Яркость слегка мягкая, цвет сильно размазан вправо: так писала кассета
      float px = .0011 * amount;
      vec3 base = texture2D(tDiffuse, uv).rgb;
      float y0 = toYiq(base).x;
      float yl = toYiq(texture2D(tDiffuse, uv - vec2(px, 0.)).rgb).x, yr = toYiq(texture2D(tDiffuse, uv + vec2(px, 0.)).rgb).x;
      float far = toYiq(texture2D(tDiffuse, uv - vec2(px * 3.2, 0.)).rgb).x;
      float y = mix(y0, (yl + y0 * 2. + yr) * .25, amount) + (y0 - far) * .22 * amount;
      vec2 iq = vec2(0.); float sum = 0.;
      for (int k = 0; k < 9; k++) {
        float f = float(k), w = 1. - f / 10.;
        iq += toYiq(texture2D(tDiffuse, uv - vec2((f - 2.) * .0017 * amount, .0015 * amount)).rgb).yz * w; sum += w;
      }
      iq = iq / sum * mix(1., 1.12, amount);
      float a = .10 * amount * (noise(time * .7 * motion + vUv.y * 2.) - .3); // уход оттенка
      iq = mat2(cos(a), -sin(a), sin(a), cos(a)) * iq;

      // Зерно, белые царапины выпадения сигнала, строки, виньетка
      vec2 cell = vec2(floor(vUv.x * LINES * aspect * .8), line);
      float grain = hash(cell + frame * 13.7) - .5;
      y += grain * (.085 + band * .3 + foot * .5) * amount;
      iq += (vec2(hash(floor(cell / vec2(5., 2.)) + frame * 3.1), hash(floor(cell / vec2(5., 2.)) + frame * 5.3 + 50.)) - .5) * .05 * amount;
      float drop = step(.9993 - band * .02, hash(vec2(line, frame + 21.))) * step(.6, noise(vUv.x * 14. + frame * 3.7));
      y += drop * .4 * amount * motion;
      y = mix(y, y * .90 + .055, amount);
      y *= 1. - .10 * amount * (.5 + .5 * cos(vUv.y * LINES * 6.28318));
      vec2 q = vUv - .5; y *= 1. - dot(q, q) * .55 * amount;
      vec3 c = toRgb(vec3(y, iq));
      gl_FragColor = vec4(clamp(mix(c, c * vec3(1.04, 1., .95), amount), 0., 1.), 1.);
    }`,
};

export class Vhs {
  composer: EffectComposer;
  pass: ShaderPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.pass = new ShaderPass(shader);
    for (const p of [new RenderPass(scene, camera), new OutputPass(), this.pass]) this.composer.addPass(p);
    // При системной настройке «меньше анимации» зерно живёт, но картинка не дёргается и не мигает
    this.pass.uniforms.motion.value = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1;
  }
  resize(w: number, h: number, ratio: number) { this.composer.setPixelRatio(ratio); this.composer.setSize(w, h); this.pass.uniforms.aspect.value = w / h; }
  render(amount: number, time: number, hit: number) {
    const u = this.pass.uniforms; u.amount.value = amount; u.time.value = time % 1000; u.hit.value = hit;
    this.composer.render();
  }
}
