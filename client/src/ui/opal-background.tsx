import { useEffect, useRef } from "react";

const vertexShaderSource = `
  attribute vec2 position;
  varying vec2 uv;

  void main() {
    uv = position * 0.5 + 0.5;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragmentShaderSource = `
  precision highp float;

  varying vec2 uv;
  uniform float time;
  uniform vec2 resolution;

  float hash(vec2 point) {
    return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 point) {
    vec2 cell = floor(point);
    vec2 local = fract(point);
    local = local * local * (3.0 - 2.0 * local);

    return mix(
      mix(hash(cell), hash(cell + vec2(1.0, 0.0)), local.x),
      mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), local.x),
      local.y
    );
  }

  float fbm(vec2 point) {
    float value = 0.0;
    float amplitude = 0.5;

    for (int octave = 0; octave < 6; octave++) {
      value += amplitude * noise(point);
      point = point * 2.02 + 13.1;
      amplitude *= 0.5;
    }

    return value;
  }

  vec3 spectrum(float value) {
    vec3 phase = vec3(0.0, 0.33, 0.67);
    return 0.58 + 0.42 * cos(6.28318 * (value + phase));
  }

  void main() {
    vec2 point = uv - 0.5;
    point.x *= resolution.x / resolution.y;

    float drift = time * 0.03;

    vec2 warp1 = vec2(
      fbm(point * 1.4 + vec2(0.0, drift)),
      fbm(point * 1.4 + vec2(5.2, -drift * 0.8) + 1.3)
    );

    vec2 warp2 = vec2(
      fbm(point * 1.4 + warp1 * 2.4 + vec2(1.7, 9.2) + drift * 0.6),
      fbm(point * 1.4 + warp1 * 2.4 + vec2(8.3, 2.8) - drift * 0.5)
    );

    float field = fbm(point * 1.4 + warp2 * 2.6);

    vec3 color = spectrum(field * 0.8 + length(warp2) * 0.3 + drift * 0.6);

    vec3 base = vec3(0.949, 0.949, 0.937);
    float wisp = smoothstep(0.15, 0.95, field);
    color = mix(base, color, 0.34 * wisp);

    color *= 1.0 - 0.12 * length(uv - 0.5);

    gl_FragColor = vec4(color, 1.0);
  }
`;

function createShader(
  context: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = context.createShader(type);
  if (!shader) return null;
  context.shaderSource(shader, source);
  context.compileShader(shader);
  if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
    context.deleteShader(shader);
    return null;
  }
  return shader;
}

export function OpalBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("webgl", {
      alpha: false,
      antialias: true,
    });

    if (!canvas || !context) return;

    const vertexShader = createShader(
      context,
      context.VERTEX_SHADER,
      vertexShaderSource,
    );
    const fragmentShader = createShader(
      context,
      context.FRAGMENT_SHADER,
      fragmentShaderSource,
    );
    if (!vertexShader || !fragmentShader) return;

    const program = context.createProgram();
    const buffer = context.createBuffer();
    if (!program || !buffer) return;

    context.attachShader(program, vertexShader);
    context.attachShader(program, fragmentShader);
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) return;

    const positionLocation = context.getAttribLocation(program, "position");
    const timeLocation = context.getUniformLocation(program, "time");
    const resolutionLocation = context.getUniformLocation(program, "resolution");

    context.useProgram(program);
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(
      context.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      context.STATIC_DRAW,
    );
    context.enableVertexAttribArray(positionLocation);
    context.vertexAttribPointer(positionLocation, 2, context.FLOAT, false, 0, 0);

    const resize = () => {
      const devicePixelRatio = Math.min(window.devicePixelRatio, 2);
      const width = Math.round(window.innerWidth * devicePixelRatio);
      const height = Math.round(window.innerHeight * devicePixelRatio);
      canvas.width = width;
      canvas.height = height;
      context.viewport(0, 0, width, height);
      context.uniform2f(resolutionLocation, width, height);
    };

    resize();
    window.addEventListener("resize", resize);

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    let animationFrame = 0;

    const render = (timestamp: number) => {
      context.uniform1f(timeLocation, timestamp / 1000);
      context.drawArrays(context.TRIANGLES, 0, 6);
      if (!prefersReducedMotion) {
        animationFrame = window.requestAnimationFrame(render);
      }
    };

    animationFrame = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", resize);
      context.deleteBuffer(buffer);
      context.deleteProgram(program);
      context.deleteShader(vertexShader);
      context.deleteShader(fragmentShader);
    };
  }, []);

  return (
    <div className="opal-background" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
