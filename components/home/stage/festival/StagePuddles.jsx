'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { roomFlash } from '../flash';
import { effectsFull } from '@/lib/show/effectsSetting';

// Puddles on the festival ground (the outdoor stages): irregular wet patches that reflect the show, as streaks of
// its colours stretched towards the stage (how a wet ground smears bright lights) and the white of every flash.
// Only beside the crowd and in the pit in front of it: never behind the crowd, where a reflection read as a strip.
// One transparent plane, one draw call; nothing drawn where there is no puddle.

const VERTEX = /* glsl */ `
    varying vec3 vWorld;
    void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
    }
`;

const FRAGMENT = /* glsl */ `
    uniform vec3 uColorA;
    uniform vec3 uColorB;
    uniform float uLevel;
    uniform float uFlash;
    uniform float uTime;
    uniform vec3 uCrowd;      // the crowd's half width, its front and back (z)
    varying vec3 vWorld;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    void main() {
        vec2 p = vWorld.xz;
        // not under the crowd, and nothing behind it
        float crowd = step(abs(p.x), uCrowd.x + 0.6) * step(uCrowd.y - 0.3, p.y);
        float behind = step(uCrowd.z - 2.0, p.y);
        float wet = noise(p * 0.11) * 0.65 + noise(p * 0.37 + 4.0) * 0.35;
        float puddle = smoothstep(0.58, 0.64, wet) * (1.0 - crowd) * (1.0 - behind);
        if (puddle < 0.01) discard;
        vec3 v = normalize(vWorld - cameraPosition);
        float fresnel = 0.15 + 0.85 * pow(1.0 - abs(v.y), 5.0);
        // the show's lights smeared into streaks along the line to the stage, rippling slowly
        float streak = 0.5 + 0.5 * sin(p.x * 1.6 + sin(p.y * 0.35 + uTime * 0.5) * 1.4 + uTime * 0.7);
        vec3 tint = mix(uColorA, uColorB, smoothstep(0.3, 0.7, noise(vec2(p.x * 0.15, uTime * 0.2))));
        vec3 col = tint * uLevel * (0.2 + 0.8 * streak * streak) + vec3(1.0, 0.97, 0.9) * uFlash * 0.35;
        gl_FragColor = vec4(col * fresnel * puddle * 0.7, 1.0);
    }
`;

export default function StagePuddles({ look, area, blinders = 8 }) {
    const mesh = useRef();
    const material = useMemo(() => new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        uniforms: {
            uColorA: { value: new THREE.Color() }, uColorB: { value: new THREE.Color() },
            uLevel: { value: 0 }, uFlash: { value: 0 }, uTime: { value: 0 },
            uCrowd: { value: new THREE.Vector3(area.x, area.z0, area.z1) },
        },
    }), [area]);
    useEffect(() => () => material.dispose(), [material]);
    useFrame(({ clock }, delta) => {
        if (!mesh.current) return;
        // (off in the Light effects setting)
        mesh.current.visible = effectsFull();
        const target = look.current;
        const u = mesh.current.material.uniforms;
        u.uColorA.value.set(target.colorA ?? '#000000');
        u.uColorB.value.set(target.colorB ?? '#000000');
        const level = (target.master ?? 1) * Math.min(1.4, target.intensity ?? 1) * Math.max(target.beams ?? 0, target.floor ?? 0, target.wash ?? 0) * (1 - Math.min(1, (target.house ?? 0) * 1.5));
        u.uLevel.value += (level - u.uLevel.value) * Math.min(1, delta * 4);
        u.uFlash.value = Math.min(1.5, roomFlash(target, clock.elapsedTime, blinders).total);
        u.uTime.value = clock.elapsedTime;
    });
    // from the stage front out past both sides of the crowd, back to its last rows
    const width = area.x * 2 + 40;
    const z0 = area.z0 - 10;
    const length = area.z1 - z0;
    return (
        <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, z0 + length / 2]} material={material} renderOrder={-1}>
            <planeGeometry args={[width, length]} />
        </mesh>
    );
}
