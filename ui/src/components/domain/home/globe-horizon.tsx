import earthDay01 from '@/assets/globe/earth-day-01.jpg';
import earthDay02 from '@/assets/globe/earth-day-02.jpg';
import earthDay03 from '@/assets/globe/earth-day-03.jpg';
import earthDay04 from '@/assets/globe/earth-day-04.jpg';
import earthDay05 from '@/assets/globe/earth-day-05.jpg';
import earthDay06 from '@/assets/globe/earth-day-06.jpg';
import earthDay07 from '@/assets/globe/earth-day-07.jpg';
import earthDay08 from '@/assets/globe/earth-day-08.jpg';
import earthDay09 from '@/assets/globe/earth-day-09.jpg';
import earthDay10 from '@/assets/globe/earth-day-10.jpg';
import earthDay11 from '@/assets/globe/earth-day-11.jpg';
import earthDay12 from '@/assets/globe/earth-day-12.jpg';
import earthLightsUrl from '@/assets/globe/earth-lights.jpg';
import starsUrl from '@/assets/globe/stars.bin?url';
import { cn } from '@/lib/utils';
import {
    type ReactNode,
    type PointerEvent as ReactPointerEvent,
    type RefObject,
    useEffect,
    useRef,
    useState,
} from 'react';

/** A press on the Earth that turns the globe once it moves past DRAG_THRESHOLD. */
interface Drag {
    pointerId: number;
    startX: number;
    lastX: number;
    turning: boolean;
}

/** Set by the drawing effect for the pointer handlers. */
interface GlobeControls {
    /** Whether a point (CSS px from the top left of the box) is on the Earth's disc. */
    isOnEarth: (x: number, y: number) => boolean;
    /** Turns the globe as if dragged `dx` CSS px to the right. */
    turnBy: (dx: number) => void;
}

interface GlobeHorizonProps {
    /**
     * The element the globe rises from: its top shows at the bottom of this element's box,
     * while the stars fill GlobeHorizon's own box.
     */
    horizonRef: RefObject<HTMLElement | null>;
    /** Show the night sky around the globe (meant for dark backgrounds). */
    showStars?: boolean;
    className?: string;
    /** Overlaid on the globe; shown only once it is drawn. */
    children?: ReactNode;
}

/** Where the globe is on screen and how it is turned: set alike in both programs. */
interface CameraUniforms {
    center: WebGLUniformLocation | null;
    radius: WebGLUniformLocation | null;
    centerLon: WebGLUniformLocation | null;
    sun: WebGLUniformLocation | null;
}

interface Scene {
    program: WebGLProgram;
    vertexArray: WebGLVertexArrayObject;
    camera: CameraUniforms;
    glowWidth: WebGLUniformLocation | null;
}

interface StarField {
    program: WebGLProgram;
    vertexArray: WebGLVertexArrayObject;
    count: number;
    camera: CameraUniforms;
    viewport: WebGLUniformLocation | null;
    pixelRatio: WebGLUniformLocation | null;
    sidereal: WebGLUniformLocation | null;
}

const DEG = Math.PI / 180;
const DAY_MS = 24 * 60 * 60 * 1000;
const TILT = 4 * DEG;
/**
 * The camera's distance from the Earth's centre, in Earth radii: geostationary orbit, where
 * weather satellites photograph the whole disc. The globe and the stars are seen from there.
 */
const CAMERA_DISTANCE = 42_164 / 6371;
/** Tangent of the Earth's angular radius from the camera: where its edge is on screen. */
const TAN_EDGE = 1 / Math.sqrt(CAMERA_DISTANCE ** 2 - 1);
/** Longitude facing the viewer on first paint (Europe and Africa). */
const START_LONGITUDE = 10;
/** Turning speed: a full turn takes twelve minutes. */
const DEGREES_PER_SECOND = 0.5;
/** How far (CSS px) a press must move before it turns the globe. */
const DRAG_THRESHOLD = 4;
/**
 * Globe radii a drag moves per radian of longitude: roughly how far the mid-latitudes in view
 * move, so the land under the pointer keeps up with it.
 */
const DRAG_RADII_PER_RADIAN = 0.75;
/** Distance (CSS px) over which the atmosphere's glow fades outside the disc. */
const GLOW_WIDTH = 18;
/** How often the day/night line moves when the globe is not animating. */
const STATIC_REDRAW_MS = 60_000;
/** Unix time (ms) of the J2000 epoch, 2000-01-01 12:00 UTC. */
const J2000_MS = Date.UTC(2000, 0, 1, 12);

/** Blue Marble mosaics, one per month of 2004, as URLs: only the one in use is downloaded. */
const EARTH_DAY_URLS = [
    earthDay01,
    earthDay02,
    earthDay03,
    earthDay04,
    earthDay05,
    earthDay06,
    earthDay07,
    earthDay08,
    earthDay09,
    earthDay10,
    earthDay11,
    earthDay12,
];

/** The mosaic for the month of `date`, so snow and vegetation match the season. */
function earthDayUrlFor(date: Date): string | undefined {
    return EARTH_DAY_URLS[date.getMonth()];
}

// GLSL shared by both programs: the camera, CAMERA_DISTANCE radii away and looking at the
// Earth's centre from latitude uTilt and longitude uCenterLon. Vectors are in a frame turned
// with the globe: x through longitude uCenterLon on the equator, y east, z north. Screen points
// are in globe radii from the disc's centre, x right and y up, so the disc's edge is at 1.
const CAMERA_GLSL = `
uniform vec2 uCenter;
uniform float uRadius;
uniform float uCenterLon;
uniform float uTilt;
uniform vec3 uSun;
const float PI = 3.141592653589793;
const float DISTANCE = ${CAMERA_DISTANCE.toFixed(6)};
const float TAN_EDGE = ${TAN_EDGE.toFixed(6)};
vec3 toViewer() { return vec3(cos(uTilt), 0.0, sin(uTilt)); }
vec3 screenRight() { return vec3(0.0, 1.0, 0.0); }
vec3 screenUp() { return vec3(-sin(uTilt), 0.0, cos(uTilt)); }`;

const GLOBE_VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
void main() {
    gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

// Ray-casts the sphere per pixel: no mesh, just two equirectangular textures. Where the sun is
// more than ~17° up it shows the photo's own colours; through dusk it dims to the same photo
// under faint moonlight, with the city lights added on top. Around the disc, the atmosphere's
// glow; the stars are drawn before it, by the star program.
const GLOBE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
${CAMERA_GLSL}
uniform sampler2D uDay;
uniform sampler2D uLights;
uniform float uGlowWidth;
out vec4 outColor;
const vec3 ATMOSPHERE = vec3(0.36, 0.62, 1.0);
const vec3 MOONLIGHT = vec3(0.08, 0.1, 0.17);
const vec3 CITY_LIGHT = vec3(1.9, 1.45, 0.9);

// Texture coordinates for an equirectangular map, where s is the horizontal position (one turn
// per 1.0, any wrap): picks whichever wrap is continuous here, so mipmapping leaves no seam.
vec2 equirectUv(float s, float lat) {
    float s1 = fract(s);
    float s2 = fract(s + 0.5) - 0.5;
    return vec2(fwidth(s1) <= fwidth(s2) + 1e-5 ? s1 : s2, 0.5 - lat / PI);
}

// The atmosphere's glow at r globe radii from the centre (r >= 1), premultiplied.
vec4 glow(float r) {
    vec3 color = ATMOSPHERE * 0.5 * exp(-(r - 1.0) * uRadius / uGlowWidth);
    return vec4(color, color.b);
}

void main() {
    vec2 p = (gl_FragCoord.xy - uCenter) / uRadius;
    float r = length(p);
    if (r >= 1.0) {
        outColor = glow(r);
        return;
    }
    // Where the line of sight through p meets the sphere.
    vec3 ray = normalize(-toViewer() + TAN_EDGE * (p.x * screenRight() + p.y * screenUp()));
    vec3 eye = DISTANCE * toViewer();
    float b = dot(eye, ray);
    vec3 hit = eye + (-b - sqrt(max(b * b - DISTANCE * DISTANCE + 1.0, 0.0))) * ray;
    float lat = asin(clamp(hit.z, -1.0, 1.0));
    float lon = uCenterLon + atan(hit.y, hit.x);
    vec3 normal = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
    float sunDot = dot(normal, uSun);
    vec2 uv = equirectUv(lon / (2.0 * PI) + 0.5, lat);
    // 1 where the surface faces the camera, 0 at the edge.
    float facing = -dot(hit, ray);

    vec3 day = texture(uDay, uv).rgb;
    vec3 color = mix(day * MOONLIGHT, day, smoothstep(-0.08, 0.3, sunDot));
    // Cities switch on through dusk.
    color += texture(uLights, uv).r * CITY_LIGHT * (1.0 - smoothstep(-0.12, 0.04, sunDot));
    color += ATMOSPHERE * pow(1.0 - facing, 3.0) * (0.2 + 0.6 * smoothstep(-0.2, 0.4, sunDot));

    // The edge pixel blends into the glow behind it, not into the page.
    float edge = clamp((1.0 - r) * uRadius, 0.0, 1.0);
    vec4 behind = edge < 1.0 ? glow(1.0) : vec4(0.0);
    outColor = vec4(color * edge, edge) + behind * (1.0 - edge);
}`;

// One point per star of stars.bin: right ascension / 360°, (declination + 90°) / 180°,
// (magnitude + 2) / 10 and (B−V colour index + 0.5) / 2.5, each an unsigned 16-bit fraction.
// Stars are infinitely far, so only their direction counts: it is the line of sight of the
// screen point they show at. Those behind the Earth are dropped.
const STAR_VERTEX_SHADER = `#version 300 es
${CAMERA_GLSL}
in vec4 aStar;
uniform vec2 uViewport;
uniform float uPixelRatio;
uniform float uSidereal;
out vec3 vColor;
// Keeps the stars behind the page's text.
const float BRIGHTNESS = 0.85;
// Distance (globe radii) over which the sunlit edge's glare fades the stars: a thin band, as
// the sky above the Earth is only about 0.4 radii tall on a 1440x900 page.
const float GLARE_RADII = 0.1;

// Blue-white through white to orange, by B-V colour index.
vec3 starColor(float bv) {
    vec3 white = vec3(1.0, 0.96, 0.9);
    return bv < 0.5
        ? mix(vec3(0.66, 0.76, 1.0), white, smoothstep(-0.3, 0.5, bv))
        : mix(white, vec3(1.0, 0.72, 0.42), smoothstep(0.5, 1.8, bv));
}

void main() {
    float ra = aStar.x * 2.0 * PI;
    float dec = (aStar.y - 0.5) * PI;
    float magnitude = aStar.z * 10.0 - 2.0;
    // Right ascension less sidereal time is the longitude the star is overhead.
    float lon = ra - uSidereal - uCenterLon;
    vec3 star = vec3(cos(dec) * cos(lon), cos(dec) * sin(lon), sin(dec));
    float depth = -dot(star, toViewer());
    vec2 p = vec2(dot(star, screenRight()), dot(star, screenUp())) / (depth * TAN_EDGE);
    float r = length(p);
    if (depth <= 0.0 || r < 1.0) {
        // Behind the camera or the Earth: outside the clip volume, so not drawn.
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        return;
    }
    gl_Position = vec4((uCenter + p * uRadius) / uViewport * 2.0 - 1.0, 0.0, 1.0);

    // Next to the sunlit edge the stars fade, as for a camera exposed for daylight.
    vec2 direction = p / r;
    vec3 outward = direction.x * screenRight() + direction.y * screenUp();
    vec3 edgeNormal = vec3(
        outward.x * cos(uCenterLon) - outward.y * sin(uCenterLon),
        outward.x * sin(uCenterLon) + outward.y * cos(uCenterLon),
        outward.z
    );
    float glare = smoothstep(-0.1, 0.5, dot(edgeNormal, uSun)) * exp(-(r - 1.0) / GLARE_RADII);
    // Brighter than a real exposure, which would show few stars beside the sunlit Earth, but in
    // the same order: magnitude 3 and brighter at full strength, 6 at half, 8 at about a third.
    float amplitude = min(1.0, pow(10.0, -0.1 * (magnitude - 3.0)));
    vColor = starColor(aStar.w * 2.5 - 0.5) * amplitude * BRIGHTNESS * (1.0 - 0.9 * glare);
    // Faint stars are 3 CSS px across (about 2 px of core), brighter ones larger; never under 3
    // device px, so they don't flicker between pixels as the globe turns.
    gl_PointSize = max(3.0, uPixelRatio * (3.0 + 0.9 * max(0.0, 4.0 - magnitude)));
}`;

const STAR_FRAGMENT_SHADER = `#version 300 es
precision mediump float;
in vec3 vColor;
out vec4 outColor;
void main() {
    // A solid core about two thirds of the point across, with a soft rim.
    vec3 color = vColor * (1.0 - smoothstep(0.35, 1.0, length(gl_PointCoord * 2.0 - 1.0)));
    outColor = vec4(color, max(color.r, max(color.g, color.b)));
}`;

/** Latitude and longitude (degrees) where the sun is overhead at `date`. */
function subsolarPoint(date: Date): { lat: number; lon: number } {
    const days = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / DAY_MS;
    const declination = -23.44 * Math.cos(((2 * Math.PI) / 365) * (days + 10));
    const b = ((2 * Math.PI) / 365) * (days + 1 - 81);
    const equationOfTimeMinutes =
        9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
    const utcHours = (date.getTime() % DAY_MS) / 3_600_000;
    const lon = -15 * (utcHours - 12 + equationOfTimeMinutes / 60);
    return { lat: declination, lon: ((lon + 540) % 360) - 180 };
}

/** Greenwich mean sidereal time at `date`, as an angle (radians). */
function siderealAngle(date: Date): number {
    const days = (date.getTime() - J2000_MS) / DAY_MS;
    return ((280.46061837 + 360.98564736629 * days) % 360) * DEG;
}

/** Sphere size and centre (CSS px): wide, with the centre below the box so only the top shows. */
function globeGeometry(width: number, height: number) {
    const radius = Math.max(120, Math.min(width * 0.625, (height - 32) / 0.49));
    return { radius, cx: width / 2, cy: height + radius * 0.51 };
}

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = src;
    });
}

function compileProgram(
    gl: WebGL2RenderingContext,
    vertexShader: string,
    fragmentShader: string,
): WebGLProgram | null {
    const program = gl.createProgram();
    for (const [type, source] of [
        [gl.VERTEX_SHADER, vertexShader],
        [gl.FRAGMENT_SHADER, fragmentShader],
    ] as const) {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error(
                'Globe shader failed to compile:',
                gl.getShaderInfoLog(shader),
            );
            return null;
        }
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.error('Globe shader failed to link:', gl.getProgramInfoLog(program));
        return null;
    }
    return program;
}

/** The camera's uniforms in `program`, which must be in use; sets the fixed tilt. */
function cameraUniforms(
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
): CameraUniforms {
    gl.uniform1f(gl.getUniformLocation(program, 'uTilt'), TILT);
    return {
        center: gl.getUniformLocation(program, 'uCenter'),
        radius: gl.getUniformLocation(program, 'uRadius'),
        centerLon: gl.getUniformLocation(program, 'uCenterLon'),
        sun: gl.getUniformLocation(program, 'uSun'),
    };
}

/** Uploads `image` as a mipmapped equirectangular texture with `format` channels (RGB or RED). */
function createTexture(
    gl: WebGL2RenderingContext,
    image: HTMLImageElement,
    format: GLenum,
): WebGLTexture {
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    let source: TexImageSource = image;
    if (image.naturalWidth > maxSize) {
        const scaled = document.createElement('canvas');
        scaled.width = maxSize;
        scaled.height = Math.round(
            (maxSize * image.naturalHeight) / image.naturalWidth,
        );
        scaled.getContext('2d')?.drawImage(image, 0, 0, scaled.width, scaled.height);
        source = scaled;
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const internalFormat = format === gl.RED ? gl.R8 : gl.RGB8;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, format, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropic) {
        const maxAnisotropy = gl.getParameter(
            anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT,
        ) as number;
        gl.texParameterf(
            gl.TEXTURE_2D,
            anisotropic.TEXTURE_MAX_ANISOTROPY_EXT,
            Math.min(8, maxAnisotropy),
        );
    }
    return texture;
}

/**
 * The Earth from NASA imagery (this month's Blue Marble, dimmed to moonlight on the night side,
 * with Black Marble city lights) as seen from geostationary orbit, drawn as a horizon rising
 * from the bottom edge of `horizonRef`'s box, with the day/night line where it is right now.
 * With `showStars`, the Hipparcos catalogue's stars to magnitude 8 fill GlobeHorizon's own box
 * where they are behind it at this moment, at the same scale, fading next to the sunlit edge.
 * It turns slowly (not under prefers-reduced-motion, and only while on screen); holding the
 * Earth stops it, and dragging sideways turns it by hand. `children` appear over it once it is
 * drawn. Without WebGL 2, or if the imagery fails to load, it shows nothing.
 */
export function GlobeHorizon({
    horizonRef,
    showStars = false,
    className,
    children,
}: GlobeHorizonProps) {
    const globeRef = useRef<HTMLCanvasElement>(null);
    const redrawRef = useRef<(() => void) | null>(null);
    const showStarsRef = useRef(showStars);
    const syncStarsRef = useRef<(() => void) | null>(null);
    const controlsRef = useRef<GlobeControls | null>(null);
    const dragRef = useRef<Drag | null>(null);
    const [isOverEarth, setIsOverEarth] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [ready, setReady] = useState(false);

    useEffect(() => {
        showStarsRef.current = showStars;
        syncStarsRef.current?.();
    }, [showStars]);

    useEffect(() => {
        const globeCanvas = globeRef.current;
        const glContext = globeCanvas?.getContext('webgl2');
        if (!globeCanvas || !glContext) return;
        const globe: HTMLCanvasElement = globeCanvas;
        const gl: WebGL2RenderingContext = glContext;
        const earthDayUrl = earthDayUrlFor(new Date());
        if (!earthDayUrl) return;

        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let disposed = false;
        let scene: Scene | null = null;
        let starField: StarField | null = null;
        let starsRequested = false;
        const releases: (() => void)[] = [];
        let width = 0;
        let height = 0;
        let horizon = { left: 0, top: 0, width: 0, height: 0 };
        let dpr = 1;
        let centerLongitude = START_LONGITUDE;
        let frameId = 0;
        let lastTime = 0;
        let onScreen = false;

        function setUpScene(day: HTMLImageElement, lights: HTMLImageElement) {
            const program = compileProgram(
                gl,
                GLOBE_VERTEX_SHADER,
                GLOBE_FRAGMENT_SHADER,
            );
            if (!program) return;
            gl.useProgram(program);
            const vertexArray = gl.createVertexArray();
            gl.bindVertexArray(vertexArray);
            const buffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array([-1, -1, 3, -1, -1, 3]),
                gl.STATIC_DRAW,
            );
            const position = gl.getAttribLocation(program, 'aPosition');
            gl.enableVertexAttribArray(position);
            gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
            gl.activeTexture(gl.TEXTURE0);
            const dayTexture = createTexture(gl, day, gl.RGB);
            gl.activeTexture(gl.TEXTURE1);
            const lightsTexture = createTexture(gl, lights, gl.RED);
            releases.push(
                () => gl.deleteProgram(program),
                () => gl.deleteVertexArray(vertexArray),
                () => gl.deleteBuffer(buffer),
                () => gl.deleteTexture(dayTexture),
                () => gl.deleteTexture(lightsTexture),
            );
            gl.uniform1i(gl.getUniformLocation(program, 'uDay'), 0);
            gl.uniform1i(gl.getUniformLocation(program, 'uLights'), 1);
            gl.enable(gl.BLEND);
            scene = {
                program,
                vertexArray,
                camera: cameraUniforms(gl, program),
                glowWidth: gl.getUniformLocation(program, 'uGlowWidth'),
            };
        }

        function setUpStars(stars: ArrayBuffer) {
            const program = compileProgram(
                gl,
                STAR_VERTEX_SHADER,
                STAR_FRAGMENT_SHADER,
            );
            if (!program) return;
            gl.useProgram(program);
            const vertexArray = gl.createVertexArray();
            gl.bindVertexArray(vertexArray);
            const buffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, stars, gl.STATIC_DRAW);
            const star = gl.getAttribLocation(program, 'aStar');
            gl.enableVertexAttribArray(star);
            gl.vertexAttribPointer(star, 4, gl.UNSIGNED_SHORT, true, 0, 0);
            releases.push(
                () => gl.deleteProgram(program),
                () => gl.deleteVertexArray(vertexArray),
                () => gl.deleteBuffer(buffer),
            );
            starField = {
                program,
                vertexArray,
                count: stars.byteLength / 8,
                camera: cameraUniforms(gl, program),
                viewport: gl.getUniformLocation(program, 'uViewport'),
                pixelRatio: gl.getUniformLocation(program, 'uPixelRatio'),
                sidereal: gl.getUniformLocation(program, 'uSidereal'),
            };
        }

        /** Loads the stars the first time they are wanted, then redraws. */
        function syncStars() {
            if (!scene || !showStarsRef.current || starsRequested) {
                redrawRef.current?.();
                return;
            }
            starsRequested = true;
            fetch(starsUrl)
                .then((response) => {
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.arrayBuffer();
                })
                .then((stars) => {
                    if (disposed) return;
                    setUpStars(stars);
                    redrawRef.current?.();
                })
                .catch((error: unknown) =>
                    console.error('Stars failed to load:', error),
                );
        }

        /** The sphere's size and centre on the canvas, rising from the horizon element. */
        function geometry() {
            const { radius, cx, cy } = globeGeometry(horizon.width, horizon.height);
            return { radius, cx: horizon.left + cx, cy: horizon.top + cy };
        }

        function setCamera(camera: CameraUniforms, sun: readonly number[]) {
            const { radius, cx, cy } = geometry();
            gl.uniform2f(camera.center, cx * dpr, (height - cy) * dpr);
            gl.uniform1f(camera.radius, radius * dpr);
            gl.uniform1f(camera.centerLon, centerLongitude * DEG);
            gl.uniform3fv(camera.sun, sun);
        }

        function draw() {
            if (!scene || width === 0 || height === 0) return;
            const now = new Date();
            const subsolar = subsolarPoint(now);
            const sunLat = subsolar.lat * DEG;
            const sunLon = subsolar.lon * DEG;
            const sun = [
                Math.cos(sunLat) * Math.cos(sunLon),
                Math.cos(sunLat) * Math.sin(sunLon),
                Math.sin(sunLat),
            ];
            gl.viewport(0, 0, globe.width, globe.height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (starField && showStarsRef.current) {
                gl.useProgram(starField.program);
                gl.bindVertexArray(starField.vertexArray);
                setCamera(starField.camera, sun);
                gl.uniform2f(starField.viewport, globe.width, globe.height);
                gl.uniform1f(starField.pixelRatio, dpr);
                gl.uniform1f(starField.sidereal, siderealAngle(now));
                gl.blendFunc(gl.ONE, gl.ONE);
                gl.drawArrays(gl.POINTS, 0, starField.count);
            }
            gl.useProgram(scene.program);
            gl.bindVertexArray(scene.vertexArray);
            setCamera(scene.camera, sun);
            gl.uniform1f(scene.glowWidth, GLOW_WIDTH * dpr);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }

        function tick(now: number) {
            if (lastTime && dragRef.current === null) {
                centerLongitude =
                    (centerLongitude - (DEGREES_PER_SECOND * (now - lastTime)) / 1000) %
                    360;
            }
            lastTime = now;
            draw();
            frameId = requestAnimationFrame(tick);
        }

        function stop() {
            cancelAnimationFrame(frameId);
            frameId = 0;
            lastTime = 0;
        }

        function update() {
            const shouldAnimate = onScreen && !reducedMotion.matches && scene !== null;
            if (shouldAnimate && !frameId) {
                frameId = requestAnimationFrame(tick);
            } else if (!shouldAnimate) {
                stop();
                draw();
            }
        }

        function resize() {
            dpr = window.devicePixelRatio || 1;
            width = globe.clientWidth;
            height = globe.clientHeight;
            const canvasBox = globe.getBoundingClientRect();
            const horizonBox = horizonRef.current?.getBoundingClientRect() ?? canvasBox;
            horizon = {
                left: horizonBox.left - canvasBox.left,
                top: horizonBox.top - canvasBox.top,
                width: horizonBox.width,
                height: horizonBox.height,
            };
            globe.width = Math.round(width * dpr);
            globe.height = Math.round(height * dpr);
            draw();
        }

        redrawRef.current = () => {
            if (!frameId) draw();
        };
        syncStarsRef.current = syncStars;
        controlsRef.current = {
            isOnEarth: (x, y) => {
                const { radius, cx, cy } = geometry();
                return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
            },
            turnBy: (dx) => {
                const { radius } = geometry();
                const degrees = dx / (radius * DRAG_RADII_PER_RADIAN) / DEG;
                centerLongitude = (centerLongitude - degrees) % 360;
                redrawRef.current?.();
            },
        };

        Promise.all([loadImage(earthDayUrl), loadImage(earthLightsUrl)])
            .then(([day, lights]) => {
                if (disposed) return;
                setUpScene(day, lights);
                if (!scene) return;
                setReady(true);
                update();
                syncStars();
            })
            .catch((error: unknown) =>
                console.error('Globe imagery failed to load:', error),
            );

        const resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(globe);
        for (const element of horizonRef.current?.parentElement?.children ?? []) {
            resizeObserver.observe(element);
        }
        const intersectionObserver = new IntersectionObserver((entries) => {
            onScreen = entries.some((entry) => entry.isIntersecting);
            update();
        });
        intersectionObserver.observe(globe);
        reducedMotion.addEventListener('change', update);
        const staticRedraw = window.setInterval(() => {
            if (onScreen) redrawRef.current?.();
        }, STATIC_REDRAW_MS);

        return () => {
            disposed = true;
            stop();
            redrawRef.current = null;
            syncStarsRef.current = null;
            controlsRef.current = null;
            resizeObserver.disconnect();
            intersectionObserver.disconnect();
            reducedMotion.removeEventListener('change', update);
            window.clearInterval(staticRedraw);
            for (const release of releases) release();
        };
    }, [horizonRef]);

    /** Whether the pointer is on the Earth itself, not on the captions over it. */
    function isOnEarth(event: ReactPointerEvent<HTMLDivElement>): boolean {
        if (event.target !== event.currentTarget) return false;
        const box = event.currentTarget.getBoundingClientRect();
        return (
            controlsRef.current?.isOnEarth(
                event.clientX - box.left,
                event.clientY - box.top,
            ) ?? false
        );
    }

    function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.button !== 0 || dragRef.current || !isOnEarth(event)) return;
        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            lastX: event.clientX,
            turning: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    }

    function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) {
            setIsOverEarth(isOnEarth(event));
            return;
        }
        if (!drag.turning) {
            if (Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) return;
            drag.turning = true;
            setIsDragging(true);
        }
        controlsRef.current?.turnBy(event.clientX - drag.lastX);
        drag.lastX = event.clientX;
    }

    function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        dragRef.current = null;
        setIsDragging(false);
    }

    return (
        <div
            className={cn(
                'transition-opacity duration-1000',
                ready ? 'opacity-100' : 'opacity-0',
                isDragging ? 'cursor-grabbing' : isOverEarth && 'cursor-grab',
                className,
            )}
            style={{ touchAction: 'pan-y' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onPointerLeave={() => setIsOverEarth(false)}
        >
            <canvas
                ref={globeRef}
                className='pointer-events-none absolute inset-0 block h-full w-full'
                aria-hidden='true'
            />
            {ready && children}
        </div>
    );
}
