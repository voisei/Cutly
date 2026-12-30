import type { Fx } from '../model/types';

const VERTEX = `#version 300 es
in vec2 at;
out vec2 uv;
void main() {
  uv = vec2(at.x, 1.0 - at.y);
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D tex;
uniform vec2 size;
uniform float unit, seed;
uniform float temperature, tint, sepia, teal, fade, sharpen, vignette, grain, mosaic, rgb;
uniform vec4 key;
uniform vec2 keyRange;
in vec2 uv;
out vec4 result;

vec4 plain(vec4 c) { return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 pick(vec2 p) {
  if (mosaic * unit > 1.0) {
    vec2 cell = vec2(mosaic * unit) / size;
    return plain(textureLod(tex, clamp((floor(p / cell) + 0.5) * cell, 0.0, 1.0), max(0.0, log2(mosaic * unit) - 1.0)));
  }
  return plain(textureLod(tex, p, 0.0));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec2 chroma(vec3 c) {
  return vec2(-0.169 * c.r - 0.331 * c.g + 0.5 * c.b, 0.5 * c.r - 0.419 * c.g - 0.081 * c.b);
}
float noise(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031 + seed);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec4 c = pick(uv);
  if (rgb > 0.0) {
    vec2 d = vec2(rgb * unit / size.x, 0.0);
    vec4 l = pick(uv - d), r = pick(uv + d);
    c = vec4(l.r, c.g, r.b, max(c.a, max(l.a, r.a)));
  }
  if (sharpen > 0.0) {
    vec2 px = vec2(max(1.0, unit)) / size;
    vec3 near = (pick(uv + vec2(px.x, 0.0)).rgb + pick(uv - vec2(px.x, 0.0)).rgb
      + pick(uv + vec2(0.0, px.y)).rgb + pick(uv - vec2(0.0, px.y)).rgb) * 0.25;
    c.rgb = clamp(c.rgb + (c.rgb - near) * sharpen * 2.5, 0.0, 1.0);
  }
  if (key.a > 0.0) {
    float far = distance(chroma(c.rgb), chroma(key.rgb));
    float keep = smoothstep(keyRange.x, keyRange.x + keyRange.y, far);
    // 가장자리에 남는 배경색을 걷어 낸다.
    float spill = 1.0 - smoothstep(keyRange.x, keyRange.x + keyRange.y + 0.22, far);
    vec3 k = key.rgb;
    if (k.g >= k.r && k.g >= k.b) c.g = mix(c.g, min(c.g, max(c.r, c.b)), spill);
    else if (k.b >= k.r) c.b = mix(c.b, min(c.b, max(c.r, c.g)), spill);
    else c.r = mix(c.r, min(c.r, max(c.g, c.b)), spill);
    c.a *= keep;
  }
  c.rgb *= vec3(1.0 + 0.22 * temperature + 0.08 * tint, 1.0 + 0.02 * temperature - 0.14 * tint, 1.0 - 0.26 * temperature + 0.08 * tint);
  float l = luma(c.rgb);
  if (teal > 0.0) c.rgb += teal * mix(vec3(-0.09, 0.02, 0.1), vec3(0.11, 0.03, -0.1), smoothstep(0.1, 0.8, l));
  if (sepia > 0.0) c.rgb = mix(c.rgb, vec3(l * 1.12 + 0.05, l * 0.93 + 0.02, l * 0.7), sepia);
  if (fade > 0.0) c.rgb = mix(c.rgb, c.rgb * 0.78 + 0.16, fade);
  if (vignette > 0.0) c.rgb *= 1.0 - vignette * smoothstep(0.35, 1.05, length((uv - 0.5) * 2.0) * 0.75);
  if (grain > 0.0) c.rgb += (noise(floor(uv * size / max(1.0, unit * 1.5))) - 0.5) * grain * 0.32;
  c = clamp(c, 0.0, 1.0);
  result = vec4(c.rgb * c.a, c.a);
}`;

type Gl = {
  canvas: OffscreenCanvas;
  gl: WebGL2RenderingContext;
  at: (name: string) => WebGLUniformLocation | null;
};

let ready: Gl | null | undefined;

const setup = (): Gl | null => {
  const canvas = new OffscreenCanvas(2, 2);
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, 'at');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  // 그래픽 장치가 초기화되면 다음에 다시 만든다.
  canvas.addEventListener('contextlost', () => {
    ready = undefined;
  });
  return { canvas, gl, at: (name) => gl.getUniformLocation(program, name) };
};

const context = (): Gl | null => {
  if (ready !== undefined) return ready;
  try {
    ready = setup();
  } catch (e) {
    console.warn('이 기기에서는 화면 효과를 쓸 수 없습니다.', e);
    ready = null;
  }
  return ready;
};

export const supportsFx = (): boolean => !!context();

const VALUES = ['temperature', 'tint', 'sepia', 'teal', 'fade', 'sharpen', 'vignette', 'grain', 'mosaic', 'rgb'] as const;

export const needsShader = (fx: Fx): boolean => !!fx.key || VALUES.some((v) => fx[v] !== 0);

const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

/**
 * 효과를 적용한 캔버스를 돌려준다. 다음 호출 때 덮어쓰므로 바로 그려야 한다.
 * unit은 프로젝트 1px이 source에서 몇 px인지다. 그래서 미리보기와 결과물의 알갱이 크기가 같다.
 */
export const applyFx = (source: OffscreenCanvas, fx: Fx, unit: number, t: number): OffscreenCanvas => {
  const g = context();
  if (!g || !needsShader(fx)) return source;
  const { gl, canvas, at } = g;
  const { width, height } = source;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  gl.viewport(0, 0, width, height);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, fx.mosaic > 0 ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR);
  if (fx.mosaic > 0) gl.generateMipmap(gl.TEXTURE_2D);
  gl.uniform2f(at('size'), width, height);
  gl.uniform1f(at('unit'), unit);
  gl.uniform1f(at('seed'), (t * 7.31) % 1);
  for (const v of VALUES) gl.uniform1f(at(v), fx[v]);
  gl.uniform4f(at('key'), ...(fx.key ? rgbOf(fx.key.color) : ([0, 0, 0] as [number, number, number])), fx.key ? 1 : 0);
  gl.uniform2f(at('keyRange'), (fx.key?.range ?? 0) * 0.5, Math.max(0.004, (fx.key?.soft ?? 0) * 0.3));
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
};
