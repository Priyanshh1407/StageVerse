'use client';

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { subGlow } from '@/lib/show/walk';

const BASE = new THREE.Color('#0a0b0e');   // the grilles' own faint glow (as the rest of the PA)
const LIT = new THREE.Color('#1d2026');    // added at the subwoofers (walkNear 1): picked out of the dark, not bright

/**
 * The subwoofers' fronts (their grilles and the drivers' dust caps): dark as the rest of the PA, except in the Walk
 * view, where they show a little when the visitor stands close to the stage, fading as they walk back
 * (subGlow, lib/show/walk.js). One mesh, one draw call; the colour changes only while it moves.
 */
export default function SubFronts({ geometry }) {
    const mat = useRef(null);
    const shown = useRef(0);
    useFrame((_, delta) => {
        const m = mat.current;
        if (!m) return;
        const k = shown.current + (subGlow.value - shown.current) * Math.min(1, delta * 4);
        if (Math.abs(k - shown.current) < 1e-4 && k === subGlow.value) return;
        shown.current = Math.abs(k - subGlow.value) < 1e-3 ? subGlow.value : k;
        m.emissive.copy(BASE).lerp(LIT, shown.current);
    });
    return (
        <mesh geometry={geometry}>
            <meshLambertMaterial ref={mat} color="#4d525c" emissive="#0a0b0e" />
        </mesh>
    );
}
