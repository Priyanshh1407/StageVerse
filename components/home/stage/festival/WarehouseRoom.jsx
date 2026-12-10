'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { roomFlash } from '../flash';

// The warehouse's hall, on the inside of its walls (stage.room): old brick on the side and back walls, a ribbed
// steel ceiling, and lit exit signs. The show lights it: the walls and ceiling take the show's colours (patches
// drifting over them as the beams sweep) and every strobe and blinder flash. One shader for walls and ceiling;
// eight small draw calls in all (four surfaces, four signs). The ceiling faces down only, so from above (the top shot) the hall stays open.

const VERTEX = /* glsl */ `
    varying vec2 vMetres;
    varying vec3 vWorld;
    uniform vec2 uSize;
    void main() {
        vMetres = uv * uSize;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
    }
`;

const FRAGMENT = /* glsl */ `
    uniform float uCeiling;     // 1: the ribbed steel ceiling, 0: brick
    uniform vec3 uShow;         // the show's colours, by how bright it is
    uniform float uFlash;
    uniform float uTime;
    varying vec2 vMetres;
    varying vec3 vWorld;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

    void main() {
        vec3 albedo;
        if (uCeiling > 0.5) {
            // corrugated steel: ribs across the hall, a little lighter on their crests
            float rib = 0.5 + 0.5 * sin(vMetres.y * 9.0);
            albedo = vec3(0.07, 0.075, 0.085) * (0.6 + 0.6 * rib);
        } else {
            // brick in running bond (0.9 x 0.3 m), each brick its own shade, the mortar lines fading out with distance
            vec2 b = vMetres / vec2(0.9, 0.3);
            b.x += 0.5 * mod(floor(b.y), 2.0);
            vec2 cell = floor(b);
            vec2 f = fract(b);
            vec2 w = fwidth(b) * 1.5;
            vec2 edge = smoothstep(vec2(0.0), max(w, vec2(0.04, 0.1)), f) * smoothstep(vec2(0.0), max(w, vec2(0.04, 0.1)), 1.0 - f);
            float mortar = 1.0 - edge.x * edge.y;
            float shade = 0.65 + 0.7 * hash(cell);
            vec3 brick = vec3(0.16, 0.07, 0.05) * shade;
            albedo = mix(brick, vec3(0.06, 0.06, 0.06), mortar * (1.0 - smoothstep(0.35, 0.9, max(w.x, w.y))));
        }
        // the light on it: a little from the room, the show's colours (stronger low down and near the stage, with
        // patches drifting as the beams sweep) and the flashes
        float low = 1.0 - smoothstep(2.0, 15.0, vWorld.y) * 0.6;
        float near = 1.0 - smoothstep(-12.0, 50.0, vWorld.z) * 0.6;
        float patches = 0.35 + 0.9 * smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(vWorld.z * 0.25 + uTime * 0.6) * sin(vWorld.y * 0.35 + vWorld.x * 0.2 - uTime * 0.4));
        vec3 light = vec3(0.22) + uShow * 2.6 * low * near * patches + vec3(1.0, 0.97, 0.9) * uFlash * 0.8;
        gl_FragColor = vec4(albedo * light, 1.0);
    }
`;

function surfaceMaterial(size, ceiling) {
    return new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
            uSize: { value: new THREE.Vector2(...size) },
            uCeiling: { value: ceiling ? 1 : 0 },
            uShow: { value: new THREE.Color(0, 0, 0) },
            uFlash: { value: 0 },
            uTime: { value: 0 },
        },
    });
}

/** An exit sign: green, lit, a running figure's arrow and the word (an ordinary sign, drawn here). */
function exitTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d');
    g.fillStyle = '#0b8a3a';
    g.fillRect(0, 0, 256, 96);
    g.fillStyle = '#eafff0';
    g.font = 'bold 58px Arial, sans-serif';
    g.textBaseline = 'middle';
    g.fillText('EXIT', 92, 52);
    // an arrow
    g.beginPath();
    g.moveTo(18, 48); g.lineTo(46, 22); g.lineTo(46, 36); g.lineTo(78, 36); g.lineTo(78, 60); g.lineTo(46, 60); g.lineTo(46, 74);
    g.closePath();
    g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

export default function WarehouseRoom({ room, look, blinders = 8 }) {
    const { width, back, front, height } = room;
    const length = front - back;
    const inset = 0.25;
    const surfaces = useMemo(() => [
        // the side walls, facing in
        { key: 'left', size: [length, height], position: [-width / 2 + inset, height / 2, (front + back) / 2], rotation: [0, Math.PI / 2, 0] },
        { key: 'right', size: [length, height], position: [width / 2 - inset, height / 2, (front + back) / 2], rotation: [0, -Math.PI / 2, 0] },
        // the back wall, behind the LED screen
        { key: 'back', size: [width, height], position: [0, height / 2, back + inset], rotation: [0, 0, 0] },
        // the ceiling, facing down, just under the roof beams
        { key: 'ceiling', size: [width, length], position: [0, height + 0.3, (front + back) / 2], rotation: [Math.PI / 2, 0, 0], ceiling: true },
    ].map((s) => ({ ...s, material: surfaceMaterial(s.size, s.ceiling) })), [width, back, front, height, length]);
    const exit = useMemo(() => {
        const map = exitTexture();
        // (brighter than white, so the glow picks it up as a lit sign)
        return { map, material: new THREE.MeshBasicMaterial({ map, color: new THREE.Color(1.6, 1.6, 1.6), toneMapped: false }) };
    }, []);
    useEffect(() => () => {
        surfaces.forEach((s) => s.material.dispose());
        exit.map.dispose();
        exit.material.dispose();
    }, [surfaces, exit]);

    const walls = useRef();
    const show = useRef({ a: new THREE.Color(), b: new THREE.Color(), level: 0 });
    useFrame(({ clock }, delta) => {
        const target = look.current;
        const st = show.current;
        const level = (target.master ?? 1) * Math.min(1.4, target.intensity ?? 1) * Math.max(target.beams ?? 0, target.wash ?? 0, target.floor ?? 0, (target.laser ?? 0) * 0.5) * (1 - Math.min(1, (target.house ?? 0) * 1.5));
        st.level += (level - st.level) * Math.min(1, delta * 4);
        st.a.set(target.colorA ?? '#000000').lerp(st.b.set(target.colorB ?? '#000000'), 0.5).multiplyScalar(st.level * 0.5);
        const flash = Math.min(1.5, roomFlash(target, clock.elapsedTime, blinders).total);
        for (const mesh of walls.current?.children ?? []) {
            const u = mesh.material.uniforms;
            u.uShow.value.copy(st.a);
            u.uFlash.value = flash;
            u.uTime.value = clock.elapsedTime;
        }
    });

    // exit signs: near the front and the back of each side wall, over head height, facing into the hall
    const signs = [-1, 1].flatMap((side) => [back + 14, front - 6].map((z) => ({ key: `${side}-${z}`, position: [side * (width / 2 - inset - 0.06), 4.2, z], rotation: [0, -side * Math.PI / 2, 0] })));
    return (
        <group>
            <group ref={walls}>
            {surfaces.map((s) => (
                <mesh key={s.key} position={s.position} rotation={s.rotation} material={s.material}>
                    <planeGeometry args={s.size} />
                </mesh>
            ))}
            </group>
            {signs.map((s) => (
                <mesh key={s.key} position={s.position} rotation={s.rotation} material={exit.material}>
                    <planeGeometry args={[1.4, 0.52]} />
                </mesh>
            ))}
        </group>
    );
}
