// Each strand follows a trefoil. Its cross-section sits in the plane
// perpendicular to the curve, so the weave holds up from any viewing angle.
const tau = Math.PI * 2;
const stride = 9;
const steps = 640;
const strands = 84;

function weave() {
  const data = new Float32Array(steps * strands * stride);
  let index = 0;
  let seed = 47;

  function random() {
    seed = Math.imul(seed, 16807) >>> 0;
    return seed / 4294967296;
  }

  for (let i = 0; i < steps; i++) {
    const t = tau * i / steps;
    const x = Math.sin(t) + 2 * Math.sin(2 * t);
    const y = Math.cos(t) - 2 * Math.cos(2 * t);
    const z = -1.08 * Math.sin(3 * t);
    const dx = Math.cos(t) + 4 * Math.cos(2 * t);
    const dy = -Math.sin(t) + 4 * Math.sin(2 * t);
    const dz = -3.24 * Math.cos(3 * t);
    const planar = Math.hypot(dx, dy);
    const length = Math.hypot(planar, dz);

    for (let j = 0; j < strands; j++) {
      const angle = tau * j / strands + 2 * t + .34 * Math.sin(6 * t);
      const a = Math.cos(angle);
      const b = Math.sin(angle);
      const nx = (-dy * a - dx * dz / length * b) / planar;
      const ny = (dx * a - dy * dz / length * b) / planar;
      const nz = b * planar / length;
      const fiber = Math.cos(9 * angle - 15 * t);
      const loose = random() < .036;
      const radius = .71 + .043 * fiber + (loose ? random() ** 3 * 1.12 : 0);
      const size = loose ? .5 + random() * 1.5 : 1.6 + random() * .55 + .52 * fiber;
      data[index++] = x + radius * nx;
      data[index++] = y + radius * ny;
      data[index++] = z + radius * nz;
      data[index++] = nx;
      data[index++] = ny;
      data[index++] = nz;
      data[index++] = i / steps;
      data[index++] = size;
      data[index++] = radius;
    }
  }
  return data;
}

// A continuous surface just below the strands occludes the back of the
// knot. Sample every other point and join adjacent rings with triangles.
function surface() {
  const indices = new Uint16Array(steps * strands / 4 * 6);
  let index = 0;
  for (let i = 0; i < steps; i += 2) {
    const ring = i * strands;
    const next = (i + 2) % steps * strands;
    for (let j = 0; j < strands; j += 2) {
      const k = (j + 2) % strands;
      indices[index++] = ring + j;
      indices[index++] = next + j;
      indices[index++] = ring + k;
      indices[index++] = ring + k;
      indices[index++] = next + j;
      indices[index++] = next + k;
    }
  }
  return indices;
}

type Frame = (yaw: number, pitch: number, phase: number, pulse: number) => void;

const vertex = `
  attribute vec3 point;
  attribute vec3 normal;
  attribute vec3 detail;
  uniform vec4 state;
  uniform float scale;
  uniform bool shell;
  varying vec3 ink;

  vec3 rotate(vec3 v) {
    vec2 c = cos(state.xy);
    vec2 s = sin(state.xy);
    v.xz = mat2(c.x, -s.x, s.x, c.x) * v.xz;
    v.yz = mat2(c.y, -s.y, s.y, c.y) * v.yz;
    return v;
  }

  void main() {
    float distance = abs(fract(detail.x - state.z + .5) - .5);
    float wave = 1.0 - smoothstep(.0, .045, distance);
    float kick = state.w * wave;
    float offset = shell ? .64 - detail.z : 0.;
    vec3 p = rotate(point + normal * (offset + .07 * wave + .4 * kick));
    vec3 n = rotate(normal);
    float zoom = 1.0 + .04 * p.z;
    gl_Position = vec4(p.x * .222 * zoom, (-p.y - .43) * .24 * zoom + .108, -p.z * .19, 1.);
    gl_PointSize = max(1., (detail.y + wave * .6 + kick) * scale * zoom);
    float light = clamp(dot(n, vec3(-.36, -.62, .64)) * .34 + .42 + p.z * .21, .0, 1.);
    ink = mix(vec3(.3,.016,.008), vec3(1.,.235,.007), smoothstep(.0,.62,light));
    ink = mix(ink, vec3(1.,.57,.13), smoothstep(.64,1.,light));
    float glint = pow(max(0., dot(n, normalize(vec3(-.4, -.6, .8)))), 10.);
    ink += vec3(.0,.16,.09) * glint;
    if (shell) {
      ink *= vec3(.91,.58,.32);
    } else {
      ink = mix(ink, vec3(1.,.68,.32), .31);
    }
    ink = mix(ink, vec3(1.,.8,.46), wave * (.35 + kick * .6));
  }
`;

const fragment = `
  precision mediump float;
  varying vec3 ink;
  uniform bool shell;
  void main() {
    if (shell) {
      gl_FragColor = vec4(ink, 1.);
      return;
    }
    float r = length(gl_PointCoord - .5);
    if (r > .5) discard;
    gl_FragColor = vec4(ink, 1. - smoothstep(.32, .5, r));
  }
`;

function renderer(gl: WebGLRenderingContext, data: Float32Array) {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }

  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }

  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

  function attribute(name: string, count: number, offset: number) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, count, gl.FLOAT, false, stride * 4, offset * 4);
  }

  attribute('point', 3, 0);
  attribute('normal', 3, 3);
  attribute('detail', 3, 6);
  const mesh = gl.createBuffer();
  const triangles = surface();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
  const shell = gl.getUniformLocation(program, 'shell');
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const state = gl.getUniformLocation(program, 'state');
  const scale = gl.getUniformLocation(program, 'scale');

  const draw: Frame = (yaw, pitch, phase, pulse) => {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(state, yaw, pitch, phase, pulse);
    gl.uniform1f(scale, gl.drawingBufferWidth / 604);
    gl.uniform1i(shell, 1);
    gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_SHORT, 0);
    gl.uniform1i(shell, 0);
    gl.drawArrays(gl.POINTS, 0, steps * strands);
  };

  function release() {
    gl.deleteBuffer(mesh);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  }

  return { draw, release };
}

export function animate(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { antialias: false, powerPreference: 'low-power' });
  if (!gl) {
    return;
  }

  const scene = renderer(gl, weave());
  if (!scene) {
    return;
  }

  const { draw, release } = scene;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let playing = canvas.dataset.playing === 'true';
  let yaw = .12;
  let pitch = -.13;
  let phase = .13;
  let pulse = 0;
  let dragging = false;
  let visible = false;
  let frame = 0;
  let last = 0;

  function paint() {
    draw(yaw, pitch, phase, pulse);
  }

  // Do no animation work when the illustration is off screen or paused.
  function tick(now: number) {
    if (now - last >= 32) {
      const seconds = Math.min((now - last) / 1000, .05);
      last = now;
      phase = (phase + seconds * (.085 + pulse * .35)) % 1;
      pulse = Math.max(0, pulse - seconds * .65);
      if (!dragging) {
        yaw += seconds * .105 * Math.sin(tau * phase);
        pitch += seconds * .048 * Math.cos(tau * phase);
      }
      paint();
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    cancelAnimationFrame(frame);
    if (visible && !document.hidden && playing) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  const size = new ResizeObserver(() => {
    const density = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(canvas.clientWidth * density);
    canvas.height = Math.round(canvas.clientHeight * density);
    paint();
    canvas.dataset.ready = 'true';
  });

  const motion = new MutationObserver(records => {
    playing = canvas.dataset.playing === 'true';
    if (playing && records.some(record => record.attributeName === 'data-pulse')) {
      pulse = 1;
    }
    sync();
  });
  motion.observe(canvas, { attributes: true, attributeFilter: ['data-playing', 'data-pulse'] });
  size.observe(canvas);
  intersection.observe(canvas);
  document.addEventListener('visibilitychange', sync, options);
  canvas.addEventListener('webglcontextlost', () => {
    visible = false;
    sync();
    delete canvas.dataset.ready;
  }, options);
  canvas.addEventListener('pointerdown', event => {
    canvas.setPointerCapture(event.pointerId);
    dragging = true;
  }, options);
  canvas.addEventListener('pointermove', event => {
    if (dragging) {
      yaw += event.movementX * .009;
      pitch -= event.movementY * .009;
      paint();
    }
  }, options);
  canvas.addEventListener('lostpointercapture', () => dragging = false, options);
  canvas.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') {
      yaw += .22;
    } else if (event.key === 'ArrowLeft') {
      yaw -= .22;
    } else if (event.key === 'ArrowDown') {
      pitch -= .22;
    } else if (event.key === 'ArrowUp') {
      pitch += .22;
    } else if (event.key === 'Home') {
      yaw = .12;
      pitch = -.13;
    } else {
      return;
    }

    event.preventDefault();
    paint();
  }, options);

  return () => {
    motion.disconnect();
    controller.abort();
    size.disconnect();
    intersection.disconnect();
    cancelAnimationFrame(frame);
    release();
  };
}
