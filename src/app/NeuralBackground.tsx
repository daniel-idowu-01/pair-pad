"use client";

import { useEffect, useRef } from "react";
import styles from "./landing.module.css";

type Node = { x: number; y: number; vx: number; vy: number; r: number; flash: number };
type Signal = { from: number; to: number; t: number; hops: number };

const LINK_DISTANCE = 150;
const SPEED = 14; // px per second
const SIGNAL_SPEED = 220; // px per second
const SIGNAL_EVERY_MS = 420;
const MAX_HOPS = 4;

const STRENGTH = {
  dark: { line: 0.32, node: 0.75, nodeScale: 1, signal: 1, halo: 0.25, haloRing: 0, core: 1.8, flash: 0.5 },
  light: { line: 0.5, node: 0.9, nodeScale: 1.3, signal: 1, halo: 0.16, haloRing: 0.55, core: 2.4, flash: 0.4 },
};

export default function NeuralBackground({ theme }: { theme: "dark" | "light" }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const css = getComputedStyle(canvas);
    const lineColor = css.getPropertyValue("--accent").trim() || "#34d399";
    const signalColor = css.getPropertyValue("--c-sam").trim() || "#fbbf24";
    const strength = STRENGTH[theme];
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let width = 0;
    let height = 0;
    let nodes: Node[] = [];
    let signals: Signal[] = [];
    let frame = 0;
    let last = 0;
    let sinceSignal = 0;

    function sizeCanvas() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seed() {
      const count = Math.max(28, Math.min(110, Math.round((width * height) / 14000)));
      nodes = Array.from({ length: count }, () => {
        const angle = Math.random() * Math.PI * 2;
        const speed = SPEED * (0.4 + Math.random() * 0.6);
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r: 1 + Math.random() * 1.4,
          flash: 0,
        };
      });
      signals = [];
    }

    function neighbours(i: number) {
      const a = nodes[i];
      const out: number[] = [];
      for (let j = 0; j < nodes.length; j++) {
        if (j === i) continue;
        const dx = nodes[j].x - a.x;
        const dy = nodes[j].y - a.y;
        if (dx * dx + dy * dy < LINK_DISTANCE * LINK_DISTANCE) out.push(j);
      }
      return out;
    }

    function fire(from: number, hops: number) {
      const options = neighbours(from);
      if (options.length === 0) return;
      signals.push({ from, to: options[Math.floor(Math.random() * options.length)], t: 0, hops });
    }

    function step(dt: number) {
      for (const n of nodes) {
        n.x += n.vx * dt;
        n.y += n.vy * dt;
        if (n.x < -20 || n.x > width + 20) n.vx *= -1;
        if (n.y < -20 || n.y > height + 20) n.vy *= -1;
        n.flash = Math.max(0, n.flash - dt * 2.5);
      }

      sinceSignal += dt * 1000;
      if (sinceSignal > SIGNAL_EVERY_MS) {
        sinceSignal = 0;
        fire(Math.floor(Math.random() * nodes.length), 0);
      }

      const next: Signal[] = [];
      for (const s of signals) {
        const a = nodes[s.from];
        const b = nodes[s.to];
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        s.t += (SIGNAL_SPEED * dt) / length;
        if (s.t < 1) {
          next.push(s);
          continue;
        }
        b.flash = 1;
        // Arriving signals sometimes carry on to another neighbour, like a chain of neurons firing.
        if (s.hops < MAX_HOPS && Math.random() < 0.7) {
          const options = neighbours(s.to).filter((j) => j !== s.from);
          if (options.length) next.push({ from: s.to, to: options[Math.floor(Math.random() * options.length)], t: 0, hops: s.hops + 1 });
        }
      }
      signals = next;
    }

    function draw() {
      ctx!.clearRect(0, 0, width, height);
      ctx!.lineWidth = 1;
      ctx!.strokeStyle = lineColor;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > LINK_DISTANCE * LINK_DISTANCE) continue;
          ctx!.globalAlpha = (1 - Math.sqrt(d2) / LINK_DISTANCE) * strength.line;
          ctx!.beginPath();
          ctx!.moveTo(a.x, a.y);
          ctx!.lineTo(b.x, b.y);
          ctx!.stroke();
        }
      }

      for (const n of nodes) {
        ctx!.globalAlpha = strength.node;
        ctx!.fillStyle = lineColor;
        ctx!.beginPath();
        ctx!.arc(n.x, n.y, n.r * strength.nodeScale, 0, Math.PI * 2);
        ctx!.fill();
        if (n.flash > 0) {
          ctx!.globalAlpha = n.flash * strength.signal * strength.flash;
          ctx!.fillStyle = signalColor;
          ctx!.beginPath();
          ctx!.arc(n.x, n.y, n.r * strength.nodeScale + 4 * n.flash, 0, Math.PI * 2);
          ctx!.fill();
        }
      }

      ctx!.fillStyle = signalColor;
      for (const s of signals) {
        const a = nodes[s.from];
        const b = nodes[s.to];
        const x = a.x + (b.x - a.x) * s.t;
        const y = a.y + (b.y - a.y) * s.t;
        ctx!.globalAlpha = strength.signal * strength.halo;
        ctx!.beginPath();
        ctx!.arc(x, y, 5, 0, Math.PI * 2);
        ctx!.fill();
        if (strength.haloRing > 0) {
          ctx!.globalAlpha = strength.haloRing;
          ctx!.strokeStyle = signalColor;
          ctx!.stroke();
        }
        ctx!.globalAlpha = strength.signal;
        ctx!.beginPath();
        ctx!.arc(x, y, strength.core, 0, Math.PI * 2);
        ctx!.fill();
      }
      ctx!.globalAlpha = 1;
    }

    function loop(now: number) {
      // Clamp the step so a long pause (tab switch) doesn't teleport everything.
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      step(dt);
      draw();
      frame = requestAnimationFrame(loop);
    }

    function start() {
      cancelAnimationFrame(frame);
      if (reducedMotion.matches || document.hidden) {
        draw(); // a still network, no motion
        return;
      }
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }

    sizeCanvas();
    seed();
    start();

    // Mobile address bars resize the viewport on scroll; only reseed when the width really changes.
    const onResize = () => {
      const widthChanged = window.innerWidth !== width;
      sizeCanvas();
      if (widthChanged) seed();
      start();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", start);
    reducedMotion.addEventListener("change", start);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", start);
      reducedMotion.removeEventListener("change", start);
    };
  }, [theme]);

  return <canvas ref={canvasRef} className={styles.neuralCanvas} aria-hidden="true" />;
}
